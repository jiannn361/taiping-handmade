const adminLogin = document.getElementById('admin-login');
const keyInput = document.getElementById('admin-key');
const adminPanel = document.getElementById('admin-panel');
const results = document.getElementById('admin-results');
const adminStatus = document.getElementById('admin-status');
const search = document.getElementById('admin-search');
const codeInput = document.getElementById('admin-code');
let adminSession;

function logout() {
  adminSession = undefined;
  adminPanel.hidden = true;
  adminLogin.hidden = false;
  results.replaceChildren();
  closureForm.reset();
  closureList.replaceChildren();
  closureStatus.textContent = '';
  kilnWorksPanel.open = false;
  kilnWorksForm.reset();
  kilnWorksList.replaceChildren();
  kilnWorksStatus.textContent = '';
  keyInput.value = '';
  codeInput.value = '';
  adminStatus.textContent = '';
}

function adminBookingCard(row, session) {
  const card = document.createElement('article');
  card.className = 'kiln-result';
  const heading = document.createElement('h2');
  heading.textContent = shortBookingCode(row.code);
  heading.style.overflowWrap = 'anywhere';
  card.append(heading);

  const confirmed = row.status === 'confirmed';
  const lineStatus = row.line_linked_at
    ? `已收到 LINE 訊息${row.line_display_name ? `｜LINE 名稱：${row.line_display_name}` : ''}`
    : '尚未收到 LINE 訊息';
  const actions = confirmed ? document.createElement('details') : card;
  if (confirmed) {
    const summary = document.createElement('summary');
    summary.textContent = '管理預約';
    actions.append(summary);
  }
  const details = [
    `${row.experience}｜${row.date} ${row.time}｜${row.people} 人`,
    `預約人：${row.name}｜${row.phone}`,
    { confirmed: '已確認預約', reschedule: '需另約時段', pending: '待確認預約' }[row.status]
  ];
  for (const detail of details) {
    const paragraph = document.createElement('p');
    paragraph.textContent = detail;
    card.append(paragraph);
  }
  const lineDetails = [lineStatus,
    ...(confirmed ? [row.slotChanged && row.lineNotified ? 'LINE 已受理改期通知'
      : row.slotChanged && !row.manualConfirmation ? '新時段尚無 LINE 通知紀錄'
      : row.lineNotified ? 'LINE 已受理確認通知'
      : row.manualConfirmation ? '已手動確認，未發送小卡' : '尚無 LINE 確認通知紀錄'] : [])
  ];
  for (const detail of lineDetails) {
    const paragraph = document.createElement('p');
    paragraph.textContent = detail;
    actions.append(paragraph);
  }

  {
    const form = document.createElement('form');
    form.className = 'booking-confirm-form';
    for (const [type, labelText, value] of [
      ['date', '確認日期', row.date], ['time', '確認時間', row.time]
    ]) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = type;
      input.name = type;
      input.value = value;
      input.required = true;
      label.append(labelText + ' ', input);
      form.append(label);
    }
    const confirm = document.createElement('button');
    confirm.className = 'secondary';
    confirm.textContent = confirmed ? '儲存時段並發送 LINE 小卡' : '確認預約並發送 LINE 通知';
    const confirmOnly = document.createElement('button');
    confirmOnly.className = 'secondary';
    confirmOnly.textContent = confirmed ? '只儲存時段' : '只標記已確認';
    form.append(confirmOnly);
    if (!confirmed || row.line_linked_at) form.append(confirm);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      confirm.disabled = confirmOnly.disabled = true;
      const slot = Object.fromEntries(new FormData(form));
      const send = event.submitter === confirm;
      const action = confirmed ? (send ? 'changeSlotAndNotify' : 'changeSlot') : (send ? 'confirm' : 'confirmSilently');
      await loadBookings(session, { code: row.code, action, ...slot });
      confirm.disabled = confirmOnly.disabled = false;
    });
    actions.append(form);
    if (!confirmed && row.status !== 'reschedule') {
      const reschedule = document.createElement('button');
      reschedule.type = 'button';
      reschedule.className = 'secondary';
      reschedule.textContent = '標記為需另約時段';
      reschedule.addEventListener('click', () => loadBookings(session, { code: row.code, action: 'reschedule' }));
      card.append(reschedule);
    }
  }
  if (row.status === 'confirmed' && !row.lineNotified && !row.manualConfirmation) {
    const handled = document.createElement('button');
    handled.type = 'button';
    handled.className = 'secondary';
    handled.textContent = '標記為已手動確認';
    handled.addEventListener('click', () => loadBookings(session, { code: row.code, action: 'confirmSilently' }));
    actions.append(handled);
    if (row.line_linked_at) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'secondary';
      retry.textContent = row.slotChanged ? '發送改期 LINE 小卡' : '發送 LINE 確認通知';
      retry.addEventListener('click', () => loadBookings(session, { code: row.code }));
      actions.append(retry);
    }
  }
  if (row.status === 'confirmed' && ['手拉胚', '陶杯刻畫'].includes(row.experience)) {
    const progress = document.createElement('details');
    const title = document.createElement('summary');
    const current = kilnStages.find(([stage]) => stage === row.kilnStage);
    title.textContent = current ? '陶藝作品進度｜' + current[1] : '陶藝作品進度';
    const updated = document.createElement('p');
    updated.textContent = row.kilnUpdated ? '最後更新｜' + row.kilnUpdated : '尚未登記進度';
    const timeline = renderKilnStages(row.kilnStage, (stage, label) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = label;
      button.disabled = stage === row.kilnStage;
      button.addEventListener('click', () => loadBookings(session, { code: row.code, action: 'kilnProgress', stage }));
      return button;
    });
    progress.append(title, updated, timeline);
    card.append(progress);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'secondary';
  remove.textContent = '刪除預約';
  remove.addEventListener('click', async () => {
    if (!window.confirm(`確定刪除 ${shortBookingCode(row.code)}（${row.date} ${row.time}）？刪除後無法復原。`)) return;
    remove.disabled = true;
    await loadBookings(session, { code: row.code, action: 'delete' });
    remove.disabled = false;
  });
  actions.append(remove);
  if (confirmed) card.append(actions);
  return card;
}

