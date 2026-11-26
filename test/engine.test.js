const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');

const root = path.join(__dirname, '..');
const LEVELS = Array.from({ length: E.MAX_LEVEL }, (_, i) => i + 1);

test('version agrees across package.json, sw.js and CHANGELOG.md', () => {
  assert.match(E.VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, E.VERSION, 'package.json');
  assert.ok(fs.readFileSync(path.join(root, 'sw.js'), 'utf8').includes(`const CACHE = 'brainset-${E.VERSION}'`), 'sw.js CACHE');
  assert.ok(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').includes(`**${E.VERSION}**`), 'CHANGELOG.md');
});

test('a daily set is study, math, three skills, recall', () => {
  const p = E.plan('2026-11-26');
  assert.equal(p.rounds.length, 6);
  assert.equal(p.rounds[0], 'study');
  assert.equal(p.rounds[1], 'math');
  assert.equal(p.rounds[5], 'recall');
  const core = p.rounds.slice(2, 5);
  assert.equal(new Set(core).size, 3);
  core.forEach((g) => assert.ok(E.CORE.includes(g)));
  // About five minutes, plus intro cards.
  assert.equal(E.planSecs(p), 15 + 45 + 180 + 30);
});

test('every skill comes up 3 days in 5', () => {
  const counts = Object.fromEntries(E.CORE.map((g) => [g, 0]));
  for (let i = 0; i < 5; i++) E.plan(E.addDays('2026-11-26', i)).rounds.slice(2, 5).forEach((g) => counts[g]++);
  assert.deepEqual(Object.values(counts), [3, 3, 3, 3, 3]);
});

test('same seed, same set and same puzzles', () => {
  assert.deepEqual(E.plan('2026-11-26'), E.plan('2026-11-26'));
  assert.notDeepEqual(E.plan('2026-11-26').words, E.plan('2026-11-27').words);
  for (const g of E.SKILLS) {
    assert.deepEqual(E.trial(g, '2026-11-26', 3, 5), E.trial(g, '2026-11-26', 3, 5), g);
  }
  assert.notDeepEqual(E.trial('math', '2026-11-26', 3, 5), E.trial('math', '2026-11-26', 4, 5));
});

test('words: 6 to study, a board of 12 that holds them', () => {
  const w = E.studyWords('2026-11-26');
  assert.equal(w.shown.length, 6);
  assert.equal(w.board.length, 12);
  assert.equal(new Set(w.board).size, 12);
  w.shown.forEach((x) => assert.ok(w.board.includes(x)));
  assert.equal(new Set(E.WORDS).size, E.WORDS.length, 'no duplicate words');
});

test('recall: 20 a word, 10 off for a wrong pick, never below 0', () => {
  const shown = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(E.recallScore(shown, ['a', 'b', 'c', 'd', 'e', 'f']), { hits: 6, wrong: 0, pts: 120 });
  assert.deepEqual(E.recallScore(shown, ['a', 'b', 'x']), { hits: 2, wrong: 1, pts: 30 });
  assert.equal(E.recallScore(shown, ['x', 'y']).pts, 0);
});

// Many seeds × every level: the generators must always make a valid puzzle.
const SEEDS = Array.from({ length: 40 }, (_, i) => E.addDays('2026-01-01', i * 7));

test('choice puzzles: 4 distinct non-negative choices, one right answer', () => {
  for (const g of ['math', 'seq']) {
    for (const lv of LEVELS) {
      for (const s of SEEDS) {
        for (let i = 0; i < 5; i++) {
          const t = E.trial(g, s, i, lv);
          assert.equal(t.choices.length, 4, `${g} L${lv}`);
          assert.equal(new Set(t.choices).size, 4, `${g} L${lv} distinct ${t.choices}`);
          t.choices.forEach((c) => assert.ok(Number.isInteger(c) && c >= 0, `${g} L${lv} ${c}`));
          assert.ok(t.answer >= 0 && t.answer < 4);
          assert.ok(E.check(t, t.answer));
          assert.ok(!E.check(t, (t.answer + 1) % 4));
        }
      }
    }
  }
});

test('math answers are right', () => {
  const evalPrompt = (p) => {
    const m = p.match(/^(\d+)% of (\d+)$/);
    if (m) return (Number(m[1]) * Number(m[2])) / 100;
    const sq = p.match(/^(\d+)²$/);
    if (sq) return Number(sq[1]) ** 2;
    // eslint-disable-next-line no-new-func
    return Function(`return (${p.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')})`)();
  };
  for (const lv of LEVELS) {
    for (const s of SEEDS) {
      const t = E.trial('math', s, 0, lv);
      assert.equal(t.choices[t.answer], evalPrompt(t.prompt), `L${lv} ${t.prompt}`);
    }
  }
});

test('sequences: 4 to 6 numbers shown', () => {
  for (const lv of LEVELS) {
    for (const s of SEEDS) {
      const t = E.trial('seq', s, 1, lv);
      assert.ok(t.items.length >= 4 && t.items.length <= 6, `L${lv}`);
      t.items.forEach((n) => assert.ok(Number.isInteger(n)));
    }
  }
  // Level 1 is a plain +k sequence.
  const t = E.trial('seq', '2026-11-26', 0, 1);
  const k = t.items[1] - t.items[0];
  assert.equal(t.choices[t.answer], t.items[t.items.length - 1] + k);
});

test('arrows: the answer is the middle arrow, flipped when hollow', () => {
  let hollow = 0;
  for (const lv of LEVELS) {
    for (const s of SEEDS) {
      const t = E.trial('arrows', s, 2, lv);
      assert.equal(t.dirs.length, lv >= 6 ? 7 : 5);
      const mid = t.dirs[t.mid];
      assert.equal(t.answer, t.hollow ? (mid === 'left' ? 'right' : 'left') : mid);
      if (lv < 4) assert.equal(t.hollow, false);
      if (t.hollow) hollow++;
    }
  }
  assert.ok(hollow > 0);
});

test('odd one: exactly one cell differs, and it is the answer', () => {
  for (const lv of LEVELS) {
    for (const s of SEEDS) {
      const t = E.trial('odd', s, 0, lv);
      assert.equal(t.cells.length, t.cols * t.cols);
      const odd = t.cells[t.answer];
      assert.equal(t.cells.filter((c) => c === odd).length, 1);
      assert.equal(new Set(t.cells).size, 2);
    }
  }
});

test('grid: cells fit the board and the taps play out', () => {
  for (const lv of LEVELS) {
    const t = E.trial('grid', '2026-11-26', 0, lv);
    assert.equal(t.cells.length, 2 + lv);
    assert.ok(t.cells.every((c) => c >= 0 && c < t.size * t.size));
    assert.equal(new Set(t.cells).size, t.cells.length);
  }
  const t = E.trial('grid', '2026-11-26', 0, 1);
  const off = [...Array(9).keys()].find((i) => !t.cells.includes(i));
  assert.equal(E.gridTap(t, [], off), 'miss');
  assert.equal(E.gridTap(t, [], t.cells[0]), 'hit');
  assert.equal(E.gridTap(t, [t.cells[0]], t.cells[0]), 'repeat');
  assert.equal(E.gridTap(t, t.cells.slice(0, -1), t.cells[t.cells.length - 1]), 'done');
});

test('turn: exactly one option is the shape turned; mirrors from level 3', () => {
  for (const lv of LEVELS) {
    for (const s of SEEDS) {
      const t = E.trial('turn', s, 0, lv);
      assert.equal(t.options.length, 4, `L${lv}`);
      const same = E.turnings(t.target);
      const matches = t.options.map((o) => same.has(E.shapeKey(o)));
      assert.equal(matches.filter(Boolean).length, 1, `L${lv} one right`);
      assert.ok(matches[t.answer]);
      assert.equal(new Set(t.options.map(E.shapeKey)).size, 4, 'options look different');
      t.options.forEach((o) => assert.equal(o.length, t.target.length));
      if (lv >= 3) {
        const mirrors = E.turnings(E.mirror(t.target));
        assert.ok(t.options.some((o) => mirrors.has(E.shapeKey(o))), `L${lv} has a mirror`);
      }
    }
  }
});

test('staircase: up after a run, down after a miss, within 1–10', () => {
  let lv = { level: 2, run: 0 };
  lv = E.step(lv, 'math', true);
  assert.deepEqual(lv, { level: 2, run: 1 });
  lv = E.step(lv, 'math', true);
  assert.equal(lv.level, 3);
  assert.equal(lv.moved, 'up');
  lv = E.step(lv, 'math', false);
  assert.equal(lv.level, 2);
  assert.equal(E.step({ level: 1, run: 0 }, 'math', false).level, 1);
  assert.equal(E.step({ level: 10, run: 1 }, 'math', true).level, 10);
  // Arrows are quick, so they need 4 in a row.
  let a = { level: 2, run: 0 };
  for (let i = 0; i < 3; i++) a = E.step(a, 'arrows', true);
  assert.equal(a.level, 2);
  assert.equal(E.step(a, 'arrows', true).level, 3);
});

test('a round scores weight × level per right answer and tracks the best level', () => {
  let r = E.newRound('grid');
  r = E.score(r, true); // L2: 40
  r = E.score(r, true); // L2: 40, then up to 3
  r = E.score(r, true); // L3: 60
  r = E.score(r, false); // down to 2
  assert.equal(r.pts, 140);
  assert.equal(r.ok, 3);
  assert.equal(r.n, 4);
  assert.equal(r.best, 3);
  assert.equal(r.lv.level, 2);
  assert.equal(E.total([r, { pts: 60 }]), 200);
});

test('streak with shields like Habito', () => {
  const daily = (seed) => ({ mode: 'daily', seed });
  const days = (from, n) => Array.from({ length: n }, (_, i) => daily(E.addDays(from, i)));
  assert.deepEqual(E.streakInfo([], '2026-11-26'), { streak: 0, shields: 0, best: 0, days: 0 });
  // Today not played yet doesn't break it.
  assert.equal(E.streakInfo(days('2026-11-20', 6), '2026-11-26').streak, 6);
  // A miss without a shield resets.
  const h = [...days('2026-11-10', 3), ...days('2026-11-14', 2)];
  assert.equal(E.streakInfo(h, '2026-11-15').streak, 2);
  assert.equal(E.streakInfo(h, '2026-11-15').best, 3);
  // 7 days earns a shield that absorbs one missed day.
  const s = [...days('2026-11-01', 7), ...days('2026-11-09', 2)];
  const info = E.streakInfo(s, '2026-11-10');
  assert.equal(info.streak, 9);
  assert.equal(info.shields, 0);
  // Practice and old duels don't count.
  assert.equal(E.streakInfo([{ mode: 'practice', seed: '2026-11-26' }], '2026-11-26').streak, 0);
});

test('skill levels: average best over the last 5', () => {
  const h = [3, 4, 5, 6, 7, 8].map((b, i) => ({ seed: `x${i}`, games: [{ g: 'grid', best: b, n: 4 }] }));
  const lv = E.skillLevels(h);
  assert.equal(lv.grid, 6);
  assert.equal(lv.math, null);
  assert.equal(E.practiceLevel(h, 'grid'), 5);
  assert.equal(E.practiceLevel(h, 'math'), E.START_LEVEL);
});

test('duel links round-trip and reject junk', () => {
  const code = E.encodeDuel({ seed: '2026-11-26', name: '  Ana  ', total: 742, rounds: [0, 90, 240, 160, 152, 100] });
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const d = E.decodeDuel(code);
  assert.deepEqual(d, { v: E.PUZZLES, seed: '2026-11-26', n: 'Ana', t: 742, r: [0, 90, 240, 160, 152, 100] });
  const reply = E.decodeDuel(E.encodeDuel({ seed: '2026-11-26', name: 'Sam é', total: 700, rounds: [], vs: { n: 'Ana', t: 742 } }));
  assert.equal(reply.n, 'Sam é');
  assert.deepEqual(reply.vs, { n: 'Ana', t: 742 });
  assert.equal(E.decodeDuel('not-a-duel'), null);
  assert.equal(E.decodeDuel(Buffer.from('{"s":"../x","t":1}').toString('base64')), null);
  assert.equal(E.decodeDuel(E.encodeDuel({ seed: '2026-11-26', name: '', total: 1, rounds: [] })).n, 'A friend');
  assert.equal(E.outcome(10, 5), 'won');
  assert.equal(E.outcome(5, 10), 'lost');
  assert.equal(E.outcome(5, 5), 'tie');
  assert.equal(E.outcome(null, 5), 'open');
});

test('share text', () => {
  const result = { seed: '2026-11-26', total: 400, games: [{ g: 'math', pts: 90, best: 4, ok: 7 }, { g: 'recall', pts: 100, best: 0, ok: 5 }] };
  const text = E.shareText(result, { dateLabel: 'Thu, Nov 26', streak: 9, link: 'https://x/#duel=abc', rival: { n: 'Ana', t: 350 } });
  assert.equal(text, [
    'Brain set · Thu, Nov 26',
    '400 points · 9-day streak',
    'Beat Ana (350)',
    '',
    '■■□□□ Quick math · level 4 · 90',
    'Recall 5 of 6 · 100',
    '',
    'Your turn: https://x/#duel=abc',
  ].join('\n'));
});

test('normalize keeps good data and drops the rest', () => {
  const good = { mode: 'daily', seed: '2026-11-26', date: '2026-11-26', games: [{ g: 'math', pts: 90, ok: 7, n: 9, best: 4 }], total: 999 };
  const { state, dropped } = E.normalize({
    name: 'Cat', settings: { sound: false },
    history: [good, { mode: 'daily', seed: 'bad seed!' }],
    duels: [{ seed: '2026-11-26', n: 'Ana', t: 700, at: '2026-11-26' }, { seed: 1 }],
  });
  assert.equal(dropped, true);
  assert.equal(state.name, 'Cat');
  assert.equal(state.settings.sound, false);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].total, 90, 'total is recomputed');
  assert.equal(state.duels.length, 1);
  assert.equal(E.normalize(null).dropped, false);
  assert.deepEqual(E.normalize(undefined).state, E.freshState());
});

test('addDuel keeps one per seed and name; mine finds your result', () => {
  let s = E.freshState();
  s = E.addDuel(s, { seed: '2026-11-26', n: 'Ana', t: 500 }, '2026-11-26');
  s = E.addDuel(s, { seed: '2026-11-26', n: 'Ana', t: 600 }, '2026-11-26');
  s = E.addDuel(s, { seed: '2026-11-26', n: 'Sam', t: 400 }, '2026-11-26');
  assert.equal(s.duels.length, 2);
  assert.equal(s.duels.find((d) => d.n === 'Ana').t, 600);
  assert.equal(E.mine(s, '2026-11-26'), null);
  s.history.push({ mode: 'practice', seed: '2026-11-26', games: [] });
  assert.equal(E.mine(s, '2026-11-26'), null);
  s.history.push({ mode: 'daily', seed: '2026-11-26', games: [], total: 3 });
  assert.equal(E.mine(s, '2026-11-26').total, 3);
});
