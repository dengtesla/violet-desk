'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RIDDLE_CATEGORIES, RIDDLES, createRiddleDeck } = require('../ui/riddles.js');

function lcg(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('riddle bank contains 80 well-formed, unique riddles balanced across all four categories', () => {
  assert.equal(RIDDLES.length, 80);
  const validCats = new Set(RIDDLE_CATEGORIES.filter(c => c.id !== 'all').map(c => c.id));
  const ids = new Set();
  const questions = new Set();
  const counts = {};

  for (const r of RIDDLES) {
    assert.ok(typeof r.id === 'string' && r.id.length > 0);
    assert.ok(!ids.has(r.id), 'duplicate id ' + r.id);
    ids.add(r.id);

    assert.ok(validCats.has(r.cat), 'invalid category ' + r.cat);
    counts[r.cat] = (counts[r.cat] || 0) + 1;

    assert.ok([1, 2, 3].includes(r.stars), 'invalid stars for ' + r.id);
    for (const field of ['q', 'hint', 'a']) {
      assert.equal(typeof r[field], 'string');
      assert.ok(r[field].trim().length >= 2, `empty ${field} in ${r.id}`);
      assert.ok(!r[field].includes('**'), `raw markdown asterisk in ${r.id}.${field}`);
    }
    assert.ok(!questions.has(r.q), 'duplicate question ' + r.id);
    questions.add(r.q);
  }

  assert.deepEqual(counts, { mystery: 20, soup: 20, logic: 20, classic: 20 });
});

test('riddle deck traverses all 80 riddles without repeats before reshuffling a new non-adjacent round', () => {
  const deck = createRiddleDeck(RIDDLES, lcg(1337));
  assert.equal(deck.category, 'all');
  assert.equal(deck.canPrev(), false);

  const firstRound = [deck.current().riddle.id];
  for (let i = 1; i < RIDDLES.length; i++) {
    const entry = deck.next();
    assert.equal(entry.round, 1);
    assert.equal(entry.pos, i + 1);
    assert.equal(entry.total, 80);
    firstRound.push(entry.riddle.id);
  }
  assert.equal(new Set(firstRound).size, 80);
  assert.notDeepEqual(firstRound, RIDDLES.map(r => r.id));

  const nextRoundStart = deck.next();
  assert.equal(nextRoundStart.round, 2);
  assert.equal(nextRoundStart.pos, 1);
  assert.notEqual(nextRoundStart.riddle.id, firstRound.at(-1));
});

test('category filtering isolates pools, remembers per-category progress, and supports prev/next navigation', () => {
  const deck = createRiddleDeck(RIDDLES, lcg(2026));
  const initialAll = deck.current().riddle.id;

  const m1 = deck.setCategory('mystery');
  assert.equal(m1.category, 'mystery');
  assert.equal(m1.riddle.cat, 'mystery');
  assert.equal(m1.total, 20);
  assert.equal(m1.pos, 1);
  assert.notEqual(m1.riddle.id, initialAll);

  const m2 = deck.next();
  assert.equal(m2.pos, 2);
  assert.equal(m2.riddle.cat, 'mystery');

  const s1 = deck.setCategory('soup');
  assert.equal(s1.category, 'soup');
  assert.equal(s1.riddle.cat, 'soup');
  assert.equal(s1.pos, 1);

  // Returning to mystery resumes where we left off without duplicating m2
  const resumedMystery = deck.setCategory('mystery');
  assert.equal(resumedMystery.category, 'mystery');
  assert.equal(resumedMystery.riddle.id, m2.riddle.id);

  // Stepping back traverses history cleanly
  assert.equal(deck.canPrev(), true);
  assert.equal(deck.prev().riddle.id, s1.riddle.id);
  assert.equal(deck.prev().riddle.id, m2.riddle.id);
  assert.equal(deck.next().riddle.id, s1.riddle.id);

  // Invalid category falls back safely to all
  const fallback = deck.setCategory('unknown');
  assert.equal(fallback.category, 'all');
  assert.equal(fallback.total, 80);
});