async function loadBookings(session, change) {
  if (!session || adminSession !== session || session.loading) return;
  session.loading = true;
  adminStatus.textContent = '讀取中…';
  const headers = { Authorization: `Bearer ${session.key}` };
  try {
    let updateMessage;
    if (change) {
      const { code, ...details } = change;
      const update = await fetch(`/api/bookings?code=${encodeURIComponent(code)}`, {
        method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(details)
      });
      const result = await update.json();
      if (!update.ok) throw new Error(result.error || '無法更新預約。');
      updateMessage = {
        sent: '已儲存預約時段，LINE 已受理小卡通知。',
        unlinked: '預約已確認。客人尚未連結 LINE，請用其他方式通知。',
        failed: '預約已確認。LINE 發送結果未確認，可在名單重試。',
        manual: '預約已確認。請先到 LINE 聊天室核對通知紀錄，再視需要手動聯絡。',
        handled: '此筆預約已手動確認。'
      }[result.notification] || {
        delete: '已刪除預約。',
        changeSlot: '已儲存預約時段。',
        confirmSilently: '已標記為已確認，未發送 LINE 小卡。',
        kilnProgress: '已更新這筆預約的陶藝作品進度。',
        reschedule: '已標記為需另約時段，請聯絡客人協調。'
      }[change.action];
    }
    const code = codeInput.value.trim();
    const response = await fetch(`/api/bookings?code=${encodeURIComponent(code)}`, { headers, cache: 'no-store' });
    if (adminSession !== session) return;
    if (response.status === 401) {
      logout();
      adminStatus.textContent = '管理金鑰不正確。';
      return;
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '無法讀取預約。');
    if (adminSession !== session) return;
    adminLogin.hidden = true;
    adminPanel.hidden = false;
    results.replaceChildren(...result.rows.map(row => adminBookingCard(row, session)));
    adminStatus.textContent = updateMessage || (result.rows.length ? `顯示 ${result.rows.length} 筆預約。` : '查無預約。');
  } catch (error) {
    if (adminSession === session) {
      adminStatus.textContent = error.message || '已登入，但名單暫時無法讀取。';
    }
  } finally {
    session.loading = false;
  }
}

