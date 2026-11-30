const kilnLookup = document.getElementById('kiln-lookup');
const kilnCode = document.getElementById('kiln-code');
const kilnMessage = document.getElementById('kiln-message');
const kilnResult = document.getElementById('kiln-result');
const kilnTimeline = document.getElementById('kiln-stages');
const kilnUpdated = document.getElementById('kiln-updated');
let activeLookup;

kilnCode.addEventListener('input', () => {
  activeLookup?.abort();
  kilnMessage.textContent = '';
  kilnResult.hidden = true;
});

kilnLookup.addEventListener('submit', async event => {
  event.preventDefault();
  activeLookup?.abort();
  const code = kilnCode.value.trim().toUpperCase();
  let batch = Object.hasOwn(kilnBatches, code) ? kilnBatches[code] : null;
  kilnResult.hidden = true;
  if (!batch && /^KILN-[0-9A-F]{32}$/.test(code)) {
    const lookup = new AbortController();
    activeLookup = lookup;
    kilnMessage.textContent = '查詢中…';
    try {
      const response = await fetch('/api/bookings?kilnCode=' + encodeURIComponent(code), { signal: lookup.signal });
      if (response.ok) batch = await response.json();
      else if (response.status !== 404) throw new Error();
    } catch {
      if (!lookup.signal.aborted) kilnMessage.textContent = '暫時無法查詢進度，請稍後再試。';
      return;
    }
    if (lookup.signal.aborted) return;
  }
  const current = kilnStages.findIndex(([stage]) => stage === batch?.stage);

  if (current === -1) {
    kilnMessage.textContent = '查不到這個批次。請確認查詢碼，或向工作室詢問。';
    kilnResult.hidden = true;
    return;
  }

  kilnTimeline.replaceChildren(...kilnStages.map(([, label], index) => {
    const item = document.createElement('li');
    item.textContent = label;
    if (index === current) item.setAttribute('aria-current', 'step');
    return item;
  }));
  kilnUpdated.dateTime = batch.updated;
  kilnUpdated.textContent = batch.updated;
  kilnMessage.textContent = '目前進度：' + kilnStages[current][1];
  kilnResult.hidden = false;
});

const sharedCode = new URLSearchParams(location.search).get('code')?.trim().toUpperCase();
if (sharedCode && /^KILN-[0-9A-Z]{4,32}$/.test(sharedCode)) {
  kilnCode.value = sharedCode;
  kilnLookup.requestSubmit();
}
