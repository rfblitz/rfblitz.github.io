/* Screens, timer and saved progress for RF Blitz. Questions live in questions.js, level rules in progress.js. */
(function () {
  'use strict';

  const RF = window.RF;
  const P = window.Progress;
  const BLITZ_MS = 60000;
  const RETRY_AFTER = 3;       // a missed question returns this many questions later
  const STORE = 'dbblitz.v1';  // from the game's first name; changing it would lose saved progress
  const $ = (id) => document.getElementById(id);
  const topicOf = (id) => RF.TOPICS.find((t) => t.id === id);

  // ---------- Saved data ----------

  const allIds = RF.TOPICS.map((t) => t.id);

  function load() {
    try { return P.cleanSave(JSON.parse(localStorage.getItem(STORE)), RF.TOPICS); } catch (e) { return P.freshSave(); }
  }
  let data = load();
  // Private windows can refuse storage; the game still works, it just forgets.
  function save() { try { localStorage.setItem(STORE, JSON.stringify(data)); } catch (e) { /* ignore */ } }

  const openIds = () => (data.unlockAll ? allIds : P.unlockedAt(P.levelIndex(data.xp)));
  const today = () => P.dayKey(new Date());
  const setKey = (ids) => allIds.filter((id) => ids.includes(id)).join(',');

  // ---------- Small DOM helpers ----------

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v);
    });
    n.append(...kids.filter((x) => x !== null && x !== undefined));
    return n;
  }
  const stepItems = (steps) => steps.map((s) => el('li', {}, s));

  // ---------- dB ruler ----------

  // mark: { db, span }. span 10 reads as power, span 20 as voltage; the ratios line up either way.
  function ruler(mark, interactive) {
    const span = mark ? mark.span : 10;
    const why = interactive ? el('p', { class: 'ruler-why', role: 'status' }, 'Pick a step to see where it comes from.') : null;
    const scale = el('div', { class: 'scale' });
    RF.LADDER.forEach((ratio, i) => {
      const db = (i * span) / 10;
      const on = mark && Math.abs(mark.db - db) < 0.01;
      const tick = el(interactive ? 'button' : 'div', { class: 'tick' + (on ? ' on' : '') }, el('span', {}, String(db)), el('span', {}, String(ratio)));
      tick.style.left = `${i * 10}%`;
      if (interactive) {
        tick.type = 'button';
        tick.setAttribute('aria-label', `${db} dB is a power ratio of ${ratio}`);
        tick.addEventListener('click', () => {
          scale.querySelectorAll('.tick').forEach((t) => t.classList.toggle('on', t === tick));
          place(i * 10);
          why.textContent = RF.WHY[i];
        });
      }
      scale.append(tick);
    });
    const line = el('div', { class: 'mark', hidden: true });
    const place = (pct) => { line.hidden = false; line.style.left = `${pct}%`; };
    scale.append(line);
    if (mark) place((mark.db / span) * 100);
    return el('div', { class: 'ruler' },
      el('div', { class: 'ruler-caps' }, el('span', {}, span === 20 ? 'dB (voltage)' : 'dB (power)'), el('span', {}, 'ratio below')),
      scale, why);
  }

  // ---------- Level, daily goal and mastery ----------

  const names = (ids) => ids.map((id) => topicOf(id).name).join(', ');
  const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

  // from: points before the round, so the results screen can show the bar filling up.
  function progressPanel(from) {
    const i = P.levelIndex(data.xp);
    const level = P.LEVELS[i], next = P.LEVELS[i + 1];
    const share = (xp) => (next ? Math.max(0, Math.min(1, (xp - level.at) / (next.at - level.at))) : 1);
    const fill = el('div', { class: 'meter-fill' });
    fill.style.transform = `scaleX(${share(from === undefined ? data.xp : from)})`;
    if (from !== undefined) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = `scaleX(${share(data.xp)})`; }));
    const locked = next && !data.unlockAll ? next.unlocks : [];
    const count = Math.min(P.DAILY_GOAL, P.countToday(data.daily, today()));
    const streak = P.currentStreak(data.daily, today());
    const pips = el('span', { class: 'pips', 'aria-hidden': 'true' }, ...Array.from({ length: P.DAILY_GOAL }, (_, k) => el('span', { class: k < count ? 'pip on' : 'pip' })));
    return el('section', { class: 'progress', 'aria-label': 'Your progress' },
      el('div', { class: 'level' }, el('span', { class: 'level-n num' }, `Level ${i + 1}`), el('strong', {}, level.name)),
      el('div', { class: 'meter', 'aria-hidden': 'true' }, fill),
      el('p', { class: 'note num' }, next ? `${data.xp} points. ${next.at - data.xp} more to reach ${next.name}` + (locked.length ? `, which unlocks ${names(locked)}.` : '.') : `${data.xp} points. You reached the top level.`),
      el('div', { class: 'daily num' },
        el('span', {}, count >= P.DAILY_GOAL ? 'Daily goal done' : `Today: ${count} of ${P.DAILY_GOAL} right`), count >= P.DAILY_GOAL ? null : pips,
        el('span', {}, streak ? `${days(streak)} in a row` : 'No streak yet')),
      from === undefined || P.backupDue(data, today()) ? backupRow() : null);
  }

  // ---------- Backup file ----------

  let backupNote = ''; // shown once, after saving or restoring

  function backupRow() {
    const due = P.backupDue(data, today());
    const text = backupNote || (data.backup ? `Last backup: ${data.backup === today() ? 'today' : prettyDay(data.backup)}.` : 'Not backed up yet.')
      + (due ? ' Save a file so a browser or computer reset can\'t erase your progress.' : '');
    backupNote = '';
    const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { if (file.files[0]) restore(file.files[0]); file.value = ''; } });
    return el('div', { class: 'backup' }, el('p', { class: 'note', role: 'status' }, text),
      el('div', { class: 'backup-actions' },
        el('button', { class: 'link', type: 'button', onclick: saveBackup }, 'Save backup'),
        el('button', { class: 'link', type: 'button', onclick: () => file.click() }, 'Restore backup'), file));
  }
  const prettyDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const levelText = (d) => `level ${P.levelIndex(d.xp) + 1} with ${d.xp} points`;

  async function saveBackup() {
    const file = new File([P.writeBackup(data, today())], `rf-blitz-backup-${today()}.json`, { type: 'application/json' });
    // On a phone the share sheet offers Save to Files; elsewhere it is an ordinary download.
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return backedUp(); } catch (e) { if (e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(file);
    const a = el('a', { href: url, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    backedUp();
  }
  function backedUp() {
    data.backup = today();
    save();
    backupNote = 'Backup saved. Keep the file somewhere that survives a reset, such as iCloud Drive.';
    redrawProgress();
  }

  async function restore(file) {
    let found = null;
    try { found = P.readBackup(await file.text(), RF.TOPICS); } catch (e) { /* unreadable file: handled below */ }
    if (!found) {
      backupNote = 'That file isn\'t an RF Blitz backup. Choose the .json file you saved from this game.';
      return redrawProgress();
    }
    if (data.xp > 0 && !window.confirm(`Replace your current progress (${levelText(data)}) with this backup (${levelText(found.data)})?`)) return;
    data = found.data;
    save();
    backupNote = `Restored: ${levelText(data)}.`;
    if ($('home').hidden) location.hash = ''; else renderHome();
  }
  function redrawProgress() {
    if (!$('home').hidden) renderHome();
    else $('r-progress').replaceChildren(progressPanel(data.xp), ...(backupNote ? [el('p', { class: 'note', role: 'status' }, backupNote)] : []));
    backupNote = '';
  }

  function levelGuide() {
    return el('details', { class: 'guide' }, el('summary', {}, 'How levels work'),
      el('p', {}, `Right answers earn ${P.BASE.core} points for Core, ${P.BASE.meetings} for Meetings and ${P.BASE.design} for Design, plus ${P.FAST_BONUS} for a quick one. Fixing a missed question earns ${P.RETRY_POINTS}.`),
      el('p', {}, `Get ${P.DAILY_GOAL} right in a day for ${P.GOAL_BONUS} bonus points and to keep your streak. Skipping a weekend doesn't break it.`),
      el('p', {}, `Each topic also has its own mastery: ${P.MASTERY.slice(1).map((m) => m.name).join(', ')}. It takes right answers, then accuracy, then speed, and once earned it stays.`),
      el('ol', { class: 'ranks' }, ...P.LEVELS.map((l) => el('li', {}, el('strong', {}, l.name), el('span', { class: 'num' }, l.at ? ` at ${l.at}` : ' to start')))));
  }

  function masteryPips(level) {
    const box = el('span', { class: 'mastery', title: P.MASTERY[level].name });
    box.append(...[1, 2, 3, 4].map((k) => el('span', { class: k <= level ? 'bar-on' : '' })), el('span', { class: 'sr' }, `Mastery: ${P.MASTERY[level].name}`));
    return box;
  }

  // ---------- Home ----------

  function renderHome() {
    const open = openIds();
    data.selected = data.selected.filter((id) => open.includes(id));
    $('home-progress').replaceChildren(progressPanel());
    $('unlock-note').hidden = open.length === allIds.length;
    $('topic-list').replaceChildren(...RF.GROUPS.map((g) => {
      const topics = RF.TOPICS.filter((t) => t.group === g.id);
      const usable = topics.filter((t) => open.includes(t.id)).map((t) => t.id);
      const allOn = usable.every((id) => data.selected.includes(id));
      const toggle = el('button', { class: 'link', type: 'button', id: `all-${g.id}`, onclick: () => {
        data.selected = allOn ? data.selected.filter((id) => !usable.includes(id)) : [...new Set([...data.selected, ...usable])];
        save(); renderHome(); $(`all-${g.id}`).focus();
      } }, allOn ? 'Clear' : 'Select all');
      toggle.hidden = !usable.length;
      toggle.setAttribute('aria-label', `${allOn ? 'Clear' : 'Select all'} ${g.name} topics`);
      return el('div', { class: 'group' },
        el('div', { class: 'group-head' }, el('h3', {}, g.name), toggle),
        ...topics.map((t) => {
          const s = data.stats[t.id];
          if (!usable.includes(t.id)) {
            return el('div', { class: 'topic locked' }, el('span', { class: 'lock', 'aria-hidden': 'true' }), el('span', { class: 'name' }, t.name),
              el('span', { class: 'stat num' }, `Unlocks at level ${P.unlockLevel(t.id)}`));
          }
          const box = el('input', { type: 'checkbox', id: `t-${t.id}`, checked: data.selected.includes(t.id), onchange: () => {
            data.selected = box.checked ? [...data.selected, t.id] : data.selected.filter((id) => id !== t.id);
            save(); renderHome(); $(`t-${t.id}`).focus();
          } });
          const weak = s && s.n >= 3 && RF.weight(t, s) > 1.8;
          const stat = s && s.n ? `${Math.round(s.acc * 100)}% right${s.time ? `, ${s.time.toFixed(1)} s` : ''}` : '';
          return el('label', { class: 'topic' }, box, el('span', { class: 'name' }, t.name),
            el('span', { class: 'stat num' + (weak ? ' weak' : '') }, stat), masteryPips((s && s.m) || 0));
        }));
    }));
    const none = data.selected.length === 0;
    $('start-blitz').disabled = none;
    $('start-practice').disabled = none;
    const best = data.best[setKey(data.selected)];
    $('best').textContent = none ? 'Choose at least one topic to start.'
      : best ? `Best blitz with these topics: ${best} correct` : 'No blitz played with these topics yet.';
  }

  // ---------- Round ----------

  let round = null;
  let lastSetup = null;
  let ticker = 0;

  function start(mode, ids, firstUp) {
    lastSetup = { mode, ids, drill: !!firstUp };
    round = { mode, ids, left: BLITZ_MS, last: performance.now(), paused: false, score: 0, items: [],
      retries: (firstUp || []).map((q) => ({ q, due: 0 })), recent: [], q: null, input: '', qMs: 0, reviewing: false,
      startXp: data.xp, startOpen: openIds(), news: [] };
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the browser not to evict progress
    clearInterval(ticker);
    ticker = setInterval(tick, 100);
    $('flash').textContent = '';
    if (location.hash === '#play') show('play'); else location.hash = '#play';
    nextQuestion();
  }

  // The clock stops while a missed answer is on screen, and while the tab is hidden.
  function tick() {
    if (!round) return;
    const now = performance.now();
    const dt = now - round.last;
    round.last = now;
    if (!round.reviewing && !document.hidden) {
      round.qMs += dt;
      if (round.mode === 'blitz') round.left -= dt;
    }
    drawClock();
    if (round.mode === 'blitz' && round.left <= 0) timeUp();
  }

  function drawClock() {
    const blitz = round.mode === 'blitz';
    const s = Math.max(0, Math.ceil(round.left / 1000));
    $('clock').textContent = blitz ? `${s} s` : 'Practice';
    $('clock').classList.toggle('low', blitz && s <= 10);
    $('bar').hidden = !blitz;
    $('bar-fill').style.transform = `scaleX(${Math.max(0, round.left / BLITZ_MS)})`;
    const asked = round.items.length;
    $('score').textContent = blitz ? `${round.score} correct` : asked ? `${round.score} of ${asked} correct` : '';
  }

  function nextQuestion() {
    const r = round;
    const due = r.retries.findIndex((x) => x.due <= r.items.length);
    if (due >= 0) {
      r.q = r.retries.splice(due, 1)[0].q;
      r.isRetry = true;
    } else {
      r.isRetry = false;
      let q;
      for (let i = 0; i < 30; i++) {
        q = RF.make(RF.pickTopic(r.ids, data.stats));
        if (!r.recent.includes(q.key)) break;
      }
      r.q = q;
    }
    r.recent.push(r.q.key);
    if (r.recent.length > 12) r.recent.shift();
    r.input = '';
    r.qMs = 0;
    r.reviewing = false;
    r.last = performance.now();
    drawQuestion();
    drawClock();
    // Some browsers leave focus on a button after it is hidden, which would swallow the next Enter.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }

  function drawQuestion() {
    const q = round.q;
    $('q-topic').textContent = topicOf(q.topic).name;
    $('q-ask').textContent = q.ask;
    $('q-text').textContent = q.text;
    $('q-text').classList.toggle('long', q.text.length > 16);
    $('q-chain').hidden = !q.chain;
    $('q-chain').replaceChildren(...(q.chain || []).map((c) => el('li', {}, c.name, el('b', { class: 'num' }, `${c.db < 0 ? '−' : '+'}${Math.abs(c.db)} dB`))));
    $('a-prefix').textContent = q.prefix || '';
    $('a-unit').textContent = q.unit;
    $('q-tol').textContent = RF.tolText(q);
    $('entry').hidden = false;
    $('keys').hidden = false;
    $('feedback').hidden = true;
    drawInput();
  }
  const drawInput = () => { $('a-value').textContent = round.input.replace('-', '−'); };

  function press(key) {
    if (!round || round.reviewing) return;
    if (key === 'Enter') return submit();
    if (key === 'show') return finishQuestion(false, true);
    let s = round.input;
    if (key === 'Backspace') s = s.slice(0, -1);
    else if (key === '-') s = s.startsWith('-') ? s.slice(1) : '-' + s;
    else if (key === '.') s = s.includes('.') ? s : s + '.';
    else if (/^\d$/.test(key)) s += key;
    if (s.length > 9) return;
    round.input = s;
    drawInput();
  }

  function submit() {
    tick();
    if (!round || round.reviewing) return;
    if (RF.parse(round.input) === null) return nudge();
    finishQuestion(RF.check(round.q, round.input), false);
  }
  function nudge() {
    const a = $('answer');
    a.classList.remove('nudge'); void a.offsetWidth; a.classList.add('nudge');
  }

  function record(correct, status) {
    const r = round;
    r.items.push({ q: r.q, input: r.input, correct, status, sec: r.qMs / 1000 });
    if (correct) r.score++;
    // A repeat right after seeing the answer says little about skill, so it doesn't touch the averages.
    if (!r.isRetry) data.stats[r.q.topic] = RF.updateStat(data.stats[r.q.topic], correct, r.qMs / 1000);
    const earned = correct ? award(r) : 0;
    save();
    return earned;
  }

  // Points for a right answer, plus any bonus it triggered. Returns the points for the answer alone.
  function award(r) {
    const topic = topicOf(r.q.topic);
    const before = P.levelIndex(data.xp);
    const earned = P.points(topic, r.qMs / 1000, r.isRetry);
    data.xp += earned;

    const stat = data.stats[topic.id];
    const reached = P.mastery(topic, stat);
    if (stat && reached > (stat.m || 0)) {
      stat.m = reached;
      data.xp += P.MASTERY_BONUS * reached;
      r.news.push(`${topic.name} is now ${P.MASTERY[reached].name}: ${P.MASTERY_BONUS * reached} bonus points`);
    }
    const day = P.addRight(data.daily, today());
    data.daily = day.daily;
    if (day.goalHit) {
      data.xp += P.GOAL_BONUS;
      r.news.push(`Daily goal done: ${P.GOAL_BONUS} bonus points, ${days(day.daily.streak)} in a row`);
    }
    const now = P.levelIndex(data.xp);
    if (now > before) r.levelUp = now;
    return earned;
  }

  function finishQuestion(correct, shown) {
    const r = round;
    const levelBefore = r.levelUp;
    const earned = record(correct, shown ? 'shown' : 'answered');
    if (correct) {
      flash(`Correct: ${RF.answerText(r.q)}. +${earned} points` + (r.levelUp !== levelBefore ? `. Level ${r.levelUp + 1}!` : ''));
      return nextQuestion();
    }
    r.retries.push({ q: r.q, due: r.items.length + RETRY_AFTER });
    r.reviewing = true;
    flash('');
    const exact = RF.exactText(r.q);
    $('fb-label').textContent = shown ? 'The answer is' : 'Not quite. The answer is';
    $('fb-value').textContent = RF.answerText(r.q);
    $('fb-exact').textContent = exact ? `(${exact} exactly)` : '';
    $('fb-yours').hidden = shown;
    $('fb-yours').textContent = `You entered ${typedText(r.q, r.input)}`;
    $('fb-steps').replaceChildren(...stepItems(r.q.steps));
    $('fb-ruler').replaceChildren(...(r.q.ruler ? [ruler(r.q.ruler)] : []));
    $('entry').hidden = true;
    $('keys').hidden = true;
    $('feedback').hidden = false;
    r.reviewedAt = performance.now();
    $('next').textContent = r.mode === 'blitz' ? 'Next question (clock resumes)' : 'Next question';
    $('next').focus({ preventScroll: true });
    drawClock();
  }

  const typedText = (q, input) => `${q.prefix || ''}${input.replace('-', '−')}${q.unit === '%' ? '%' : q.unit ? ' ' + q.unit : ''}`;

  let flashTimer = 0;
  function flash(text) {
    clearTimeout(flashTimer);
    $('flash').textContent = text;
    if (text) flashTimer = setTimeout(() => { $('flash').textContent = ''; }, 1400);
  }

  function timeUp() {
    // A right answer still being typed counts. Anything else unfinished is listed but not held against you.
    if (RF.check(round.q, round.input)) record(true, 'answered');
    else round.items.push({ q: round.q, input: round.input, correct: false, status: 'unfinished', sec: round.qMs / 1000 });
    endRound(true);
  }

  // ---------- Results ----------

  let results = null;

  function endRound(ranOut) {
    if (!round) return;
    clearInterval(ticker);
    const r = round;
    round = null;
    const done = r.items.filter((i) => i.status !== 'unfinished');
    if (!done.length && !ranOut) { location.hash = ''; return; }
    let newBest = false, oldBest = 0;
    if (r.mode === 'blitz' && ranOut) {
      const key = setKey(r.ids);
      oldBest = data.best[key] || 0;
      newBest = r.score > oldBest;
      if (newBest) { data.best[key] = r.score; save(); }
    }
    const fresh = openIds().filter((id) => !r.startOpen.includes(id));
    if (r.levelUp !== undefined) {
      r.news.unshift(`Level ${r.levelUp + 1}: ${P.LEVELS[r.levelUp].name}` + (fresh.length ? `. New topics, now in your mix: ${names(fresh)}` : ''));
    }
    data.selected = [...new Set([...data.selected, ...fresh])];
    save();
    results = { mode: r.mode, items: r.items, score: r.score, done: done.length, newBest, oldBest, ranOut,
      gained: data.xp - r.startXp, startXp: r.startXp, levelUp: r.levelUp !== undefined, news: r.news };
    history.replaceState(null, '', '#results');
    show('results');
  }

  function renderResults() {
    const r = results;
    $('r-title').textContent = r.mode === 'blitz' ? `${r.score} correct${r.ranOut ? ' in 60 seconds' : ''}` : `${r.score} of ${r.done} correct`;
    const right = r.items.filter((i) => i.correct);
    const avg = right.length ? right.reduce((a, i) => a + i.sec, 0) / right.length : 0;
    const bits = [];
    if (r.mode === 'blitz' && r.done) bits.push(`${r.done} answered, ${Math.round((r.score / r.done) * 100)}% right.`);
    if (!r.done) bits.push('No questions answered this time.');
    if (r.gained) bits.push(`+${r.gained} points.`);
    if (avg) bits.push(`${avg.toFixed(1)} seconds per correct answer.`);
    if (r.newBest) bits.push(r.oldBest ? `New best, up from ${r.oldBest}.` : 'First score for these topics.');
    else if (r.oldBest) bits.push(`Your best with these topics is ${r.oldBest}.`);
    $('r-summary').textContent = bits.join(' ');
    $('drill').hidden = !missed().length;
    // After a level-up the bar fills from empty, because it now measures the new level.
    $('r-progress').replaceChildren(progressPanel(r.levelUp ? 0 : r.startXp));
    $('r-news').hidden = !r.news.length;
    $('r-news').replaceChildren(...r.news.map((n) => el('li', {}, n)));
    $('r-list').replaceChildren(...r.items.map((i) => {
      const q = i.q;
      const given = q.text + (q.chain ? `, then ${q.chain.map((c) => `${c.name} ${c.db < 0 ? '−' : '+'}${Math.abs(c.db)} dB`).join(', ')}` : '');
      const yours = i.status === 'unfinished' ? el('span', {}, 'Ran out of time')
        : i.status === 'shown' ? el('span', { class: 'bad' }, 'Answer shown')
        : el('span', { class: i.correct ? 'good' : 'bad' }, `${i.correct ? 'Correct' : 'Missed'}: you entered ${typedText(q, i.input)}`);
      const steps = el('ol', { class: 'steps num' }, ...stepItems(q.steps));
      return el('li', {},
        el('p', { class: 'r-q' }, `${q.ask}: ${given}`),
        el('p', { class: 'r-a num' }, yours, i.correct ? null : el('span', {}, `Answer: ${RF.answerText(q)}`), el('span', {}, `${i.sec.toFixed(1)} s`)),
        i.correct ? el('details', {}, el('summary', {}, 'Show shortcut'), steps) : steps);
    }));
  }

  function missed() {
    const seen = new Set();
    return results.items.filter((i) => !i.correct && !seen.has(i.q.key) && seen.add(i.q.key)).map((i) => i.q);
  }

  // ---------- Shortcuts page ----------

  function renderShortcuts() {
    $('ref-list').replaceChildren(...RF.GROUPS.map((g) => el('section', {}, el('h2', {}, g.name),
      el('dl', {}, ...RF.TOPICS.filter((t) => t.group === g.id).map((t) =>
        el('div', {}, el('dt', {}, t.name), el('dd', {}, t.rule), el('dd', { class: 'num' }, t.example)))))));
  }

  // ---------- Screens ----------

  function show(name) {
    ['home', 'play', 'results', 'shortcuts'].forEach((s) => { $(s).hidden = s !== name; });
    window.scrollTo(0, 0);
    if (name === 'home') renderHome();
    if (name === 'results') { renderResults(); $('r-title').focus({ preventScroll: true }); }
  }

  function route() {
    const h = location.hash;
    if (h !== '#play' && round) { clearInterval(ticker); round = null; }
    if (h === '#shortcuts') show('shortcuts');
    else if (h === '#play' && round) show('play');
    else if (h === '#results' && results) show('results');
    else show('home');
  }

  // ---------- Events ----------

  $('start-blitz').addEventListener('click', () => start('blitz', data.selected.slice()));
  $('start-practice').addEventListener('click', () => start('practice', data.selected.slice()));
  $('again').addEventListener('click', () => start(lastSetup.mode, lastSetup.drill ? lastSetup.ids : data.selected.slice()));
  $('drill').addEventListener('click', () => {
    const qs = missed();
    start('practice', [...new Set(qs.map((q) => q.topic))], qs);
  });
  $('end').addEventListener('click', () => endRound(false));
  $('next').addEventListener('click', () => {
    // Ignore the tail of a double press on Enter, so the answer isn't skipped unread.
    if (round && round.reviewing && performance.now() - round.reviewedAt > 250) nextQuestion();
  });
  $('clear').addEventListener('click', () => {
    if (!window.confirm('Reset your level, streak, mastery and scores in this browser? Only a backup file can bring it back.')) return;
    data = P.freshSave();
    save(); renderHome();
  });
  $('unlock-all').addEventListener('click', () => { data.unlockAll = true; save(); renderHome(); });
  $('keys').addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]');
    if (!b) return;
    if (e.detail) b.blur(); // after a mouse or touch press, give Enter back to the answer
    press(b.dataset.key);
  });

  document.addEventListener('keydown', (e) => {
    if ($('play').hidden || !round || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); return endRound(false); }
    const onButton = e.target.closest && e.target.closest('button, a');
    if (onButton && (e.key === 'Enter' || e.key === ' ')) { if (e.repeat) e.preventDefault(); return; }
    if (round.reviewing) return;
    const map = { ',': '.', '−': '-', s: 'show', S: 'show' };
    const key = map[e.key] || e.key;
    if (!/^(\d|\.|-|Enter|Backspace|show)$/.test(key)) return;
    e.preventDefault(); // also stops this Enter from pressing the Next button once it gets focus
    if (e.repeat && key !== 'Backspace') return;
    press(key);
  });
  document.addEventListener('visibilitychange', () => { if (round) round.last = performance.now(); });
  window.addEventListener('hashchange', route);

  // ---------- Start ----------

  $('home-progress').after(levelGuide());
  $('home-ruler').append(ruler(null, true));
  $('ref-ruler').append(ruler(null, true));
  renderShortcuts();
  route();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline copy is optional */ });
  }
})();