adminLogin.addEventListener('submit', async event => {
  event.preventDefault();
  const key = keyInput.value.replace(/\s/g, '');
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    adminStatus.textContent = '管理金鑰應是 64 個英文字母 a–f 或數字。請貼上 BOOKING_ADMIN_KEY 的值。';
    return;
  }
  const session = { key };
  adminSession = session;
  adminStatus.textContent = '驗證管理金鑰中…';
  try {
    const response = await fetch('/api/bookings?check=1', {
      headers: { Authorization: `Bearer ${key}` }, cache: 'no-store'
    });
    const result = await response.json().catch(() => ({}));
    if (adminSession !== session) return;
    if (!response.ok || !result.authenticated) {
      adminStatus.textContent = response.status === 401
        ? '管理金鑰不符合正式站的 BOOKING_ADMIN_KEY。'
        : result.error || '暫時無法驗證管理金鑰，請稍後重試。';
      return;
    }
    keyInput.value = '';
    adminLogin.hidden = true;
    adminPanel.hidden = false;
    await Promise.all([loadBookings(session), loadClosures(session)]);
  } catch {
    if (adminSession === session) adminStatus.textContent = '連不到預約系統，請稍後重試。';
  }
});
search.addEventListener('submit', event => {
  event.preventDefault();
  loadBookings(adminSession);
});
document.getElementById('admin-logout').addEventListener('click', logout);
window.addEventListener('pagehide', logout);

const closureForm = document.getElementById('admin-closure-form');
const closureList = document.getElementById('admin-closures');
const closureStatus = document.getElementById('admin-closure-status');

const kilnWorksPanel = document.getElementById('admin-kiln-works');
const kilnWorksForm = document.getElementById('admin-kiln-form');
const kilnWorksList = document.getElementById('admin-kiln-list');
const kilnWorksStatus = document.getElementById('admin-kiln-status');

function fillKilnSelect(select, stage) {
  select.replaceChildren(...kilnStages.map(([key, label]) => new Option(label, key, false, key === stage)));
}

function kilnWorkCard(work, session) {
  const entry = document.createElement('section');
  entry.className = 'kiln-result';
  const title = document.createElement('h3');
  title.textContent = work.label;
  const link = document.createElement('a');
  link.href = 'kiln-status.html?code=' + encodeURIComponent(work.code);
  link.textContent = work.code;
  link.style.overflowWrap = 'anywhere';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'secondary';
  copy.textContent = '複製查詢連結';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      kilnWorksStatus.textContent = '已複製查詢連結。';
    } catch {
      kilnWorksStatus.textContent = '無法自動複製，可長按查詢編號複製連結。';
    }
  });
  const updated = document.createElement('p');
  updated.textContent = '最後更新｜' + work.updated;
  const form = document.createElement('form');
  form.className = 'fields';
  const label = document.createElement('label');
  const select = document.createElement('select');
  fillKilnSelect(select, work.stage);
  label.append('作品進度 ', select);
  const save = document.createElement('button');
  save.className = 'secondary';
  save.textContent = '儲存進度';
  form.append(label, save);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    const saved = await requestKilnWorks(session, { code: work.code, stage: select.value });
    if (saved && adminSession === session) entry.replaceWith(kilnWorkCard(saved.work, session));
    save.disabled = false;
  });
  entry.append(title, link, copy, updated, form);
  return entry;
}

