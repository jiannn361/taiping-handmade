const BOOKING_TAB = '預約名單';
const BOOKING_TIME_FORMAT = 'yyyy-mm-dd hh:mm:ss';
const BOOKING_HEADERS = [
  '預約編號', '體驗項目', '預約日期', '預約時間', '人數', '姓名', '手機', '預約狀態',
  '建立時間', 'LINE 帳號識別碼', 'LINE 暱稱', 'LINE 訊息收到時間'
];

function setupBookingSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = spreadsheet.getSheetByName(BOOKING_TAB) || spreadsheet.insertSheet(BOOKING_TAB);
    if (!sheet.getLastRow()) {
      sheet.getRange(1, 1, 1, BOOKING_HEADERS.length).setValues([BOOKING_HEADERS]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
    if (!hasBookingHeaders(sheet)) throw new Error('Unexpected columns');
    spreadsheet.setSpreadsheetTimeZone('Asia/Taipei');
    updateBookingTimestamps(sheet);
    PropertiesService.getScriptProperties().setProperty('BOOKING_SPREADSHEET_ID', spreadsheet.getId());
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function updateBookingTimestamps(sheet) {
  const rows = sheet.getLastRow() - 1;
  if (rows < 1) return;
  for (const column of [9, 12]) {
    const range = sheet.getRange(2, column, rows, 1);
    const values = range.getValues();
    const formulas = range.getFormulas();
    range.setNumberFormat(BOOKING_TIME_FORMAT);
    values.forEach(([value], index) => {
      if (formulas[index][0] || typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return;
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) range.getCell(index + 1, 1).setValue(date);
    });
  }
}

function doPost(event) {
  try {
    const body = event?.postData?.contents || '';
    if (body.length > 4096) return output({ ok: false });
    const { payload, signature } = JSON.parse(body);
    const props = PropertiesService.getScriptProperties();
    if (typeof payload !== 'string' || typeof signature !== 'string') return output({ ok: false });
    const secret = props.getProperty('BOOKING_SHEETS_SECRET')?.trim();
    if (!secret) return output({ ok: false, reason: 'script_secret_missing' });
    const expected = Utilities.base64Encode(Utilities.computeHmacSha256Signature(payload, secret));
    if (signature.length !== expected.length) return output({ ok: false });
    let difference = 0;
    for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    if (difference) return output({ ok: false, reason: 'signature_mismatch' });
    const { action, data, sentAt } = JSON.parse(payload);
    if (!Number.isInteger(sentAt) || Math.abs(Date.now() - sentAt) > 90000) return output({ ok: false });
    if (action === 'listClosures') return output({ ok: true, data: listClosures(props, data.from) });

    const lock = LockService.getScriptLock();
    lock.waitLock(4000);
    try {
      const spreadsheetId = props.getProperty('BOOKING_SPREADSHEET_ID');
      if (!spreadsheetId) return output({ ok: false, reason: 'sheet_not_initialized' });
      const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(BOOKING_TAB);
      if (!sheet) return output({ ok: false, reason: 'sheet_tab_missing' });
      if (!hasBookingHeaders(sheet)) return output({ ok: false, reason: 'sheet_headers_changed' });
      const result = runBookingAction(sheet, action, data, props);
      SpreadsheetApp.flush();
      return output({ ok: true, data: result });
    } finally {
      lock.releaseLock();
    }
  } catch {
    return output({ ok: false, reason: 'script_failed' });
  }
}

function output(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function hasBookingHeaders(sheet) {
  const headers = sheet.getRange(1, 1, 1, BOOKING_HEADERS.length).getDisplayValues()[0];
  return BOOKING_HEADERS.every((header, index) => header === headers[index]);
}

function findBookingRow(sheet, code) {
  const size = sheet.getLastRow() - 1;
  if (size < 1) return null;
  return sheet.getRange(2, 1, size, 1).createTextFinder(code).matchEntireCell(true).findNext()?.getRow() ?? null;
}

function literalText(value) {
  const firstCharacter = value.trimStart().charAt(0);
  return firstCharacter && "=+-@'".includes(firstCharacter) ? "'" + value : value;
}

const BOOKING_DETAILS_HEADER = '確認時段與通知紀錄';

function bookingDetails(row) {
  return row[12] ? JSON.parse(row[12]) : {};
}

function publicBooking(row) {
  const [code, experience, date, time, people, , , status] = row;
  const details = bookingDetails(row);
  return { code, experience, date: status === '已確認' ? details.date || date : date,
    time: status === '已確認' ? details.time || time : time, people: Number(people),
    ...(status === '已確認' && details.kilnStage ? { kilnStage: details.kilnStage, kilnUpdated: details.kilnUpdated } : {}),
    status: status === '已確認' ? 'confirmed' : status === '需另約時段' ? 'reschedule' : 'pending' };
}

function adminBooking(row) {
  const [, , , , , name, phone, , , , line_display_name, line_linked_at] = row;
  const details = bookingDetails(row);
  return { ...publicBooking(row), name, phone, line_display_name, line_linked_at,
    lineNotified: Boolean(details.notified),
    manualConfirmation: Boolean(details.manualConfirmation),
    slotChanged: Boolean(details.slotChanged) };
}

const CLOSURE_PREFIX = 'BOOKING_CLOSED:';

function listClosures(props, from) {
  return props.getKeys().filter(key => key.startsWith(CLOSURE_PREFIX))
    .map(key => key.slice(CLOSURE_PREFIX.length).split(':'))
    .filter(([date]) => date >= from).sort()
    .map(([date, experience]) => ({ date, experience }));
}

function runKilnWorkAction(spreadsheet, action, data) {
  const tab = '補登陶藝作品';
  const existingSheet = spreadsheet.getSheetByName(tab);
  const createsSheet = !existingSheet && action === 'createKilnWork';
  const sheet = createsSheet ? spreadsheet.insertSheet(tab) : existingSheet;
  if (createsSheet) {
    sheet.getRange(1, 1, 1, 4).setValues([['查詢編號', '作品名稱（管理用）', '作品進度', '更新日期']]);
    sheet.setFrozenRows(1);
  }
  const count = sheet ? Math.max(0, sheet.getLastRow() - 1) : 0;
  const workFromRow = ([code, label, stage, updated]) => ({ code, label, stage, updated });
  if (action === 'listKilnWorks') {
    return count ? sheet.getRange(2, 1, count, 4).getDisplayValues().filter(row => row[0]).reverse().map(workFromRow) : [];
  }
  const rowNumber = count ? findBookingRow(sheet, data.code) : null;
  if (action === 'createKilnWork' && !rowNumber) {
    if (sheet.getLastRow() === sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getLastRow(), 1);
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setNumberFormat('@')
      .setValues([[data.code, literalText(data.label), data.stage, data.updated]]);
    return { code: data.code, label: data.label, stage: data.stage, updated: data.updated };
  }
  if (!rowNumber) return { missing: true };
  const work = workFromRow(sheet.getRange(rowNumber, 1, 1, 4).getDisplayValues()[0]);
  if (action === 'lookupKilnWork') return { stage: work.stage, updated: work.updated };
  if (action === 'updateKilnWork' && work.stage !== data.stage) {
    sheet.getRange(rowNumber, 3, 1, 2).setNumberFormat('@').setValues([[data.stage, data.updated]]);
    return { ...work, stage: data.stage, updated: data.updated };
  }
  return work;
}

function runBookingAction(sheet, action, data, props) {
  if (['listKilnWorks', 'createKilnWork', 'updateKilnWork', 'lookupKilnWork'].includes(action)) {
    return runKilnWorkAction(sheet.getParent(), action, data);
  }
  if (action === 'setClosure') {
    const keys = props.getKeys().filter(key => key.startsWith(CLOSURE_PREFIX));
    for (const key of keys) {
      if (key.slice(CLOSURE_PREFIX.length, CLOSURE_PREFIX.length + 10) < data.from) props.deleteProperty(key);
    }
    const key = CLOSURE_PREFIX + data.date + ':' + data.experience;
    if (data.closed) props.setProperty(key, '1');
    else props.deleteProperty(key);
    return listClosures(props, data.from);
  }
  const lastRow = sheet.getLastRow();
  const detailsColumn = BOOKING_HEADERS.length + 1;
  const maxColumns = sheet.getMaxColumns();
  const hasDetails = maxColumns >= detailsColumn &&
    sheet.getRange(1, detailsColumn).getDisplayValue() === BOOKING_DETAILS_HEADER;
  const columns = hasDetails ? detailsColumn : BOOKING_HEADERS.length;
  const readRow = number => sheet.getRange(number, 1, 1, columns).getDisplayValues()[0];
  if ((action === 'list' || action === 'lookup') && /^BK-[0-9A-F]{12}$/.test(data.code)) {
    if (lastRow < 2) return [];
    const suffix = data.code.slice(3);
    return sheet.getRange(2, 1, lastRow - 1, 1)
      .createTextFinder(`BK-[0-9A-F]{20}${suffix}`).useRegularExpression(true).matchEntireCell(true).findAll()
      .map(match => readRow(match.getRow()))
      .filter(row => action === 'list' || row[6] === data.phone)
      .map(action === 'list' ? adminBooking : publicBooking);
  }
  const rowNumber = data.code ? findBookingRow(sheet, data.code) : null;
  if (action === 'create') {
    if (rowNumber) return true;
    if (props.getProperty(CLOSURE_PREFIX + data.date + ':' + data.experience)) return false;
    if (lastRow === sheet.getMaxRows()) sheet.insertRowsAfter(lastRow, 1);
    const range = sheet.getRange(lastRow + 1, 1, 1, BOOKING_HEADERS.length);
    range.setNumberFormats([['@', '@', '@', '@', '@', '@', '@', '@', BOOKING_TIME_FORMAT, '@', '@', BOOKING_TIME_FORMAT]]);
    range.setValues([[data.code, data.experience, data.date, data.time, data.people,
      literalText(data.name), data.phone, '待確認', new Date(), '', '', '']]);
    return true;
  }

  if (action === 'list') {
    const count = Math.min(lastRow - 1, 50);
    if (data.code) return rowNumber ? [adminBooking(readRow(rowNumber))] : [];
    return count ? sheet.getRange(lastRow - count + 1, 1, count, columns).getDisplayValues().reverse().map(adminBooking) : [];
  }

  if (!rowNumber) return null;
  if (action === 'delete') {
    sheet.deleteRow(rowNumber);
    return { ok: true };
  }
  const changesSlot = action === 'changeSlot' || action === 'changeSlotAndNotify';
  if (changesSlot || ['confirmAndNotify', 'confirmSilently', 'reschedule', 'notificationSent', 'kilnProgress'].includes(action)) {
    const row = readRow(rowNumber);
    const booking = publicBooking(row);
    const details = bookingDetails(row);
    if (action === 'kilnProgress' &&
        (booking.status !== 'confirmed' || !['手拉胚', '陶杯刻畫'].includes(booking.experience))) return { conflict: true };
    if (action === 'reschedule') {
      if (booking.status === 'confirmed') return { conflict: true };
      sheet.getRange(rowNumber, 8).setValue('需另約時段');
      return { ok: true };
    }
    if (changesSlot && booking.status !== 'confirmed') return { conflict: true };
    if (!changesSlot && booking.status === 'confirmed' && data.date &&
        (data.date !== booking.date || data.time !== booking.time)) return { conflict: true };
    if (!hasDetails) {
      if (action === 'notificationSent') return null;
      if (maxColumns < detailsColumn) sheet.insertColumnsAfter(maxColumns, detailsColumn - maxColumns);
      const header = sheet.getRange(1, detailsColumn);
      if (!sheet.getRange(1, detailsColumn, lastRow, 1).isBlank()) throw new Error('Confirmation column already in use');
      header.setValue(BOOKING_DETAILS_HEADER);
    }
    const record = sheet.getRange(rowNumber, detailsColumn);
    if (action === 'kilnProgress') {
      if (details.kilnStage !== data.stage) {
        record.setValue(JSON.stringify({ ...details, kilnStage: data.stage, kilnUpdated: data.updated }));
      }
      return { ok: true };
    }
    if (action === 'notificationSent') {
      if (details.retryKey !== data.retryKey) return null;
      record.setValue(JSON.stringify({ ...details, notified: true }));
      return true;
    }
    if (changesSlot && (data.date !== booking.date || data.time !== booking.time)) {
      details.date = data.date;
      details.time = data.time;
      details.slotChanged = true;
      delete details.manualConfirmation;
      delete details.notified;
      delete details.retryKey;
      delete details.attemptedAt;
      if (action === 'changeSlotAndNotify' && row[9]) {
        details.retryKey = data.retryKey;
        details.attemptedAt = Date.now();
      }
      record.setValue(JSON.stringify(details));
    }
    if (action === 'changeSlot') return { ok: true };
    if (booking.status !== 'confirmed') {
      details.date = data.date || booking.date;
      details.time = data.time || booking.time;
      if (action === 'confirmSilently') details.manualConfirmation = true;
      record.setValue(JSON.stringify(details));
      sheet.getRange(rowNumber, 8).setValue('已確認');
    }
    if (action === 'confirmSilently') {
      if (!details.notified && !details.manualConfirmation) {
        record.setValue(JSON.stringify({ ...details, manualConfirmation: true }));
      }
      return { ok: true };
    }
    if (details.manualConfirmation) return { manualConfirmation: true };
    if (row[9] && !details.retryKey) {
      details.retryKey = data.retryKey;
      details.attemptedAt = Date.now();
      record.setValue(JSON.stringify(details));
    }
    return { ...booking, date: details.date || booking.date, time: details.time || booking.time,
      userId: row[9], ...details };
  }
  if (action !== 'link') return null;

  const row = sheet.getRange(rowNumber, 1, 1, BOOKING_HEADERS.length).getDisplayValues()[0];
  const createdValue = sheet.getRange(rowNumber, 9).getValue();
  const createdAt = createdValue instanceof Date ? createdValue.getTime() : Date.parse(createdValue);
  if (!Number.isFinite(createdAt) || data.timestamp < createdAt || data.timestamp - createdAt > 7 * 86400000) return null;
  const linkedUser = row[9];
  if (linkedUser && linkedUser !== data.userId) return null;
  if (!linkedUser) {
    sheet.getRange(rowNumber, 10, 1, 3).setValues([[data.userId, literalText(data.displayName || ''), new Date(data.timestamp)]]);
  }
  return { code: row[0], experience: row[1], date: row[2], time: row[3], people: Number(row[4]) };
}
