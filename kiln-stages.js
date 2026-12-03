const kilnStages = [
  ['drying', '乾燥中'],
  ['trimming-bisque', '修坯／素燒'],
  ['waiting', '等待排窯'],
  ['firing', '燒製中'],
  ['complete', '燒製完成'],
  ['inspection', '出窯檢查'],
  ['awaiting-shipment', '待寄送'],
  ['shipping', '寄送中，請留意包裹']
];

function renderKilnStages(stage, buildStep) {
  const timeline = document.createElement('ol');
  timeline.className = 'kiln-stages';
  timeline.setAttribute('aria-label', '陶藝作品進度');
  for (const [key, label] of kilnStages) {
    const item = document.createElement('li');
    if (key === stage) item.setAttribute('aria-current', 'step');
    if (buildStep) item.append(buildStep(key, label));
    else item.textContent = label;
    timeline.append(item);
  }
  return timeline;
}

if (typeof module !== 'undefined') module.exports = kilnStages;
