/*
 * Brain set engine.
 *
 * Pure logic, no DOM. A set is: study 6 words → quick-math warm-up → three
 * timed rounds picked from five skills → recall the words. Everything comes
 * from a seed (the date for the daily set), so everyone who plays the same
 * seed gets the same puzzles and scores are comparable without a server.
 *
 * Each round is adaptive: it starts at the same level for everyone and climbs
 * after a run of right answers, drops after a miss. A puzzle is generated from
 * (seed, game, trial number, level), so two players who answer the same way
 * see exactly the same puzzles.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BrainEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- version ----------
  //
  // Bump on every release, together with package.json, the CACHE name in sw.js
  // and a line in CHANGELOG.md (a test checks they agree).
  //
  // PUZZLES is separate: bump it only when a generator changes, because then the
  // same seed makes different puzzles and old duel links no longer match.
  const VERSION = '1.0.0';
  const RELEASED = '2026-11-26';
  const PUZZLES = 1;

  // ---------- dates (local calendar days as YYYY-MM-DD) ----------

  const pad = (n) => String(n).padStart(2, '0');

  function toKey(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fromKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  }

  function addDays(key, n) {
    const d = fromKey(key);
    d.setDate(d.getDate() + n);
    return toKey(d);
  }

  function diffDays(a, b) {
    const da = fromKey(a);
    const db = fromKey(b);
    return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) - Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
  }

  const isDateKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toKey(fromKey(s)) === s;

  // ---------- seeded randomness ----------

  /** FNV-1a: a stable 32-bit hash of a string. */
  function hash(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /** mulberry32: small, fast, good enough for puzzles. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rngFor = (...parts) => rng(hash(parts.join('|')));
  const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
  function shuffle(r, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const range = (n) => Array.from({ length: n }, (_, i) => i);

  // ---------- games ----------

  const GAMES = {
    study: { name: 'Study', skill: 'Memory', secs: 15, cue: 'Remember these 6 words. You’ll pick them out at the end.' },
    math: { name: 'Quick math', skill: 'Arithmetic', secs: 45, weight: 10, upAfter: 2, cue: 'Tap the answer.' },
    grid: { name: 'Grid', skill: 'Working memory', secs: 60, weight: 20, upAfter: 2, cue: 'Watch which squares light up, then tap them.' },
    arrows: { name: 'Arrows', skill: 'Focus', secs: 60, weight: 4, upAfter: 4, cue: 'Which way does the middle arrow point? Ignore the others.' },
    seq: { name: 'Sequence', skill: 'Logic', secs: 60, weight: 15, upAfter: 2, cue: 'What comes next?' },
    odd: { name: 'Odd one', skill: 'Visual speed', secs: 60, weight: 6, upAfter: 3, cue: 'Tap the one that’s different.' },
    turn: { name: 'Turn', skill: 'Spatial', secs: 60, weight: 15, upAfter: 2, cue: 'Which one is the same shape, only turned?' },
    recall: { name: 'Recall', skill: 'Memory', secs: 30, cue: 'Tap the 6 words you studied at the start.' },
  };

  /** The five skills that rotate through the three middle rounds. */
  const CORE = ['grid', 'arrows', 'seq', 'odd', 'turn'];
  /** Games with levels (everything but study and recall). */
  const SKILLS = ['math', ...CORE];
  const START_LEVEL = 2;
  const MAX_LEVEL = 10;
  const WORDS_SHOWN = 6;

  // ---------- plan ----------

  /**
   * The set for a seed. Daily seeds are dates: consecutive days step through the
   * five skills three at a time, so every skill comes up 3 days in 5.
   */
  function plan(seed) {
    const idx = isDateKey(seed) ? diffDays('2026-01-01', seed) : hash(String(seed));
    const start = (((idx * 3) % 5) + 5) % 5;
    const core = [0, 1, 2].map((i) => CORE[(start + i) % 5]);
    return { seed, rounds: ['study', 'math', ...core, 'recall'], words: studyWords(seed) };
  }

  /** Seconds for a whole set, not counting intro cards. */
  function planSecs(p) {
    return p.rounds.reduce((s, g) => s + GAMES[g].secs, 0);
  }

  // ---------- words (study + recall) ----------

  const WORDS = [
    'apple', 'anchor', 'arrow', 'badge', 'basket', 'bell', 'bench', 'blanket', 'boat', 'bottle',
    'bread', 'bridge', 'brush', 'bucket', 'button', 'cabin', 'camera', 'candle', 'carpet', 'castle',
    'chair', 'cherry', 'clock', 'cloud', 'coin', 'comb', 'crown', 'cup', 'desk', 'drum',
    'eagle', 'engine', 'feather', 'fence', 'flag', 'flute', 'forest', 'fork', 'garden', 'glove',
    'hammer', 'helmet', 'honey', 'island', 'jacket', 'jar', 'kettle', 'key', 'kite', 'ladder',
    'lamp', 'lemon', 'letter', 'lion', 'map', 'mirror', 'moon', 'needle', 'nest', 'ocean',
    'onion', 'orange', 'owl', 'paddle', 'pencil', 'piano', 'pillow', 'planet', 'pocket', 'pond',
    'rabbit', 'river', 'rocket', 'rope', 'saddle', 'salt', 'scarf', 'shell', 'shovel', 'silver',
    'sock', 'spoon', 'stamp', 'stone', 'sugar', 'table', 'tent', 'tiger', 'towel', 'tower',
    'train', 'tulip', 'umbrella', 'valley', 'violin', 'wagon', 'wallet', 'whale', 'window', 'wolf',
  ];

  /** 6 words to study and a board of 12 (those 6 plus 6 others) to recall from. */
  function studyWords(seed) {
    const r = rngFor(seed, 'words', PUZZLES);
    const twelve = shuffle(r, WORDS).slice(0, WORDS_SHOWN * 2);
    return { shown: twelve.slice(0, WORDS_SHOWN), board: shuffle(r, twelve) };
  }

  function recallScore(shown, picked) {
    const hits = picked.filter((w) => shown.includes(w)).length;
    const wrong = picked.length - hits;
    return { hits, wrong, pts: Math.max(0, hits * 20 - wrong * 10) };
  }

  // ---------- multiple-choice numbers ----------

  function numberChoices(r, ans, extra = []) {
    const swapped = ans >= 10 ? Number(String(ans).slice(0, -2) + String(ans).slice(-1) + String(ans).slice(-2, -1)) : null;
    const cands = shuffle(r, [ans + 1, ans - 1, ans + 2, ans - 2, ans + 10, ans - 10, swapped, ...extra]);
    const set = [ans];
    for (const c of cands) {
      if (set.length === 4) break;
      if (Number.isInteger(c) && c >= 0 && !set.includes(c)) set.push(c);
    }
    for (let k = 3; set.length < 4; k++) if (!set.includes(ans + k)) set.push(ans + k);
    const choices = shuffle(r, set);
    return { choices, answer: choices.indexOf(ans) };
  }

  // ---------- quick math ----------

  const add = (alo, ahi, blo, bhi) => (r) => { const a = int(r, alo, ahi), b = int(r, blo, bhi); return [`${a} + ${b}`, a + b]; };
  const sub = (alo, ahi, blo, bhi) => (r) => { const a = int(r, alo, ahi), b = int(r, blo, Math.min(bhi, a - 1)); return [`${a} − ${b}`, a - b]; };
  const mul = (alo, ahi, blo, bhi) => (r) => { const a = int(r, alo, ahi), b = int(r, blo, bhi); return [`${a} × ${b}`, a * b]; };
  const div = (qlo, qhi, dlo, dhi) => (r) => { const q = int(r, qlo, qhi), d = int(r, dlo, dhi); return [`${q * d} ÷ ${d}`, q]; };

  const MATH = [
    /* 1 */ [add(1, 9, 1, 9)],
    /* 2 */ [add(5, 15, 2, 9), sub(8, 18, 2, 7)],
    /* 3 */ [add(12, 59, 3, 9), sub(20, 59, 3, 9), mul(2, 5, 2, 9)],
    /* 4 */ [add(21, 89, 11, 49), sub(41, 99, 11, 39), mul(3, 9, 3, 9)],
    /* 5 */ [mul(6, 12, 3, 12), div(3, 12, 2, 9), sub(101, 199, 12, 89)],
    /* 6 */ [mul(12, 49, 3, 9), div(4, 15, 3, 12), add(101, 499, 101, 499)],
    /* 7 */ [
      (r) => { const a = int(r, 2, 30), b = int(r, 2, 9), c = int(r, 2, 9); return [`${a} + ${b} × ${c}`, a + b * c]; },
      (r) => { const a = int(r, 3, 9), b = int(r, 3, 9), c = int(r, 2, a * b - 1); return [`${a} × ${b} − ${c}`, a * b - c]; },
    ],
    /* 8 */ [
      mul(11, 19, 11, 19),
      (r) => {
        const p = pick(r, [10, 20, 25, 50, 75]);
        const n = p === 25 || p === 75 ? int(r, 2, 25) * 4 : int(r, 2, 30) * 10;
        return [`${p}% of ${n}`, (n * p) / 100];
      },
    ],
    /* 9 */ [
      mul(13, 39, 13, 29),
      div(12, 40, 6, 19),
      (r) => { const a = int(r, 3, 9), b = int(r, 3, 9), c = int(r, 3, 9), d = int(r, 3, 9); return [`${a} × ${b} + ${c} × ${d}`, a * b + c * d]; },
    ],
    /* 10 */ [
      (r) => { const a = int(r, 11, 25); return [`${a}²`, a * a]; },
      mul(25, 99, 11, 29),
      (r) => { const a = int(r, 11, 49), b = int(r, 11, 49), c = int(r, 3, 9); return [`(${a} + ${b}) × ${c}`, (a + b) * c]; },
    ],
  ];

  function mathTrial(r, level) {
    const [prompt, ans] = pick(r, MATH[level - 1])(r);
    return { game: 'math', prompt, ...numberChoices(r, ans) };
  }

  // ---------- sequence ----------

  const seqOf = (n, f) => range(n).map(f);
  function alternate(n, start, steps) {
    const out = [start];
    for (let i = 1; i < n; i++) out.push(steps[(i - 1) % steps.length](out[i - 1]));
    return out;
  }

  /** [lowest level, generator] in order of difficulty. */
  const SEQ = [
    [1, (r) => { const s = int(r, 1, 20), k = int(r, 2, 6); return seqOf(5, (i) => s + k * i); }],
    [2, (r) => { const s = int(r, 40, 90), k = int(r, 3, 9); return seqOf(5, (i) => s - k * i); }],
    [3, (r) => { const s = int(r, 1, 5), k = pick(r, [2, 3]); return seqOf(5, (i) => s * k ** i); }],
    [4, (r) => {
      const a = int(r, 1, 9);
      let b = int(r, 1, 9);
      if (b === a) b = a + 2;
      return alternate(6, int(r, 1, 20), [(x) => x + a, (x) => x + b]);
    }],
    [5, (r) => { const d = int(r, 1, 4); let x = int(r, 1, 10); return seqOf(5, (i) => (x += i === 0 ? 0 : d + i - 1)); }],
    [6, (r) => { const o = int(r, 1, 6), c = int(r, 0, 5); return seqOf(5, (i) => (i + o) ** 2 + c); }],
    [7, (r) => { const out = [int(r, 1, 5)]; out.push(int(r, out[0], 8)); while (out.length < 6) out.push(out[out.length - 1] + out[out.length - 2]); return out; }],
    [8, (r) => { const k = pick(r, [2, 3]), c = int(r, 1, 5); return alternate(6, int(r, 1, 6), [(x) => x * k, (x) => x + c]); }],
    [9, (r) => {
      const a = int(r, 1, 9), k = int(r, 2, 5), b = int(r, 20, 40), m = int(r, 1, 3);
      return seqOf(7, (i) => (i % 2 === 0 ? a + k * (i / 2) : b - m * ((i - 1) / 2)));
    }],
    [10, (r) => { const d = int(r, 1, 3); let x = int(r, 1, 9); return seqOf(5, (i) => (x += i === 0 ? 0 : d * 2 ** (i - 1))); }],
  ];

  function seqTrial(r, level) {
    const ok = SEQ.filter(([min]) => min <= level);
    const top = ok.slice(-3);
    const gen = (r() < 0.7 ? pick(r, top) : pick(r, ok))[1];
    const all = gen(r);
    const ans = all[all.length - 1];
    const shown = all.slice(0, -1);
    const step = shown[shown.length - 1] - shown[shown.length - 2];
    return { game: 'seq', items: shown, ...numberChoices(r, ans, [ans + step, ans - step, shown[shown.length - 1] + step * 2]) };
  }

  // ---------- arrows (flanker, with a rule switch) ----------

  const flip = (d) => (d === 'left' ? 'right' : 'left');

  /**
   * Level 1–3: five arrows, answer the middle one. Level 4+: hollow arrows mean
   * "tap the opposite way". Level 6+: seven arrows. Level 8+: the flankers point
   * every which way.
   */
  function arrowsTrial(r, level) {
    const n = level >= 6 ? 7 : 5;
    const mid = (n - 1) / 2;
    const dir = r() < 0.5 ? 'left' : 'right';
    const congruent = r() < (level <= 2 ? 0.6 : 0.4);
    const dirs = range(n).map((i) => {
      if (i === mid) return dir;
      if (level >= 8) return r() < 0.5 ? 'left' : 'right';
      return congruent ? dir : flip(dir);
    });
    const hollow = level >= 4 && r() < 0.5;
    return { game: 'arrows', dirs, mid, hollow, answer: hollow ? flip(dir) : dir };
  }

  // ---------- odd one out ----------

  /** Look-alike pairs, easiest first. */
  const PAIRS = [
    ['O', 'X'], ['A', 'V'], ['T', 'L'], ['H', 'K'], ['O', 'Q'], ['E', 'F'], ['M', 'N'], ['C', 'G'],
    ['b', 'd'], ['p', 'q'], ['6', '9'], ['u', 'v'], ['n', 'h'], ['8', 'B'], ['5', 'S'], ['Z', '2'],
  ];

  function oddTrial(r, level) {
    const pool = PAIRS.slice(Math.max(0, (level - 1) * 1.4 | 0), Math.min(PAIRS.length, ((level - 1) * 1.4 | 0) + 3));
    const pair = shuffle(r, pick(r, pool));
    const cols = level <= 2 ? 3 : level <= 4 ? 4 : level <= 7 ? 5 : 6;
    const total = cols * cols;
    const answer = int(r, 0, total - 1);
    return { game: 'odd', cols, cells: range(total).map((i) => (i === answer ? pair[1] : pair[0])), answer };
  }

  // ---------- grid memory ----------

  function gridTrial(r, level) {
    const size = level <= 3 ? 3 : level <= 7 ? 4 : 5;
    const count = 2 + level;
    const cells = shuffle(r, range(size * size)).slice(0, count).sort((a, b) => a - b);
    return { game: 'grid', size, cells, showMs: 700 + 220 * count };
  }

  /** A tap on the grid: 'hit', 'repeat' (already found), 'miss' (trial over) or 'done'. */
  function gridTap(trial, found, idx) {
    if (found.includes(idx)) return 'repeat';
    if (!trial.cells.includes(idx)) return 'miss';
    return found.length + 1 === trial.cells.length ? 'done' : 'hit';
  }

  // ---------- turn (mental rotation) ----------

  function normShape(cells) {
    const mx = Math.min(...cells.map((c) => c[0]));
    const my = Math.min(...cells.map((c) => c[1]));
    return cells.map(([x, y]) => [x - mx, y - my]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }
  const shapeKey = (cells) => JSON.stringify(normShape(cells));
  const rotate = (cells, k) => {
    let out = cells;
    for (let i = 0; i < ((k % 4) + 4) % 4; i++) out = out.map(([x, y]) => [y, -x]);
    return normShape(out);
  };
  const mirror = (cells) => normShape(cells.map(([x, y]) => [-x, y]));
  const turnings = (cells) => new Set([0, 1, 2, 3].map((k) => shapeKey(rotate(cells, k))));

  function polyomino(r, n) {
    const cells = [[0, 0]];
    const has = (x, y) => cells.some((c) => c[0] === x && c[1] === y);
    while (cells.length < n) {
      const [x, y] = pick(r, cells);
      const [dx, dy] = pick(r, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
      if (!has(x + dx, y + dy)) cells.push([x + dx, y + dy]);
    }
    return normShape(cells);
  }

  /** A shape that differs from its mirror image, so "mirrored" is a real distractor. */
  function chiral(r, n) {
    for (let i = 0; i < 60; i++) {
      const s = polyomino(r, n);
      if (!turnings(s).has(shapeKey(mirror(s)))) return s;
    }
    // Every size from 4 up has chiral shapes; this is the L-shape, as a fallback.
    return normShape([[0, 0], [0, 1], [0, 2], [1, 2], ...range(n - 4).map((i) => [0, 3 + i])]);
  }

  /**
   * Level 1–2: the wrong options are different shapes. Level 3+: they are the
   * mirror image, turned, which is the real test of mental rotation.
   */
  function turnTrial(r, level) {
    const n = level <= 3 ? 4 : level <= 6 ? 5 : level <= 8 ? 6 : 7;
    const shape = chiral(r, n);
    const same = turnings(shape);
    const right = rotate(shape, int(r, 1, 3));
    const wrong = [];
    const seen = new Set([shapeKey(right)]);
    const push = (s) => { const k = shapeKey(s); if (!seen.has(k)) { seen.add(k); wrong.push(s); } };
    if (level >= 3) for (const k of shuffle(r, [0, 1, 2, 3])) if (wrong.length < 3) push(rotate(mirror(shape), k));
    for (let i = 0; wrong.length < 3 && i < 200; i++) {
      const other = polyomino(r, n);
      if (!same.has(shapeKey(other)) && !turnings(other).has(shapeKey(mirror(shape)))) push(rotate(other, int(r, 0, 3)));
    }
    const options = shuffle(r, [right, ...wrong]);
    return { game: 'turn', target: shape, options, answer: options.indexOf(right), mirrored: level >= 3 };
  }

  // ---------- trials ----------

  const MAKERS = { math: mathTrial, seq: seqTrial, arrows: arrowsTrial, odd: oddTrial, grid: gridTrial, turn: turnTrial };

  /** The puzzle for one trial. Same inputs, same puzzle, on every phone. */
  function trial(game, seed, index, level) {
    const lv = Math.max(1, Math.min(MAX_LEVEL, level | 0));
    return { ...MAKERS[game](rngFor(PUZZLES, seed, game, index, lv), lv), level: lv };
  }

  /** Right or wrong for a single-answer trial (everything but grid). */
  function check(t, response) {
    return response === t.answer;
  }

  // ---------- levels and points ----------

  /** Staircase: up a level after a run of right answers, down one after a miss. */
  function step(lv, game, correct) {
    if (correct) {
      const run = lv.run + 1;
      if (run >= GAMES[game].upAfter && lv.level < MAX_LEVEL) return { level: lv.level + 1, run: 0, moved: 'up' };
      return { level: lv.level, run };
    }
    return { level: Math.max(1, lv.level - 1), run: 0, moved: lv.level > 1 ? 'down' : undefined };
  }

  const points = (game, level) => GAMES[game].weight * level;

  function newRound(game, level = START_LEVEL) {
    return { g: game, pts: 0, ok: 0, n: 0, best: level, lv: { level, run: 0 } };
  }

  /** Record one answer in a round; returns the updated round (a new object). */
  function score(round, correct) {
    const lvl = round.lv.level;
    const lv = step(round.lv, round.g, correct);
    return {
      ...round,
      pts: round.pts + (correct ? points(round.g, lvl) : 0),
      ok: round.ok + (correct ? 1 : 0),
      n: round.n + 1,
      best: Math.max(round.best, lv.level),
      lv,
    };
  }

  const total = (games) => games.reduce((s, g) => s + (g.pts || 0), 0);

  // ---------- streak, shields, skills ----------

  /**
   * Days with a daily set played. Like Habito: every 7 days played earns a
   * shield (up to 3), and a shield absorbs a missed day. Today not played yet
   * never breaks anything.
   */
  function streakInfo(history, todayKey) {
    const set = new Set(history.filter((h) => h.mode === 'daily').map((h) => h.seed));
    const out = { streak: 0, shields: 0, best: 0, days: set.size };
    if (!set.size) return out;
    let d = [...set].sort()[0];
    let run = 0;
    for (let guard = 0; d <= todayKey && guard < 20000; guard++, d = addDays(d, 1)) {
      if (set.has(d)) {
        out.streak++;
        run++;
        if (run % 7 === 0 && out.shields < 3) out.shields++;
      } else if (d !== todayKey) {
        if (out.shields > 0) out.shields--;
        else { out.streak = 0; run = 0; }
      }
      out.best = Math.max(out.best, out.streak);
    }
    return out;
  }

  /** Per skill: the average best level over its last 5 rounds, or null if never played. */
  function skillLevels(history) {
    const out = {};
    for (const g of SKILLS) {
      const bests = [];
      for (let i = history.length - 1; i >= 0 && bests.length < 5; i--) {
        const r = (history[i].games || []).find((x) => x.g === g);
        if (r && r.n > 0) bests.push(r.best);
      }
      out[g] = bests.length ? Math.round((bests.reduce((a, b) => a + b, 0) / bests.length) * 10) / 10 : null;
    }
    return out;
  }

  /** Practice starts a little below your usual level, so it warms up. */
  function practiceLevel(history, game) {
    const lv = skillLevels(history)[game];
    return lv == null ? START_LEVEL : Math.max(1, Math.round(lv) - 1);
  }

  // ---------- duels ----------

  function b64e(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64d(str) {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  const cleanName = (n) => (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim().slice(0, 24) : '') || 'A friend';
  const okSeed = (s) => typeof s === 'string' && s.length <= 32 && /^[0-9A-Za-z-]+$/.test(s);
  const okPts = (n) => Number.isInteger(n) && n >= 0 && n <= 100000;

  /** A challenge link payload: your seed, name and scores, and theirs if you're replying. */
  function encodeDuel({ seed, name, total: t, rounds, vs }) {
    const p = { v: PUZZLES, s: seed, n: cleanName(name), t, r: rounds };
    if (vs) p.vs = { n: cleanName(vs.n), t: vs.t };
    return b64e(JSON.stringify(p));
  }

  /** Parse a challenge; null if it isn't one. */
  function decodeDuel(code) {
    try {
      const p = JSON.parse(b64d(String(code)));
      if (!p || !okSeed(p.s) || !okPts(p.t)) return null;
      const out = {
        v: Number.isInteger(p.v) ? p.v : 1,
        seed: p.s,
        n: cleanName(p.n),
        t: p.t,
        r: Array.isArray(p.r) ? p.r.filter(okPts).slice(0, 8) : [],
      };
      if (p.vs && okPts(p.vs.t)) out.vs = { n: cleanName(p.vs.n), t: p.vs.t };
      return out;
    } catch (e) {
      return null;
    }
  }

  function outcome(mine, theirs) {
    if (mine == null) return 'open';
    return mine > theirs ? 'won' : mine < theirs ? 'lost' : 'tie';
  }

  // ---------- share ----------

  const bar = (level) => '■'.repeat(Math.round(level / 2)) + '□'.repeat(5 - Math.round(level / 2));

  /** The text for a group chat. */
  function shareText(result, { dateLabel, streak, link, rival } = {}) {
    const lines = [`Brain set · ${dateLabel || result.seed}`];
    lines.push(`${result.total} points${streak > 1 ? ` · ${streak}-day streak` : ''}`);
    if (rival) {
      const o = outcome(result.total, rival.t);
      lines.push(o === 'won' ? `Beat ${rival.n} (${rival.t})` : o === 'lost' ? `${rival.n} won (${rival.t})` : `Tied with ${rival.n}`);
    }
    lines.push('');
    for (const g of result.games) {
      if (g.g === 'recall') lines.push(`Recall ${g.ok} of ${WORDS_SHOWN} · ${g.pts}`);
      else lines.push(`${bar(g.best)} ${GAMES[g.g].name} · level ${g.best} · ${g.pts}`);
    }
    if (link) lines.push('', `Your turn: ${link}`);
    return lines.join('\n');
  }

  // ---------- state ----------

  function freshState() {
    return { v: 1, name: '', settings: { sound: true }, history: [], duels: [], active: null };
  }

  const okGame = (g) => g && typeof g === 'object' && GAMES[g.g] && okPts(g.pts) && Number.isInteger(g.ok) && Number.isInteger(g.n);
  const okResult = (h) => h && typeof h === 'object' && okSeed(h.seed) && ['daily', 'duel', 'practice'].includes(h.mode) && isDateKey(h.date) && Array.isArray(h.games) && h.games.every(okGame);

  /** Check saved or imported data. Anything unreadable is dropped and reported. */
  function normalize(raw) {
    const s = freshState();
    let dropped = false;
    if (!raw || typeof raw !== 'object') return { state: s, dropped: raw != null };
    if (typeof raw.name === 'string') s.name = raw.name.slice(0, 24);
    if (raw.settings && typeof raw.settings.sound === 'boolean') s.settings.sound = raw.settings.sound;
    if (Array.isArray(raw.history)) {
      for (const h of raw.history) {
        if (okResult(h)) s.history.push({ ...h, total: total(h.games) });
        else dropped = true;
      }
    }
    if (Array.isArray(raw.duels)) {
      for (const d of raw.duels) {
        if (d && okSeed(d.seed) && okPts(d.t) && isDateKey(d.at)) s.duels.push({ seed: d.seed, n: cleanName(d.n), t: d.t, r: Array.isArray(d.r) ? d.r.filter(okPts) : [], at: d.at, ...(d.vs && okPts(d.vs.t) ? { vs: { n: cleanName(d.vs.n), t: d.vs.t } } : {}) });
        else dropped = true;
      }
    }
    const a = raw.active;
    if (a && okSeed(a.seed) && ['daily', 'duel', 'practice'].includes(a.mode) && isDateKey(a.date) && Array.isArray(a.games) && a.games.every(okGame) && Number.isInteger(a.roundIdx)) {
      s.active = { mode: a.mode, seed: a.seed, date: a.date, roundIdx: a.roundIdx, games: a.games, ...(GAMES[a.game] ? { game: a.game, level: a.level | 0 } : {}) };
    }
    return { state: s, dropped };
  }

  /** Remember a challenge that came in. One per seed and name, latest wins. */
  function addDuel(state, d, todayKey) {
    const duels = state.duels.filter((x) => !(x.seed === d.seed && x.n === d.n));
    duels.push({ seed: d.seed, n: d.n, t: d.t, r: d.r || [], at: todayKey, ...(d.vs ? { vs: d.vs } : {}) });
    return { ...state, duels };
  }

  /** Your result for a seed (not practice), if you've played it. */
  function mine(state, seed) {
    return state.history.find((h) => h.seed === seed && h.mode !== 'practice') || null;
  }

  return {
    VERSION, RELEASED, PUZZLES,
    toKey, fromKey, addDays, diffDays, isDateKey,
    hash, rng, rngFor, shuffle,
    GAMES, CORE, SKILLS, START_LEVEL, MAX_LEVEL, WORDS, WORDS_SHOWN,
    plan, planSecs, studyWords, recallScore,
    trial, check, gridTap, step, points, newRound, score, total,
    shapeKey, rotate, mirror, turnings,
    streakInfo, skillLevels, practiceLevel,
    encodeDuel, decodeDuel, outcome, shareText,
    freshState, normalize, addDuel, mine,
  };
});
