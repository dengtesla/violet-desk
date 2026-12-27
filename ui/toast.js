'use strict';

const toast = document.getElementById('toast');
const rows = document.getElementById('rows');
const heading = document.getElementById('heading');
const note = document.getElementById('note');
const progress = document.getElementById('progress');
const template = document.getElementById('rowContent');
document.body.classList.toggle('opaque',location.hash==='#opaque');

function conversation({ name, count, key, bound }, preview, clickMode, previewLabel) {
  const readonly = preview || clickMode === 'none';
  const row = document.createElement(readonly ? 'div' : 'button');
  row.className = 'row' + (readonly ? ' readonly' : '') + (bound ? ' bound' : '');
  row.append(template.content.cloneNode(true));
  row.querySelector('.name').textContent = preview ? previewLabel : name;
  const tag = row.querySelector('.tag');
  if (bound && !preview) tag.hidden = false;
  const number = Number.isSafeInteger(count) && count > 0 ? count : 1;
  row.querySelector('.count').textContent = number + ' 条';
  if (!readonly) {
    row.type = 'button';
    row.title = bound && clickMode === 'direct' ? '点击展开桌宠私聊窗口' : '点击直接打开飞书对应会话';
    row.addEventListener('click', async () => {
      if(row.disabled)return;
      row.disabled=true;
      try{
        await desk.alertAction('open', key);
      }catch{
        if(!row.isConnected)return;
        note.textContent='打开失败，请点击会话重试。';
        note.hidden=false;
      }finally{row.disabled=false;}
    });
  }
  return row;
}

function resetProgress(duration) {
  progress.style.animation = 'none';
  toast.classList.remove('paused');
  if (duration > 0) {
    progress.style.setProperty('--dur', duration + 'ms');
    void progress.offsetWidth;
    progress.style.animation = '';
  }
}

desk.onAction(({ palette, character, sample, clickMode, kind, pulse, duration, rows: incoming }) => {
  const who = character || (String(palette || '').startsWith('ember') ? 'ember' : 'violet');
  const mode = clickMode || 'direct';
  const category = sample ? 'preview' : (kind || 'other');
  document.documentElement.dataset.palette = palette;
  document.documentElement.dataset.character = who;
  toast.dataset.kind = category;
  const copy = getPersona(who).panel;
  const spec = copy.toastKinds?.[category] || copy.toastKinds?.other || { title: copy.toastTitle, notes: [''] };
  heading.textContent = spec.title;
  const line = pickCycle(spec.notes, pulse || 0);
  note.textContent = line ? '「' + line + '」' : '';
  note.hidden = !line;
  const items = Array.isArray(incoming) ? incoming.slice(0, 3) : [];
  toast.classList.toggle('single', !sample && mode !== 'none' && items.length === 1);
  if (sample) {
    note.textContent = '这是预览，收到真实消息后才能跳转。';
    note.hidden = false;
    const label = mode === 'none' ? '示例会话（仅提示，不可点击）' : copy.toastPreview;
    rows.replaceChildren(conversation({ count: items[0]?.count, bound: false }, true, mode, label));
  } else {
    rows.replaceChildren(...items.map(item => conversation(item, false, mode, copy.toastPreview)));
    if(items.length>1 && mode!=='none'){
      note.textContent = '点击下方会话，打开对应聊天。';
      note.hidden = false;
    }
  }
  resetProgress(items.length ? (duration || (sample ? 6000 : 9000)) : 0);
});

// A single alert has one unambiguous destination. Never forward icon clicks.
toast.addEventListener('click', e => {
  if(!toast.classList.contains('single') || e.target.closest('button'))return;
  rows.querySelector('button.row')?.click();
});
document.getElementById('settings').addEventListener('click', () => desk.alertAction('settings'));
document.getElementById('close').addEventListener('click', () => desk.alertAction('dismiss'));
toast.addEventListener('mouseenter', () => {
  toast.classList.add('paused');
  desk.alertAction('hold');
});
toast.addEventListener('mouseleave', () => {
  toast.classList.remove('paused');
  desk.alertAction('release');
});
document.addEventListener('contextmenu', event => event.preventDefault());
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') desk.alertAction('dismiss');
});