async function requestKilnWorks(session, change) {
  if (!session || adminSession !== session || session.kilnLoading) return;
  session.kilnLoading = true;
  kilnWorksStatus.textContent = change ? '儲存中…' : '讀取中…';
  try {
    const headers = { Authorization: 'Bearer ' + session.key, 'Content-Type': 'application/json' };
    const response = await fetch('/api/bookings?kilnWorks=1', change
      ? { method: 'PATCH', headers, body: JSON.stringify(change) }
      : { headers, cache: 'no-store' });
    const data = await response.json();
    if (adminSession !== session) return;
    if (!response.ok) throw new Error(data.error || '暫時無法讀寫作品進度。');
    kilnWorksStatus.textContent = change ? '已儲存。' : data.works.length ? '' : '目前沒有補登作品。';
    return data;
  } catch (error) {
    if (adminSession === session) kilnWorksStatus.textContent = error.message;
  } finally {
    session.kilnLoading = false;
  }
}

fillKilnSelect(kilnWorksForm.elements.stage);
kilnWorksPanel.addEventListener('toggle', async () => {
  if (!kilnWorksPanel.open) return;
  const session = adminSession;
  const data = await requestKilnWorks(session);
  if (data && adminSession === session) kilnWorksList.replaceChildren(...data.works.map(work => kilnWorkCard(work, session)));
});
kilnWorksForm.addEventListener('submit', async event => {
  event.preventDefault();
  const session = adminSession;
  if (!session || session.kilnLoading) return;
  const fields = Object.fromEntries(new FormData(kilnWorksForm));
  if (!fields.label.trim()) {
    kilnWorksStatus.textContent = '請填寫作品名稱。';
    return;
  }
  const draft = JSON.stringify(fields);
  if (session.kilnDraft !== draft) {
    session.kilnDraft = draft;
    session.kilnCode = 'KILN-' + crypto.randomUUID().replaceAll('-', '').toUpperCase();
  }
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  const data = await requestKilnWorks(session, { ...fields, code: session.kilnCode });
  if (submit) submit.disabled = false;
  if (!data || adminSession !== session) return;
  kilnWorksList.prepend(kilnWorkCard(data.work, session));
  kilnWorksForm.reset();
  delete session.kilnDraft;
});

async function loadClosures(session, change) {
  if (!session || adminSession !== session || session.closuresLoading) return;
  session.closuresLoading = true;
  const submit = closureForm.querySelector('button');
  submit.disabled = true;
  closureStatus.textContent = change ? '儲存中…' : '讀取暫停日期中…';
  const headers = { Authorization: 'Bearer ' + session.key, 'Content-Type': 'application/json' };
  const endpoint = '/api/bookings?closures=1';
  try {
    const response = await fetch(endpoint, change
      ? { method: 'PATCH', headers, body: JSON.stringify(change) }
      : { headers, cache: 'no-store' });
    const result = await response.json();
    if (adminSession !== session) return;
    if (!response.ok) throw new Error(result.error || '暫時無法讀寫暫停日期。');
    closureList.replaceChildren(...result.closures.map(({ date, experience }) => {
      const item = document.createElement('li');
      item.textContent = date + '｜' + experience;
      const reopen = document.createElement('button');
      reopen.type = 'button';
      reopen.className = 'secondary';
      reopen.textContent = '取消這筆暫停設定';
      reopen.setAttribute('aria-label', '取消 ' + date + ' ' + experience + ' 的暫停設定');
      reopen.addEventListener('click', () => loadClosures(session, { date, experience, closed: false }));
      item.append(reopen);
      return item;
    }));
    closureStatus.textContent = change ? '已儲存日期設定。'
      : result.closures.length ? '下方是已設定的臨時暫停日期。' : '目前尚未新增臨時暫停日期。';
  } catch (error) {
    if (adminSession === session) closureStatus.textContent = error.message || '暫時無法讀寫暫停日期。';
  } finally {
    session.closuresLoading = false;
    if (adminSession === session) submit.disabled = false;
  }
}

closureForm.addEventListener('submit', event => {
  event.preventDefault();
  const date = document.getElementById('admin-closure-date').value;
  const experience = document.getElementById('admin-closure-experience').value;
  loadClosures(adminSession, { date, experience, closed: true });
});
