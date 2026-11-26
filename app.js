(function () {
  'use strict';

  const E = window.BrainEngine;
  const G = E.GAMES;
  const STORE = 'brainset:v1';
  const ICON = {
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    arrow: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M6 16h17V8l12 12-12 12v-8H6z"/></svg>',
    tap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h13M12 6l6 6-6 6"/></svg>',
  };
  const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const RING_C = 2 * Math.PI * 46;
  const INTRO_MS = 4000;

  const app = document.getElementById('app');
  const dock = document.getElementById('dock');
  const sheetEl = document.getElementById('sheet');
  const runEl = document.getElementById('run');
  const toastEl = document.getElementById('toast');

  let state = load();
  let view = 'today';
  let sheet = null;
  let opener = null;
  let lastToday = today();
  let calMonth = today().slice(0, 7);
  let updateReady = false;
  let swReg = null;

  // ---------- storage ----------

  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE);
      if (raw) {
        const { state: s, dropped } = E.normalize(JSON.parse(raw));
        if (dropped) localStorage.setItem(`${STORE}:unreadable:${Date.now()}`, raw);
        return s;
      }
    } catch (e) {
      // Unreadable data: keep a copy instead of overwriting it on the next save.
      try { if (raw) localStorage.setItem(`${STORE}:unreadable:${Date.now()}`, raw); } catch (e2) { /* storage unavailable */ }
    }
    return E.freshState();
  }

  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
  }

  // ---------- helpers ----------

  function today() { return E.toKey(new Date()); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }

  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }
  function clock(secs) { const s = Math.max(0, Math.ceil(secs)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

  function longDate(key) {
    return E.fromKey(key).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function shortDate(key) {
    return E.isDateKey(key) ? E.fromKey(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : key;
  }

  /** "Thursday's set" for a past date, "Today's set" for today. */
  function setName(seed) {
    if (seed === today()) return 'Today’s set';
    if (E.isDateKey(seed)) return `${shortDate(seed)} set`;
    return 'Practice';
  }

  function streak() { return E.streakInfo(state.history, today()); }
  function result(id) { return state.history.find((h) => h.id === id) || null; }
  function rivals(seed) { return state.duels.filter((d) => d.seed === seed); }
  function openDuels() { return state.duels.filter((d) => !E.mine(state, d.seed)); }

  // ---------- toasts ----------

  const queue = [];
  let toasting = false;

  function toast(...msgs) {
    queue.length = 0;
    queue.push(...msgs);
    if (!toasting) nextToast();
  }

  function nextToast() {
    const msg = queue.shift();
    if (!msg) { toasting = false; return; }
    toasting = true;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    setTimeout(() => {
      toastEl.classList.remove('show');
      setTimeout(nextToast, 260);
    }, 1800);
  }

  // ---------- sharing and files ----------

  const touch = () => window.matchMedia && matchMedia('(pointer: coarse)').matches;

  /** Group-chat text: the share sheet on a phone, the clipboard elsewhere. */
  function shareOut(text) {
    if (touch() && navigator.share) {
      navigator.share({ text }).catch((e) => { if (e && e.name !== 'AbortError') copyOut(text); });
      return;
    }
    copyOut(text);
  }

  function copyOut(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('Copied · paste it in a chat'), () => openSheet({ type: 'copy', text }));
    } else {
      openSheet({ type: 'copy', text });
    }
  }

  function shareFile(text, name, type, title) {
    // Downloads are unreliable in an iPhone home-screen app; the share sheet
    // lets you save to Files instead.
    if (touch() && navigator.canShare && typeof File === 'function') {
      const file = new File([text], name, { type });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title }).catch((e) => {
          if (e && e.name !== 'AbortError') download(text, name, type);
        });
        return;
      }
    }
    download(text, name, type);
  }

  function download(text, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function exportBackup() {
    shareFile(JSON.stringify({ app: 'brain-set', version: E.VERSION, exported: new Date().toISOString(), state: { ...state, active: null } }, null, 2),
      `brain-set-${today()}.json`, 'application/json', 'Brain set backup');
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const { state: s, dropped } = E.normalize(data && data.state ? data.state : data);
        if (!s.history.length && !s.duels.length) { toast('No sets in that file'); return; }
        state = { ...s, active: null };
        save();
        closeSheet();
        toast(`Restored ${plural(s.history.length, 'set')}`, ...(dropped ? ['Some entries couldn’t be read'] : []));
      } catch (e) {
        toast('That file isn’t a Brain set backup');
      }
    };
    reader.readAsText(file);
  }

  // ---------- challenge links ----------

  function baseLink() { return location.href.split('#')[0].split('?')[0]; }

  function challengeLink(r, rival) {
    const code = E.encodeDuel({ seed: r.seed, name: state.name, total: r.total, rounds: r.games.map((g) => g.pts), vs: rival ? { n: rival.n, t: rival.t } : null });
    return `${baseLink()}#duel=${code}`;
  }

  function challenge(r) {
    if (!state.name) { openSheet({ type: 'name', then: r.id }); return; }
    const rival = rivals(r.seed).slice(-1)[0] || null;
    const s = streak();
    const text = E.shareText(r, {
      dateLabel: shortDate(r.seed),
      streak: r.mode === 'daily' && r.seed === today() ? s.streak : 0,
      link: challengeLink(r, rival),
      rival,
    });
    shareOut(text);
  }

  /** Open a #duel= link: remember it, then show the result or offer to play. */
  function readHash() {
    const m = location.hash.match(/duel=([A-Za-z0-9_-]+)/);
    if (!m) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    const d = E.decodeDuel(m[1]);
    if (!d) { toast('That challenge link didn’t work'); return; }
    state = E.addDuel(state, d, today());
    save();
    view = 'today';
    if (sheet) closeSheet();
    render();
    const my = E.mine(state, d.seed);
    if (my) openSheet({ type: 'result', id: my.id });
    else toast(`${d.n} challenged you · ${d.t} points`, ...(d.v !== E.PUZZLES ? ['They have another version; puzzles may differ'] : []));
  }

  function playSeed(seed) {
    const my = E.mine(state, seed);
    if (my) { openSheet({ type: 'result', id: my.id }); return; }
    startSet(seed, seed === today() ? 'daily' : 'duel');
  }

  // ---------- sounds ----------
  //
  // Short tones only, through Web Audio. 'ambient' mixes with your music and
  // follows the silent switch, which suits a puzzle game.

  const Cues = {
    ctx: null,
    out: null,
    live: new Set(),
    on: true,
    unlock() {
      this.on = state.settings.sound;
      if (!this.on) return;
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* not supported */ }
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && !this.ctx) {
          this.ctx = new AC({ latencyHint: 'interactive' });
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -18;
          comp.ratio.value = 4;
          this.out = this.ctx.createGain();
          this.out.connect(comp).connect(this.ctx.destination);
        }
        this.wake();
        // iOS starts the context only once something plays inside the tap.
        this.beep(440, 20, 0, 0.0002);
      } catch (e) { /* no audio */ }
    },
    wake() {
      if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    },
    beep(freq, ms, delay = 0, vol = 0.5) {
      if (!this.on || !this.ctx) return;
      try {
        const t = this.ctx.currentTime + Math.max(0, delay);
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
        g.gain.setValueAtTime(vol, t + Math.max(0.012, ms / 1000 - 0.06));
        g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
        o.connect(g).connect(this.out || this.ctx.destination);
        o.onended = () => { this.live.delete(o); g.disconnect(); };
        this.live.add(o);
        o.start(t);
        o.stop(t + ms / 1000 + 0.02);
      } catch (e) { /* ignore */ }
    },
    buzz(p) { if (this.on && navigator.vibrate) navigator.vibrate(p); },
    // Phone speakers are weak below ~500 Hz, so every cue sits above that.
    right() { this.beep(1175, 90, 0, 0.3); },
    wrong() { this.beep(622, 90, 0, 0.4); this.beep(587, 160, 0.1, 0.4); this.buzz(40); },
    up() { this.beep(1175, 90, 0, 0.35); this.beep(1568, 160, 0.1, 0.35); },
    hit() { this.beep(988, 60, 0, 0.25); },
    tick() { this.beep(880, 100, 0, 0.4); },
    go() { this.beep(1319, 300, 0, 0.6); this.buzz(40); },
    end() { this.beep(1047, 160); this.beep(784, 300, 0.18); },
    done() { [784, 988, 1175, 1568].forEach((f, i) => this.beep(f, 220, i * 0.13)); },
    test() { this.right(); setTimeout(() => this.wrong(), 400); setTimeout(() => this.up(), 900); },
  };

  let wakeLock = null;
  async function lockScreen() {
    try {
      if ('wakeLock' in navigator && !document.hidden && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) { /* not supported */ }
  }
  function releaseScreen() {
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
  }

  // ---------- main views ----------

  function render() {
    const html = [];
    html.push(`<header class="top">
      <nav class="tabs" aria-label="Views">
        <button class="tab" data-act="view" data-view="today" ${view === 'today' ? 'aria-current="page"' : ''}>Today</button>
        <button class="tab" data-act="view" data-view="progress" ${view === 'progress' ? 'aria-current="page"' : ''}>Progress</button>
      </nav>
      <button class="icon-btn" data-act="settings" aria-label="Settings">${ICON.more}</button>
    </header>`);
    if (updateReady) {
      html.push('<button class="banner update-banner" data-act="update"><span><b>New version ready</b></span><span class="pill">Reload</span></button>');
    }
    html.push(view === 'today' ? renderToday() : renderProgress());
    app.innerHTML = html.join('');
    renderDock();
  }

  function renderToday() {
    const t = today();
    const p = E.plan(t);
    const done = E.mine(state, t);
    const mins = Math.round((E.planSecs(p) + p.rounds.length * (INTRO_MS / 1000)) / 60);
    const s = streak();
    const h = [];
    h.push(`<p class="date">${esc(longDate(t))}</p>`);
    h.push('<h1>Brain set</h1>');
    h.push(`<p class="day-sub">${p.rounds.length} rounds · about ${mins} min${s.streak ? ` · ${s.streak}-day streak` : ''}</p>`);

    const a = state.active;
    if (a && !R) {
      h.push(`<div class="banner"><span><b>${esc(a.mode === 'practice' ? `Practice · ${G[a.game].name}` : setName(a.seed))}</b> in progress</span><button class="pill" data-act="resume">Resume</button></div>`);
    }
    for (const d of openDuels().slice(-3).reverse()) {
      h.push(`<div class="banner"><span><b>${esc(d.n)}</b> challenged you · ${d.t}${d.seed === t ? '' : ` · ${esc(shortDate(d.seed))}`}</span><button class="pill" data-act="play" data-seed="${esc(d.seed)}">Play</button></div>`);
    }

    if (done) {
      h.push(`<button class="score-card" data-act="result" data-id="${esc(done.id)}">
        <span class="label">Today${done.ended ? ' · ended early' : ''}</span>
        <b>${done.total}</b><small>points</small>
        ${rivals(t).map((d) => `<span class="vs">${vsLine(done.total, d)}</span>`).join('')}
      </button>`);
    }

    h.push(`<section class="sec"><div class="sec-head"><h3>${done ? 'Today’s set' : 'Same puzzles for everyone today'}</h3><span class="sec-time">${clock(E.planSecs(p))}</span></div>`);
    p.rounds.forEach((g, i) => {
      const r = done && done.games.find((x) => x.g === g);
      h.push(`<div class="ex">
        <i class="num">${i + 1}</i>
        <div class="ex-body"><b>${esc(G[g].name)}</b><span>${esc(G[g].skill)} · ${clock(G[g].secs)}</span></div>
        ${r ? `<em class="pts">${r.pts}</em>` : ''}
      </div>`);
    });
    h.push('</section>');
    if (!done) h.push('<p class="foot-note">Each round starts easy and gets harder as you get answers right. A miss steps it back down.</p>');
    return h.join('');
  }

  function vsLine(myTotal, d) {
    const o = E.outcome(myTotal, d.t);
    const word = o === 'won' ? 'You won' : o === 'lost' ? `${esc(d.n)} won` : 'Tie';
    return `${esc(d.n)} ${d.t} · <b>${word}</b>`;
  }

  function renderDock() {
    if (view !== 'today' || sheet || R) { dock.innerHTML = ''; app.classList.remove('has-dock'); return; }
    const done = E.mine(state, today());
    const a = state.active;
    app.classList.add('has-dock');
    if (a && a.mode === 'daily' && a.seed === today()) {
      dock.innerHTML = '<button class="btn big block" data-act="resume">Resume today’s set</button><p class="dock-sub">Picks up at the start of the round you were on</p>';
    } else if (!done) {
      dock.innerHTML = '<button class="btn big block" data-act="start">Start today’s set</button><p class="dock-sub">Your score counts once a day</p>';
    } else {
      dock.innerHTML = `<button class="btn big block" data-act="challenge" data-id="${esc(done.id)}">Challenge a friend</button><p class="dock-sub">New set tomorrow · practice any skill in Progress</p>`;
    }
  }

  function renderProgress() {
    const s = streak();
    const sets = state.history.filter((x) => x.mode !== 'practice');
    const best = sets.reduce((m, x) => Math.max(m, x.total), 0);
    const levels = E.skillLevels(state.history);
    const h = [];
    h.push('<h1 class="page-title">Progress</h1>');
    h.push(`<div class="stats">
      <div class="stat"><b>${s.streak}</b><small>day streak</small></div>
      <div class="stat"><b>${s.shields}<span class="of"> / 3</span></b><small>shields</small></div>
      <div class="stat"><b>${best}</b><small>best set</small></div>
    </div>`);
    h.push(`<p class="hint">Every 7 days played earns a shield (up to 3). A shield covers a missed day so your streak survives.${s.best > s.streak ? ` Longest streak: ${s.best}.` : ''}</p>`);

    h.push(renderCalendar());

    h.push('<p class="section-label">Skills</p><div class="rows">');
    for (const g of E.SKILLS) {
      const lv = levels[g];
      h.push(`<div class="skill">
        <div class="skill-body">
          <b>${esc(G[g].name)}</b>
          <span>${esc(G[g].skill)} · ${lv == null ? 'not played yet' : `level ${lv.toFixed(1)}`}</span>
          <div class="mini"><i style="width:${lv == null ? 0 : (lv / E.MAX_LEVEL) * 100}%"></i></div>
        </div>
        <button class="pill" data-act="practice" data-game="${g}">Practice</button>
      </div>`);
    }
    h.push('</div><p class="hint">Level is the average best level over your last 5 rounds of that skill. Practice doesn’t count toward your streak or duels.</p>');

    if (state.duels.length) {
      h.push('<p class="section-label">Duels</p><div class="rows">');
      for (const d of state.duels.slice().reverse()) {
        const my = E.mine(state, d.seed);
        const o = E.outcome(my ? my.total : null, d.t);
        h.push(`<button class="srow" data-act="${my ? 'result' : 'play'}" data-id="${my ? esc(my.id) : ''}" data-seed="${esc(d.seed)}">
          <div class="srow-head"><b>${esc(d.n)}</b><span>${my ? `${my.total} – ${d.t}` : `${d.t} · Play`}</span></div>
          <div class="srow-sub">${esc(shortDate(d.seed))} · ${o === 'open' ? 'Your turn' : o === 'won' ? 'You won' : o === 'lost' ? `${esc(d.n)} won` : 'Tie'}</div>
        </button>`);
      }
      h.push('</div>');
    }

    h.push('<p class="section-label">History</p><div class="rows">');
    const list = state.history.slice().reverse().slice(0, 40);
    if (!list.length) h.push('<p class="empty-note">Your sets will show up here.</p>');
    for (const r of list) {
      const title = r.mode === 'practice' ? `Practice · ${G[r.games[0] ? r.games[0].g : 'math'].name}` : `${shortDate(r.seed)}${r.mode === 'duel' ? ' · duel' : ''}`;
      const sub = r.mode === 'practice'
        ? `${shortDate(r.date)} · best level ${r.games[0] ? r.games[0].best : 0}`
        : r.games.filter((g) => g.g !== 'recall').map((g) => G[g.g].name).join(' · ') + (r.ended ? ' · ended early' : '');
      h.push(`<button class="srow" data-act="result" data-id="${esc(r.id)}">
        <div class="srow-head"><b>${esc(title)}</b><span>${r.total}</span></div>
        <div class="srow-sub">${esc(sub)}</div>
      </button>`);
    }
    h.push('</div>');
    return h.join('');
  }

  function renderCalendar() {
    const played = new Set(state.history.filter((x) => x.mode === 'daily').map((x) => x.seed));
    const [y, m] = calMonth.split('-').map(Number);
    const first = `${calMonth}-01`;
    const days = new Date(y, m, 0).getDate();
    const lead = (E.fromKey(first).getDay() + 6) % 7;
    const t = today();
    const earliest = state.history.reduce((min, x) => (x.date < min ? x.date : min), t).slice(0, 7);
    const label = E.fromKey(first).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const h = [`<div class="month-head"><p class="section-label">${esc(label)}</p><div class="month-nav">
      <button data-act="month" data-d="-1" aria-label="Previous month" ${calMonth <= earliest ? 'disabled' : ''}>‹</button>
      <button data-act="month" data-d="1" aria-label="Next month" ${calMonth >= t.slice(0, 7) ? 'disabled' : ''}>›</button>
    </div></div><div class="cal">`];
    DAY_LETTERS.forEach((l) => h.push(`<span>${l}</span>`));
    for (let i = 0; i < lead; i++) h.push('<i class="blank"></i>');
    for (let d = 1; d <= days; d++) {
      const key = `${calMonth}-${String(d).padStart(2, '0')}`;
      h.push(`<i class="${played.has(key) ? 'full' : ''} ${key === t ? 'today' : ''}">${d}</i>`);
    }
    h.push('</div>');
    return h.join('');
  }

  // ---------- sheets ----------

  function openSheet(s) {
    if (!sheet) opener = document.activeElement;
    sheet = s;
    document.body.style.overflow = 'hidden';
    app.inert = true;
    dock.inert = true;
    runEl.inert = true;
    renderSheet();
    sheetEl.scrollTop = 0;
    const title = sheetEl.querySelector('#sheet-title');
    if (title) title.focus({ preventScroll: true });
  }

  function closeSheet() {
    sheet = null;
    runEl.inert = false;
    renderSheet();
    if (!R) {
      app.inert = false;
      dock.inert = false;
      document.body.style.overflow = '';
    }
    render();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  function renderSheet() {
    if (!sheet) { sheetEl.hidden = true; sheetEl.innerHTML = ''; return; }
    sheetEl.hidden = false;
    let body = '';
    if (sheet.type === 'settings') body = settingsSheet();
    else if (sheet.type === 'result') body = resultSheet(result(sheet.id));
    else if (sheet.type === 'name') body = nameSheet();
    else if (sheet.type === 'copy') body = copySheet(sheet.text);
    sheetEl.innerHTML = `<div class="sheet-inner">${body}</div>`;
  }

  function settingsSheet() {
    return `<div class="sheet-top"><span></span><button class="done" data-act="close">Done</button></div>
      <h2 class="detail-name" id="sheet-title" tabindex="-1">Settings</h2>
      <label class="field"><span>Your name</span><input type="text" id="name-input" maxlength="24" autocomplete="nickname" placeholder="Shown to friends you challenge" value="${esc(state.name)}"></label>
      <p class="label gap">Sounds</p>
      <div class="seg" role="group" aria-label="Sounds">
        <button data-act="sound" data-on="1" aria-pressed="${state.settings.sound}">On</button>
        <button data-act="sound" data-on="0" aria-pressed="${!state.settings.sound}">Off</button>
      </div>
      <button class="link" data-act="test-sound">Test sound</button>
      <p class="hint">Sounds mix with your music and stay quiet when the silent switch is on.</p>
      <p class="label gap">Backup</p>
      <div class="rows">
        <button class="row-btn" data-act="export">Export backup <span>${plural(state.history.length, 'set')}</span></button>
        <label class="row-btn file-row">Import backup <span>Replaces what’s here</span><input type="file" id="import-input" accept="application/json,.json" hidden></label>
      </div>
      <p class="hint">Everything stays on this phone. There’s no account.</p>
      <p class="label gap">About</p>
      <p class="about">Five short rounds a day: memory, arithmetic and three of five skills that rotate (working memory, focus, logic, visual speed and spatial). Each round adapts to you, so it stays hard enough to be work.</p>
      <p class="about">An honest note: research shows brain games mostly make you better at the games themselves. What helps more broadly is steady challenge, variety and learning new things, which is what this is built around. Treat it as a daily workout, not a test of intelligence.</p>
      <div class="rows">
        <button class="row-btn" data-act="check-update">Check for updates <span>Version ${E.VERSION}</span></button>
      </div>`;
  }

  function resultRows(r) {
    return r.games.map((g) => {
      if (g.g === 'recall') return `<p>Recall<span>${g.ok} of ${E.WORDS_SHOWN} words · ${g.pts}</span></p>`;
      return `<p>${esc(G[g.g].name)}<span>level ${g.best} · ${g.ok} of ${g.n} · ${g.pts}</span></p>`;
    }).join('');
  }

  function resultSheet(r) {
    if (!r) return '<div class="sheet-top"><span></span><button class="done" data-act="close">Done</button></div><p class="empty-note">That set is gone.</p>';
    const practice = r.mode === 'practice';
    const rv = practice ? [] : rivals(r.seed);
    return `<div class="sheet-top"><span></span><button class="done" data-act="close">Done</button></div>
      <p class="date">${esc(practice ? `Practice · ${shortDate(r.date)}` : `${longDate(r.seed)}${r.mode === 'duel' ? ' · duel' : ''}`)}</p>
      <h2 class="detail-name" id="sheet-title" tabindex="-1">${r.total} points</h2>
      ${r.ended ? '<p class="lead">Ended early</p>' : ''}
      ${rv.length ? `<div class="results">${rv.map((d) => `<p>${vsLine(r.total, d)}</p>`).join('')}</div>` : ''}
      <p class="section-label">Rounds</p>
      <div class="results">${resultRows(r)}</div>
      ${practice
    ? `<div class="form-actions"><button class="btn block" data-act="practice" data-game="${r.games[0] ? r.games[0].g : 'math'}">Practice again</button></div>`
    : `<div class="form-actions"><button class="btn block" data-act="challenge" data-id="${esc(r.id)}">${rv.length ? 'Send your score back' : 'Challenge a friend'}</button></div>
         <p class="hint center">Sends a link to this exact set. Your friend plays the same puzzles and can send their score back.</p>`}`;
  }

  function nameSheet() {
    return `<div class="sheet-top"><button data-act="close">Cancel</button><button class="done" data-act="name-done">Next</button></div>
      <h2 class="detail-name" id="sheet-title" tabindex="-1">Your name</h2>
      <p class="lead">So your friends know who challenged them.</p>
      <label class="field"><span>Name</span><input type="text" id="name-input" maxlength="24" autocomplete="nickname" value="${esc(state.name)}"></label>`;
  }

  function copySheet(text) {
    return `<div class="sheet-top"><span></span><button class="done" data-act="close">Done</button></div>
      <h2 class="detail-name" id="sheet-title" tabindex="-1">Copy and send</h2>
      <textarea readonly rows="10">${esc(text)}</textarea>`;
  }

  // ---------- the runner ----------
  //
  // R holds the set being played. A wall-clock loop (every 50 ms) counts down
  // the intro card, the round and short pauses after each answer, so pausing
  // stops everything at once. Progress is saved at the start of every round; a
  // reload resumes at the start of that round.

  let R = null;
  let loop = null;

  function startSet(seed, mode) {
    Cues.unlock();
    const p = E.plan(seed);
    R = { mode, seed, date: today(), rounds: p.rounds, words: p.words, roundIdx: 0, games: [] };
    openRun();
  }

  function startPractice(game) {
    Cues.unlock();
    const level = E.practiceLevel(state.history, game);
    R = { mode: 'practice', seed: `p${uid()}`, date: today(), rounds: [game], roundIdx: 0, games: [], game, level };
    openRun();
  }

  function resume() {
    const a = state.active;
    if (!a) return;
    Cues.unlock();
    const p = a.mode === 'practice' ? null : E.plan(a.seed);
    R = {
      mode: a.mode, seed: a.seed, date: a.date, roundIdx: a.roundIdx, games: a.games.slice(),
      rounds: p ? p.rounds : [a.game], words: p ? p.words : null, game: a.game, level: a.level,
    };
    if (R.roundIdx >= R.rounds.length) { R.roundIdx = R.rounds.length; finish(false); openRunEl(); return; }
    openRun();
  }

  function persist() {
    state.active = R && R.phase !== 'done'
      ? { mode: R.mode, seed: R.seed, date: R.date, roundIdx: R.roundIdx, games: R.games, ...(R.game ? { game: R.game, level: R.level } : {}) }
      : null;
    save();
  }

  function openRunEl() {
    if (sheet) { sheet = null; renderSheet(); }
    runEl.hidden = false;
    app.inert = true;
    dock.inert = true;
    document.body.style.overflow = 'hidden';
    renderDock();
    lockScreen();
    if (!loop) { last = performance.now(); loop = setInterval(tick, 50); }
  }

  function openRun() {
    openRunEl();
    intro();
  }

  function closeRun() {
    R = null;
    clearInterval(loop);
    loop = null;
    releaseScreen();
    runEl.hidden = true;
    runEl.innerHTML = '';
    app.inert = false;
    dock.inert = false;
    document.body.style.overflow = '';
    render();
  }

  const gameOf = () => R.rounds[R.roundIdx];

  function intro() {
    R.phase = 'intro';
    R.introLeft = INTRO_MS;
    R.paused = false;
    R.confirmEnd = false;
    persist();
    renderRun();
  }

  function beginRound() {
    const g = gameOf();
    R.phase = 'play';
    R.total = G[g].secs * 1000;
    R.left = R.total;
    R.lockLeft = 0;
    R.fb = null;
    if (g === 'recall') R.picked = [];
    if (g !== 'study' && g !== 'recall') {
      R.round = E.newRound(g, R.mode === 'practice' ? R.level : E.START_LEVEL);
      R.trialIdx = 0;
      nextTrial(false);
    }
    Cues.go();
    renderRun();
  }

  function nextTrial(draw = true) {
    R.trial = E.trial(gameOf(), R.seed, R.trialIdx++, R.round.lv.level);
    R.fb = null;
    R.found = [];
    R.showLeft = R.trial.game === 'grid' ? R.trial.showMs : 0;
    if (draw) renderStage();
  }

  let last = 0;
  function tick() {
    const now = performance.now();
    const dt = Math.min(250, now - last);
    last = now;
    if (!R || R.paused || R.phase === 'done') return;
    if (R.phase === 'intro') {
      R.introLeft -= dt;
      if (R.introLeft <= 0) beginRound();
      else updateIntro();
      return;
    }
    const before = Math.ceil(R.left / 1000);
    R.left -= dt;
    const after = Math.ceil(R.left / 1000);
    if (after !== before && after <= 3 && after > 0) Cues.tick();
    if (R.showLeft > 0) {
      R.showLeft -= dt;
      if (R.showLeft <= 0) renderStage();
    }
    if (R.lockLeft > 0) {
      R.lockLeft -= dt;
      if (R.lockLeft <= 0 && R.left > 0) nextTrial();
    }
    if (R.left <= 0) { endRound(); return; }
    updateClock();
  }

  function updateClock() {
    const time = runEl.querySelector('.elapsed');
    if (time) time.textContent = clock(R.left / 1000);
    const bar = runEl.querySelector('.s-bar > i');
    if (bar) bar.style.width = `${Math.max(0, (R.left / R.total) * 100)}%`;
  }

  function updateIntro() {
    const arc = runEl.querySelector('.ring .arc');
    const num = runEl.querySelector('.ring-in b');
    if (arc) arc.style.strokeDashoffset = String(RING_C * (1 - R.introLeft / INTRO_MS));
    if (num) num.textContent = String(Math.ceil(R.introLeft / 1000));
  }

  /** A right or wrong answer: score it, give feedback, then the next puzzle. */
  function answered(correct, resp) {
    R.round = E.score(R.round, correct);
    R.fb = { correct, resp, moved: R.round.lv.moved };
    R.lockLeft = correct ? 200 : 700;
    if (!correct) Cues.wrong();
    else if (R.round.lv.moved === 'up') Cues.up();
    else Cues.right();
    renderStage();
  }

  function answer(resp) {
    if (!R || R.phase !== 'play' || R.paused || R.lockLeft > 0 || !R.trial) return;
    answered(E.check(R.trial, resp), resp);
  }

  function tapGrid(idx) {
    if (!R || R.phase !== 'play' || R.paused || R.lockLeft > 0 || R.showLeft > 0) return;
    const res = E.gridTap(R.trial, R.found, idx);
    if (res === 'repeat') return;
    if (res === 'miss') { answered(false, idx); return; }
    R.found.push(idx);
    if (res === 'done') answered(true, idx);
    else { Cues.hit(); renderStage(); }
  }

  function pickWord(w) {
    if (!R || R.phase !== 'play' || R.paused) return;
    const i = R.picked.indexOf(w);
    if (i >= 0) R.picked.splice(i, 1);
    else if (R.picked.length < E.WORDS_SHOWN) { R.picked.push(w); Cues.hit(); }
    renderStage();
  }

  function endRound() {
    const g = gameOf();
    if (g === 'recall') {
      const s = E.recallScore(R.words.shown, R.picked);
      R.games.push({ g, pts: s.pts, ok: s.hits, n: R.picked.length, best: 0 });
    } else if (g !== 'study') {
      const { pts, ok, n, best } = R.round;
      R.games.push({ g, pts, ok, n, best });
    }
    R.trial = null;
    R.round = null;
    R.roundIdx++;
    if (R.roundIdx >= R.rounds.length) { finish(false); return; }
    Cues.end();
    intro();
  }

  function finish(ended) {
    const r = {
      id: uid(), mode: R.mode, seed: R.seed, date: today(), games: R.games, total: E.total(R.games),
      ...(ended ? { ended: true } : {}),
    };
    if (r.mode === 'practice' || !E.mine(state, r.seed)) state.history.push(r);
    R.phase = 'done';
    R.result = r;
    persist();
    Cues.done();
    renderRun();
  }

  function askEnd() {
    if (!R || R.phase === 'done') { closeRun(); return; }
    R.paused = true;
    R.confirmEnd = true;
    renderRun();
  }

  function endNow() {
    if (!R.games.length) {
      // Nothing scored yet: drop it, so a set ended during Study can start again.
      state.active = null;
      save();
      closeRun();
      return;
    }
    finish(true);
  }

  function pauseRun() {
    if (R && (R.phase === 'play' || R.phase === 'intro') && !R.paused) {
      R.paused = true;
      renderRun();
    }
  }

  function resumeRun() {
    if (!R) return;
    R.paused = false;
    R.confirmEnd = false;
    last = performance.now();
    Cues.wake();
    lockScreen();
    renderRun();
  }

  // ---------- runner views ----------

  function renderRun() {
    if (!R) return;
    if (R.phase === 'done') { runEl.innerHTML = `<div class="sheet-inner">${doneView()}</div>`; return; }
    const g = gameOf();
    const n = R.rounds.length;
    const head = `<div class="s-top">
        <button data-act="end">End</button>
        <span class="count">${n > 1 ? `${R.roundIdx + 1} of ${n}` : 'Practice'}</span>
        <span class="elapsed">${R.phase === 'play' ? clock(R.left / 1000) : ''}</span>
      </div>
      <div class="s-bar"><i style="width:${R.phase === 'play' ? (R.left / R.total) * 100 : 100}%"></i></div>`;

    let body;
    if (R.confirmEnd) {
      body = `<div class="s-stage overlay">
        <p class="s-name">End this ${R.mode === 'practice' ? 'practice' : 'set'}?</p>
        <p class="s-cue center">${R.games.length ? (R.mode === 'daily' ? 'Rounds you’ve finished count, and today’s set can’t be played again.' : 'Rounds you’ve finished are kept.') : 'Nothing’s been scored yet, so you can start again later.'}</p>
        <button class="btn block" data-act="keep">Keep going</button>
        <button class="link" data-act="end-now">End ${R.mode === 'practice' ? 'practice' : 'set'}</button>
      </div>`;
    } else if (R.paused) {
      body = `<div class="s-stage overlay">
        <p class="paused-note">Paused</p>
        <p class="s-cue center">The clock stops while you’re away.</p>
        <button class="btn big block" data-act="unpause">Resume</button>
      </div>`;
    } else if (R.phase === 'intro') {
      body = `<div class="s-head"><div><p class="s-skill">${esc(G[g].skill)}</p><p class="s-name">${esc(G[g].name)}</p></div></div>
        <p class="s-cue">${esc(introCue(g))}</p>
        <div class="s-stage">
          <div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="track" cx="50" cy="50" r="46"/><circle class="arc" cx="50" cy="50" r="46" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C * (1 - R.introLeft / INTRO_MS)}"/></svg>
            <div class="ring-in"><b>${Math.ceil(R.introLeft / 1000)}</b><small>Get ready</small></div></div>
          <button class="s-now" data-act="go">Start now</button>
        </div>`;
    } else {
      body = `<div class="s-head"><div><p class="s-skill">${esc(G[g].skill)}</p><p class="s-name">${esc(G[g].name)}</p></div></div>
        <div class="s-stage play" id="stage"></div>`;
    }
    runEl.innerHTML = `<div class="sheet-inner">${head}${body}</div>`;
    if (R.phase === 'play' && !R.paused && !R.confirmEnd) renderStage();
  }

  function introCue(g) {
    if (g === 'arrows') return `${G[g].cue} From level 4, hollow arrows mean tap the opposite way.`;
    if (g === 'turn') return `${G[g].cue} From level 3, the wrong ones are mirror images.`;
    if (g === 'math' && R.mode !== 'practice') return `Warm-up. ${G[g].cue}`;
    return G[g].cue;
  }

  function strip() {
    if (!R.round) return '';
    const m = R.fb && R.fb.moved;
    return `<p class="strip"><span class="lvl ${m ? `moved ${m}` : ''}">Level ${R.round.lv.level}${m === 'up' ? ' ↑' : m === 'down' ? ' ↓' : ''}</span><span>${R.round.pts} pts</span></p>`;
  }

  function renderStage() {
    const el = runEl.querySelector('#stage');
    if (!el || !R || R.phase !== 'play') return;
    const g = gameOf();
    let h = '';
    if (g === 'study') h = studyView();
    else if (g === 'recall') h = recallView();
    else if (g === 'math') h = `<div class="prompt">${esc(R.trial.prompt)}</div>${choicesView((c) => esc(c))}`;
    else if (g === 'seq') h = `<div class="prompt seq">${R.trial.items.join(', ')}, <u>?</u></div>${choicesView((c) => esc(c))}`;
    else if (g === 'arrows') h = arrowsView();
    else if (g === 'odd') h = oddView();
    else if (g === 'grid') h = gridView();
    else if (g === 'turn') h = turnView();
    el.innerHTML = h + strip();
  }

  function fbClass(i) {
    const fb = R.fb;
    if (!fb) return '';
    if (i === fb.resp) return fb.correct ? 'right' : 'wrong';
    if (!fb.correct && i === R.trial.answer) return 'answer';
    return '';
  }

  function choicesView(label) {
    return `<div class="choices">${R.trial.choices.map((c, i) => `<button class="choice ${fbClass(i)}" data-fast="ans" data-v="${i}" aria-label="${esc(c)}">${label(c)}</button>`).join('')}</div>`;
  }

  function studyView() {
    return `<p class="s-cue">Remember these 6 words.</p>
      <ol class="words">${R.words.shown.map((w) => `<li>${esc(w)}</li>`).join('')}</ol>
      <button class="btn ghost block" data-act="skip-round">I’ve got them</button>`;
  }

  function recallView() {
    return `<p class="s-cue">Tap the 6 words from the start. ${R.picked.length} of 6 picked.</p>
      <div class="board-words">${R.words.board.map((w) => `<button class="word" data-fast="word" data-v="${esc(w)}" aria-pressed="${R.picked.includes(w)}">${esc(w)}</button>`).join('')}</div>
      <button class="btn block" data-act="skip-round" ${R.picked.length ? '' : 'disabled'}>Done</button>`;
  }

  function arrowsView() {
    const t = R.trial;
    const arrows = t.dirs.map((d, i) => `<i class="a ${d} ${i === t.mid ? 'mid' : ''}">${ICON.arrow}</i>`).join('');
    const mark = R.fb ? `<span class="mark ${R.fb.correct ? 'ok' : 'no'}">${R.fb.correct ? '✓' : '✗'}</span>` : '<span class="mark"></span>';
    const rule = R.round.lv.level >= 4 ? 'Hollow arrows: tap the opposite way' : 'Tap the way the middle arrow points';
    return `<div class="arrows ${t.hollow ? 'hollow' : ''} n${t.dirs.length}" role="img" aria-label="Middle arrow points ${t.dirs[t.mid]}${t.hollow ? ', hollow' : ''}">${arrows}</div>
      ${mark}
      <p class="s-cue center small">${rule}</p>
      <div class="lr">
        <button class="choice ${fbClass('left')}" data-fast="ans" data-v="left" aria-label="Left"><i class="a left">${ICON.arrow}</i></button>
        <button class="choice ${fbClass('right')}" data-fast="ans" data-v="right" aria-label="Right"><i class="a right">${ICON.arrow}</i></button>
      </div>`;
  }

  function oddView() {
    const t = R.trial;
    return `<div class="odd" style="--cols:${t.cols}">${t.cells.map((c, i) => `<button class="cell ${fbClass(i)}" data-fast="ans" data-v="${i}" aria-label="${esc(c)}">${esc(c)}</button>`).join('')}</div>`;
  }

  function gridView() {
    const t = R.trial;
    const showing = R.showLeft > 0;
    const miss = R.fb && !R.fb.correct ? R.fb.resp : null;
    const cells = [];
    for (let i = 0; i < t.size * t.size; i++) {
      let cls = '';
      if (showing) cls = t.cells.includes(i) ? 'lit' : '';
      else if (R.found.includes(i)) cls = 'lit';
      else if (i === miss) cls = 'miss';
      else if (miss != null && t.cells.includes(i)) cls = 'ghost';
      cells.push(`<button class="sq ${cls}" data-fast="sq" data-v="${i}" aria-label="Square ${i + 1}${cls === 'lit' ? ', lit' : ''}" ${showing ? 'tabindex="-1"' : ''}></button>`);
    }
    const status = showing ? 'Watch…' : R.fb ? (R.fb.correct ? 'All found' : 'Missed one') : `Tap them · ${R.found.length} of ${t.cells.length}`;
    return `<p class="s-cue center">${status}</p><div class="board ${showing ? 'showing' : ''}" style="--cols:${t.size}">${cells.join('')}</div>`;
  }

  function shapeSvg(cells) {
    const w = Math.max(...cells.map((c) => c[0])) + 1;
    const h = Math.max(...cells.map((c) => c[1])) + 1;
    const size = Math.max(w, h);
    const ox = (size - w) / 2;
    const oy = (size - h) / 2;
    return `<svg viewBox="-0.3 -0.3 ${size + 0.6} ${size + 0.6}" aria-hidden="true">${cells.map(([x, y]) => `<rect x="${x + ox + 0.05}" y="${y + oy + 0.05}" width="0.9" height="0.9" rx="0.12"/>`).join('')}</svg>`;
  }

  function turnView() {
    const t = R.trial;
    return `<div class="target">${shapeSvg(t.target)}</div>
      <p class="s-cue center small">${t.mirrored ? 'Same shape, turned. Mirror images don’t count.' : 'Same shape, turned.'}</p>
      <div class="choices shapes">${t.options.map((o, i) => `<button class="choice ${fbClass(i)}" data-fast="ans" data-v="${i}" aria-label="Option ${i + 1}">${shapeSvg(o)}</button>`).join('')}</div>`;
  }

  function doneView() {
    const r = R.result;
    const practice = r.mode === 'practice';
    const s = streak();
    const rv = practice ? [] : rivals(r.seed);
    return `<div class="sheet-top"><span></span><button class="done" data-act="close-run">Done</button></div>
      <div class="finish">
        <p class="label">${practice ? `Practice · ${esc(G[r.games[0] ? r.games[0].g : 'math'].name)}` : esc(setName(r.seed))}${r.ended ? ' · ended early' : ''}</p>
        <b class="big-num">${r.total}</b>
        <p class="lead">points${!practice && r.mode === 'daily' && s.streak > 0 ? ` · ${s.streak}-day streak` : ''}</p>
      </div>
      ${rv.length ? `<div class="results">${rv.map((d) => `<p>${vsLine(r.total, d)}</p>`).join('')}</div>` : ''}
      <div class="results">${resultRows(r)}</div>
      ${practice
    ? `<div class="form-actions"><button class="btn block" data-act="practice" data-game="${r.games[0] ? r.games[0].g : 'math'}">Practice again</button></div>`
    : `<div class="form-actions"><button class="btn block big" data-act="challenge" data-id="${esc(r.id)}">${rv.length ? 'Send your score back' : 'Challenge a friend'}</button></div>
         <p class="hint center">Your friend gets this exact set and can send their score back.</p>`}`;
  }

  // ---------- events ----------

  function act(b, e) {
    const a = b.dataset.act || b.dataset.fast;
    switch (a) {
      case 'view': view = b.dataset.view; render(); window.scrollTo(0, 0); break;
      case 'settings': openSheet({ type: 'settings' }); break;
      case 'close': closeSheet(); break;
      case 'start': startSet(today(), 'daily'); break;
      case 'resume': resume(); break;
      case 'play': playSeed(b.dataset.seed); break;
      case 'practice': if (R) closeRun(); if (sheet) { sheet = null; renderSheet(); } startPractice(b.dataset.game); break;
      case 'result': if (b.dataset.id) openSheet({ type: 'result', id: b.dataset.id }); else if (b.dataset.seed) playSeed(b.dataset.seed); break;
      case 'challenge': { const r = result(b.dataset.id); if (r) challenge(r); break; }
      case 'month': {
        const [y, m] = calMonth.split('-').map(Number);
        const d = new Date(y, m - 1 + Number(b.dataset.d), 1);
        calMonth = E.toKey(d).slice(0, 7);
        render();
        break;
      }
      case 'sound':
        state.settings.sound = b.dataset.on === '1';
        save();
        Cues.on = state.settings.sound;
        renderSheet();
        break;
      case 'test-sound': Cues.unlock(); Cues.test(); if (!state.settings.sound) toast('Sounds are off'); break;
      case 'export': exportBackup(); break;
      case 'check-update': checkUpdate(); break;
      case 'update': applyUpdate(); break;
      case 'name-done': {
        const input = sheetEl.querySelector('#name-input');
        state.name = (input ? input.value : '').replace(/\s+/g, ' ').trim().slice(0, 24);
        save();
        const then = sheet && sheet.then;
        closeSheet();
        const r = then && result(then);
        if (r && state.name) challenge(r);
        else if (!state.name) toast('Add a name to send a challenge');
        break;
      }
      // runner
      case 'end': askEnd(); break;
      case 'keep': resumeRun(); break;
      case 'end-now': endNow(); break;
      case 'unpause': resumeRun(); break;
      case 'go': if (R && R.phase === 'intro') beginRound(); break;
      case 'skip-round': if (R && R.phase === 'play') endRound(); break;
      case 'close-run': closeRun(); break;
      case 'ans': {
        const v = b.dataset.v;
        answer(v === 'left' || v === 'right' ? v : Number(v));
        break;
      }
      case 'sq': tapGrid(Number(b.dataset.v)); break;
      case 'word': pickWord(b.dataset.v); break;
      default: break;
    }
    if (e) e.stopPropagation();
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act], [data-fast]');
    if (!b || b.disabled) return;
    // Game buttons answer on pointerdown for speed; keyboard presses still arrive as clicks.
    if (b.dataset.fast && e.detail !== 0) return;
    act(b, e);
  });

  runEl.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-fast]');
    if (!b || b.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    act(b);
  });

  document.addEventListener('keydown', (e) => {
    if (!R || R.phase !== 'play' || R.paused || sheet) {
      if (e.key === 'Escape' && sheet) closeSheet();
      return;
    }
    const g = gameOf();
    if (g === 'arrows' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); answer(e.key === 'ArrowLeft' ? 'left' : 'right'); }
    else if ((g === 'math' || g === 'seq' || g === 'turn') && /^[1-4]$/.test(e.key)) answer(Number(e.key) - 1);
    else if (e.key === 'Escape') askEnd();
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'name-input' && sheet && sheet.type === 'settings') {
      state.name = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 24);
      save();
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.id === 'import-input' && e.target.files && e.target.files[0]) importBackup(e.target.files[0]);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pauseRun(); return; }
    if (R) lockScreen();
    if (today() !== lastToday) { lastToday = today(); if (!R && !sheet) render(); }
  });
  window.addEventListener('pagehide', pauseRun);
  window.addEventListener('hashchange', readHash);

  // ---------- updates ----------

  function showUpdate() { updateReady = true; if (!R) render(); }
  function applyUpdate() { location.reload(); }

  function checkUpdate() {
    if (updateReady) { applyUpdate(); return; }
    if (!swReg) { toast(`You have ${E.VERSION}`); return; }
    swReg.update().then(() => {
      if (swReg.installing || swReg.waiting) toast('Downloading the update…');
      else toast(`Up to date · ${E.VERSION}`);
    }).catch(() => toast('Can’t check while offline'));
  }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdate(); });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      swReg = reg;
      document.addEventListener('visibilitychange', () => { if (!document.hidden && !R) reg.update().catch(() => {}); });
    }).catch(() => {});
  }

  // ---------- start ----------

  // A daily set left unfinished on an earlier day is saved as ended early.
  (function closeStale() {
    const a = state.active;
    if (!a || a.date === today()) return;
    if (a.mode !== 'practice' && a.games.length && !E.mine(state, a.seed)) {
      state.history.push({ id: uid(), mode: a.mode, seed: a.seed, date: a.date, games: a.games, total: E.total(a.games), ended: true });
    }
    state.active = null;
    save();
  })();

  render();
  readHash();
})();
