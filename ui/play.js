'use strict';

// Pure-DOM character mini-games (Kaiji E-Card duel & Victorique Wisdom Oracle / Riddles)
// and Focus Companion sheet controller. Zero innerHTML, zero network calls.
const CARD_LABELS = { emperor: '👑 皇帝', citizen: '🧑 市民', slave: '⛓ 奴隶' };
let sheetMode = ''; // '' | 'arcade' | 'focus'
let violetTab = 'decide'; // 'decide' | 'riddle'
let verdictCursor = 0, oracleDrawCursor = 0;
let focusPreset = 25;
const riddleDeck = typeof createRiddleDeck === 'function' ? createRiddleDeck(RIDDLES) : null;

// Kaiji E-Card Best-of-3 match state (in-memory only)
let ecard = null;
function newEcardMatch() {
  ecard = {
    youScore: 0,
    aiScore: 0,
    round: 1,
    youSide: 'emperor',
    hand: ['emperor', 'citizen', 'citizen'],
    aiHand: ['slave', 'citizen', 'citizen'],
    lastYou: '',
    lastAi: '',
    status: 'playing', // 'playing' | 'roundEnd' | 'matchEnd'
    message: getPersona('ember').arcade.lines.introEmperor,
  };
}
function startNextRound() {
  if (!ecard) return newEcardMatch();
  ecard.round++;
  ecard.youSide = ecard.youSide === 'emperor' ? 'slave' : 'emperor';
  ecard.hand = ecard.youSide === 'emperor' ? ['emperor', 'citizen', 'citizen'] : ['slave', 'citizen', 'citizen'];
  ecard.aiHand = ecard.youSide === 'emperor' ? ['slave', 'citizen', 'citizen'] : ['emperor', 'citizen', 'citizen'];
  ecard.lastYou = '';
  ecard.lastAi = '';
  ecard.status = 'playing';
  const lines = getPersona('ember').arcade.lines;
  ecard.message = ecard.youSide === 'emperor' ? lines.introEmperor : lines.introSlave;
}

function judgeEcard(youCard, aiCard) {
  if (youCard === aiCard) return 'draw';
  if (youCard === 'emperor' && aiCard === 'citizen') return 'win';
  if (youCard === 'citizen' && aiCard === 'slave') return 'win';
  if (youCard === 'slave' && aiCard === 'emperor') return 'win';
  return 'lose';
}

function playSoundSafe(kind) {
  if (state?.prefs?.soundFx !== false && typeof playSound === 'function') playSound(kind, true);
}

function renderEcard() {
  if (!ecard) newEcardMatch();
  $('ecardScore').textContent = '你 ' + ecard.youScore + ' : ' + ecard.aiScore + ' 开司';
  $('ecardSide').textContent = '第 ' + ecard.round + ' 局 · 你执' + (ecard.youSide === 'emperor' ? '【皇帝方】' : '【奴隶方】');
  $('ecardYouCard').textContent = ecard.lastYou ? CARD_LABELS[ecard.lastYou] : '？';
  $('ecardAiCard').textContent = ecard.lastAi ? CARD_LABELS[ecard.lastAi] : '？';
  $('ecardYouCard').classList.toggle('revealed', Boolean(ecard.lastYou));
  $('ecardAiCard').classList.toggle('revealed', Boolean(ecard.lastAi));
  $('ecardLine').textContent = '「' + ecard.message + '」';

  const handEl = $('ecardHand');
  handEl.replaceChildren();
  if (ecard.status === 'playing') {
    ecard.hand.forEach((card, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ecard-btn ' + card;
      btn.textContent = CARD_LABELS[card];
      btn.onclick = () => playEcardTurn(idx);
      handEl.append(btn);
    });
    $('ecardNext').hidden = true;
  } else {
    $('ecardNext').hidden = false;
    $('ecardNext').textContent = ecard.status === 'matchEnd' ? '再来一轮三局两胜' : '进入下一局（交换阵营）';
  }
}

