/*
 * Levels, daily streak and topic mastery for RF Blitz. No page code, so it can be tested alone.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Progress = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Ranks climb out of the noise and up the signal chain. Core topics are open from the start.
  const LEVELS = [
    { name: 'Noise Floor', at: 0, unlocks: ['ladder', 'voltage', 'dbmw', 'swing', 'chain', 'combine'] },
    { name: 'Small Signal', at: 100, unlocks: ['noise', 'nf'] },
    { name: 'LNA', at: 300, unlocks: ['ip3', 'pa'] },
    { name: 'Mixer', at: 600, unlocks: ['evm', 'rl'] },
    { name: 'VGA', at: 1000, unlocks: ['pn', 'reactance'] },
    { name: 'Driver', at: 1600, unlocks: ['rc', 'eirp'] },
    { name: 'Power Amp', at: 2400, unlocks: [] },
    { name: 'Phase Locked', at: 3500, unlocks: [] },
    { name: 'Beamformer', at: 5000, unlocks: [] },
    { name: 'First-Pass Silicon', at: 7500, unlocks: [] }
  ];

  // Index into LEVELS; players see index + 1.
  function levelIndex(xp) {
    let i = 0;
    while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].at) i++;
    return i;
  }
  const unlockedAt = (index) => LEVELS.slice(0, index + 1).reduce((a, l) => a.concat(l.unlocks), []);
  const unlockLevel = (topicId) => LEVELS.findIndex((l) => l.unlocks.includes(topicId)) + 1;

  // ---------- Points ----------

  const BASE = { core: 10, meetings: 15, design: 20 };
  const FAST_BONUS = 5;
  const RETRY_POINTS = 5;    // getting a missed question right the second time
  const GOAL_BONUS = 50;
  const MASTERY_BONUS = 50;  // times the mastery level reached

  function points(topic, seconds, isRetry) {
    if (isRetry) return RETRY_POINTS;
    return BASE[topic.group] + (seconds <= topic.par ? FAST_BONUS : 0);
  }

  // ---------- Mastery ----------

  // Each level needs right answers, recent accuracy, and (later on) speed relative to the topic's par time.
  const MASTERY = [
    { name: 'New', right: 0, acc: 0, pace: Infinity },
    { name: 'Learning', right: 3, acc: 0, pace: Infinity },
    { name: 'Solid', right: 12, acc: 0.75, pace: Infinity },
    { name: 'Fast', right: 25, acc: 0.85, pace: 1.5 },
    { name: 'Automatic', right: 50, acc: 0.9, pace: 1 }
  ];
  // The best level the current numbers support. Callers keep the highest one ever reached.
  function mastery(topic, stat) {
    if (!stat) return 0;
    let m = 0;
    MASTERY.forEach((l, i) => {
      if ((stat.right || 0) >= l.right && stat.acc >= l.acc && (l.pace === Infinity || (stat.time && stat.time <= l.pace * topic.par))) m = i;
    });
    return m;
  }

  // ---------- Daily goal and streak ----------

  const DAILY_GOAL = 10;     // right answers
  const DAY_MS = 86400000;

  // Local calendar day as YYYY-MM-DD.
  function dayKey(date) {
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }
  const dayMs = (key) => Date.parse(`${key}T00:00:00Z`);

  // True if a Monday-to-Friday day falls strictly between the two days. Weekends never break a streak.
  function skippedWeekday(from, to) {
    const end = dayMs(to);
    for (let t = dayMs(from) + DAY_MS, i = 0; t < end && i < 7; t += DAY_MS, i++) {
      const d = new Date(t).getUTCDay();
      if (d !== 0 && d !== 6) return true;
    }
    return false;
  }

  const freshDaily = () => ({ day: '', count: 0, last: '', streak: 0, longest: 0 });
  const countToday = (daily, today) => (daily.day === today ? daily.count : 0);
  const currentStreak = (daily, today) => (daily.last && !skippedWeekday(daily.last, today) ? daily.streak : 0);

  // Adds one right answer. goalHit is true only on the answer that completes the day.
  function addRight(daily, today) {
    const d = Object.assign({}, daily, { day: today, count: countToday(daily, today) + 1 });
    const goalHit = d.count === DAILY_GOAL && !(d.last >= today);
    if (goalHit) {
      d.streak = currentStreak(daily, today) + 1;
      d.longest = Math.max(d.longest, d.streak);
      d.last = today;
    }
    return { daily: d, goalHit };
  }

  // ---------- Saved progress and backup files ----------

  const APP = 'db-blitz'; // from the game's first name; changing it would reject older backups
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const num = (x, max) => (typeof x === 'number' && isFinite(x) ? Math.min(max, Math.max(0, x)) : 0);
  const whole = (x, max) => Math.floor(num(x, max));
  const day = (x) => (typeof x === 'string' && DAY.test(x) ? x : '');

  const freshSave = () => ({ selected: LEVELS[0].unlocks.slice(), stats: {}, best: {}, xp: 0, daily: freshDaily(), unlockAll: false, backup: '' });

  // Rebuilds saved progress field by field, so a damaged or edited file can't break the game.
  function cleanSave(raw, topics) {
    const d = freshSave();
    if (!raw || typeof raw !== 'object') return d;
    const ids = topics.map((t) => t.id);
    if (Array.isArray(raw.selected)) d.selected = ids.filter((id) => raw.selected.includes(id));
    ids.forEach((id) => {
      const s = raw.stats && raw.stats[id];
      if (!s || typeof s !== 'object') return;
      d.stats[id] = { n: whole(s.n, 1e7), right: whole(s.right, 1e7), acc: num(s.acc, 1), time: num(s.time, 3600), m: whole(s.m, MASTERY.length - 1) };
    });
    Object.entries(raw.best || {}).forEach(([key, v]) => {
      if (key.split(',').every((id) => ids.includes(id)) && whole(v, 1e4) > 0) d.best[key] = whole(v, 1e4);
    });
    d.xp = whole(raw.xp, 1e8);
    const r = raw.daily || {};
    d.daily = { day: day(r.day), count: whole(r.count, 1e6), last: day(r.last), streak: whole(r.streak, 1e5), longest: whole(r.longest, 1e5) };
    d.unlockAll = raw.unlockAll === true;
    d.backup = day(raw.backup);
    return d;
  }

  const writeBackup = (data, today) => JSON.stringify({ app: APP, version: 1, saved: today, data }, null, 2);

  // Returns { data, saved }, or null if the text isn't one of our backups.
  function readBackup(text, topics) {
    let f;
    try { f = JSON.parse(text); } catch (e) { return null; }
    if (!f || f.app !== APP || !f.data || typeof f.data !== 'object') return null;
    const data = cleanSave(f.data, topics);
    data.backup = day(f.saved);
    return { data, saved: data.backup };
  }

  // Worth a reminder: real progress that was never backed up, or a week since the last one.
  function backupDue(data, today) {
    if (data.xp < 100) return false;
    return !data.backup || dayMs(today) - dayMs(data.backup) >= 7 * DAY_MS;
  }

  return { freshSave, cleanSave, writeBackup, readBackup, backupDue, LEVELS, BASE, FAST_BONUS, RETRY_POINTS, GOAL_BONUS, MASTERY_BONUS, MASTERY, DAILY_GOAL,
    levelIndex, unlockedAt, unlockLevel, points, mastery, dayKey, skippedWeekday, freshDaily, countToday, currentStreak, addRight };
});
