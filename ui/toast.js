'use strict';

const toast = document.getElementById('toast');
const rows = document.getElementById('rows');
const template = document.getElementById('rowContent');

function conversation({ name, count, key }, preview) {
  const row = document.createElement(preview ? 'div' : 'button');
  row.className = preview ? 'row preview' : 'row';
  row.append(template.content.cloneNode(true));
  row.querySelector('.name').textContent = preview ? '提醒预览' : name;
  const number = Number.isSafeInteger(count) && count > 0 ? count : 1;
  row.querySelector('.count').textContent = number + ' 条';
  if (!preview) {
    row.type = 'button';
    row.addEventListener('click', () => desk.alertAction('open', key));
  }
  return row;
}

desk.onAction(({ palette, sample, rows: incoming }) => {
  document.documentElement.dataset.palette = palette;
  const items = Array.isArray(incoming) ? incoming.slice(0, 3) : [];
  if (sample) {
    rows.replaceChildren(conversation({ count: items[0]?.count }, true));
  } else {
    rows.replaceChildren(...items.map(item => conversation(item, false)));
  }
});

document.getElementById('settings').addEventListener('click', () => desk.alertAction('settings'));
document.getElementById('close').addEventListener('click', () => desk.alertAction('dismiss'));
toast.addEventListener('mouseenter', () => desk.alertAction('hold'));
toast.addEventListener('mouseleave', () => desk.alertAction('release'));
document.addEventListener('contextmenu', event => event.preventDefault());
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') desk.alertAction('dismiss');
});