function playEcardTurn(handIdx) {
  if (!ecard || ecard.status !== 'playing') return;
  const youCard = ecard.hand.splice(handIdx, 1)[0];
  const aiIdx = Math.floor(Math.random() * ecard.aiHand.length);
  const aiCard = ecard.aiHand.splice(aiIdx, 1)[0];
  ecard.lastYou = youCard;
  ecard.lastAi = aiCard;
  const outcome = judgeEcard(youCard, aiCard);
  const lines = getPersona('ember').arcade.lines;
  playSoundSafe('card');

  if (outcome === 'draw') {
    ecard.message = lines.draw;
    desk.petSignal('arcadeDraw').catch(() => {});
  } else if (outcome === 'win') {
    ecard.youScore++;
    ecard.message = youCard === 'slave' ? lines.winBySlave : youCard === 'emperor' ? lines.winByEmperor : lines.winByCitizen;
    if (ecard.youScore >= 2) {
      ecard.status = 'matchEnd';
      ecard.message = lines.matchWin;
    } else {
      ecard.status = 'roundEnd';
    }
    playSoundSafe('win');
    desk.petSignal('arcadeLose').catch(() => {}); // Kaiji lost the hand
  } else {
    ecard.aiScore++;
    ecard.message = aiCard === 'slave' ? lines.loseBySlave : aiCard === 'emperor' ? lines.loseByEmperor : lines.loseByCitizen;
    if (ecard.aiScore >= 2) {
      ecard.status = 'matchEnd';
      ecard.message = lines.matchLose;
    } else {
      ecard.status = 'roundEnd';
    }
    playSoundSafe('lose');
    desk.petSignal('arcadeWin').catch(() => {}); // Kaiji won the hand
  }
  renderEcard();
}

function resetRiddleReveal() {
  $('riddleHintText').hidden = true;
  $('riddleAnswerText').hidden = true;
}

function renderRiddleCats() {
  if (!riddleDeck || !$('riddleCats')) return;
  const counts = riddleDeck.counts();
  const nodes = RIDDLE_CATEGORIES.map(cat => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'riddle-cat' + (riddleDeck.category === cat.id ? ' selected' : '');
    btn.dataset.cat = cat.id;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(riddleDeck.category === cat.id));
    btn.textContent = cat.id === 'all' ? cat.label + ' ' + (counts.all || 0) : cat.label;
    btn.onclick = () => {
      if (riddleDeck.category === cat.id) return;
      riddleDeck.setCategory(cat.id);
      resetRiddleReveal();
      playSoundSafe('page');
      renderVioletArcade();
    };
    return btn;
  });
  $('riddleCats').replaceChildren(...nodes);
}

function renderVioletArcade() {
  $('tabDecide').classList.toggle('selected', violetTab === 'decide');
  $('tabRiddle').classList.toggle('selected', violetTab === 'riddle');
  $('violetDecide').hidden = violetTab !== 'decide';
  $('violetRiddle').hidden = violetTab !== 'riddle';
  if (!riddleDeck) return;
  renderRiddleCats();
  const entry = riddleDeck.current();
  if (!entry) return;
  const r = entry.riddle;
  const catLabel = RIDDLE_CAT_LABELS[r.cat] || '书塔短谜';
  const stars = '★'.repeat(r.stars || 1) + '☆'.repeat(Math.max(0, 3 - (r.stars || 1)));
  $('riddleTag').textContent = catLabel + ' · ' + stars;
  $('riddleNo').textContent = (entry.round > 1 ? '第 ' + entry.round + ' 轮 · ' : '本轮 ') + entry.pos + ' / ' + entry.total;
  $('riddleQ').textContent = r.q;
  $('riddleHintText').textContent = '提示：' + r.hint;
  $('riddleAnswerText').textContent = '真相：' + r.a;
  $('riddlePrevBtn').disabled = !riddleDeck.canPrev();
}

function renderFocusSheet() {
  const who = state?.prefs?.character || 'violet';
  const f = state?.focus || { active: false, paused: false, remainingSec: focusPreset * 60, totalSec: focusPreset * 60, deferAlerts: true, deferred: 0 };
  $('sheetTitle').textContent = who === 'ember' ? '限时翻盘 · 专注计时' : '圣玛格丽特书塔 · 专注自习';
  $('sheetSub').textContent = who === 'ember'
    ? '专注期间我替你守着飞书动静，倒计时结束一口气汇报。'
    : '钟声响起前我会安静陪你读书，飞书动静可先替你暂存。';
  const sec = f.active ? Math.max(0, f.remainingSec) : focusPreset * 60;
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  $('focusClock').textContent = mm + ':' + ss;
  $('focusSetup').hidden = !!f.active;
  $('focusRunning').hidden = !f.active;
  $('focusDefer').checked = f.deferAlerts !== false;
  document.querySelectorAll('[data-focus-min]').forEach(el => {
    el.classList.toggle('selected', Number(el.dataset.focusMin) === focusPreset);
  });
  if (f.active) {
    $('focusToggle').textContent = f.paused ? '继续计时' : '暂停';
    $('focusMeta').textContent = f.paused
      ? '已暂停 · 随时可以继续'
      : f.deferAlerts
        ? (f.deferred > 0 ? '专注中 · 已静默暂存 ' + f.deferred + ' 处飞书动静，结束后汇总提醒' : '专注中 · 飞书提醒已静默暂存')
        : '专注中 · 飞书提醒保持正常弹出';
  }
}

function renderSheet() {
  if (!sheetMode || !state) {
    $('sheet').hidden = true;
    return;
  }
  $('sheet').hidden = false;
  const who = state.prefs.character;
  $('sheetArcade').hidden = sheetMode !== 'arcade';
  $('sheetFocus').hidden = sheetMode !== 'focus';
  if (sheetMode === 'arcade') {
    const arc = getPersona(who).arcade;
    $('sheetTitle').textContent = arc.title;
    $('sheetSub').textContent = arc.subtitle;
    $('arcadeViolet').hidden = who !== 'violet';
    $('arcadeEmber').hidden = who !== 'ember';
    if (who === 'violet') renderVioletArcade();
    else renderEcard();
  } else {
    renderFocusSheet();
  }
}

function openSheet(mode) {
  if (!state) return;
  if (draft) back(true);
  sheetMode = mode;
  renderSheet();
}

function closeSheet() {
  sheetMode = '';
  $('sheet').hidden = true;
}

// Wire Arcade & Focus events
on('openArcade', () => openSheet('arcade'));
on('openFocus', () => openSheet('focus'));
on('sheetClose', closeSheet);
on('tabDecide', () => { violetTab = 'decide'; renderVioletArcade(); });
on('tabRiddle', () => { violetTab = 'riddle'; renderVioletArcade(); });

on('decideRun', () => {
  const a = $('optA').value.trim();
  const b = $('optB').value.trim();
  const persona = getPersona('violet');
  playSoundSafe('page');
  if (!a && !b) {
    $('decideResult').textContent = '「' + pickCycle(persona.pet.oracles, oracleDrawCursor++) + '」';
  } else {
    const pool = [a || '先修最关键的 Bug', b || '先泡一杯热茶歇 5 分钟'];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    $('decideResult').textContent = '「' + pickCycle(persona.arcade.verdicts, verdictCursor++)(pick) + '」';
  }
  $('decideResult').hidden = false;
  desk.petSignal('arcadeDraw').catch(() => {});
});

on('riddleHintBtn', () => {
  $('riddleHintText').hidden = false;
  playSoundSafe('page');
});
on('riddleAnswerBtn', () => {
  $('riddleAnswerText').hidden = false;
  playSoundSafe('candy');
  desk.petSignal('arcadeWin').catch(() => {});
});
on('riddlePrevBtn', () => {
  if (!riddleDeck || !riddleDeck.canPrev()) return;
  riddleDeck.prev();
  resetRiddleReveal();
  playSoundSafe('page');
  renderVioletArcade();
});
on('riddleNextBtn', () => {
  if (!riddleDeck) return;
  riddleDeck.next();
  resetRiddleReveal();
  playSoundSafe('page');
  renderVioletArcade();
});

on('ecardNext', () => {
  if (ecard?.status === 'matchEnd') newEcardMatch();
  else startNextRound();
  playSoundSafe('card');
  renderEcard();
});

document.querySelectorAll('[data-focus-min]').forEach(el => {
  el.onclick = () => {
    focusPreset = Number(el.dataset.focusMin);
    $('focusCustom').value = '';
    renderFocusSheet();
  };
});
$('focusCustom').addEventListener('input', () => {
  const n = parseInt($('focusCustom').value, 10);
  if (Number.isInteger(n) && n >= 1 && n <= 120) {
    focusPreset = n;
    document.querySelectorAll('[data-focus-min]').forEach(el => el.classList.remove('selected'));
    $('focusClock').textContent = String(n).padStart(2, '0') + ':00';
  }
});

on('focusStartBtn', async () => {
  const custom = parseInt($('focusCustom').value, 10);
  const minutes = Number.isInteger(custom) && custom >= 1 && custom <= 120 ? custom : focusPreset;
  await desk.focusAction('start', { minutes, deferAlerts: $('focusDefer').checked });
  playSoundSafe('page');
});
on('focusToggle', () => desk.focusAction(state?.focus?.paused ? 'resume' : 'pause'));
on('focusStop', () => desk.focusAction('stop'));
