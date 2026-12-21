/* Run from the site folder: node tests/progress.test.js, or with jsc as in questions.test.js. */
const inNode = typeof require === 'function';
if (!inNode) { load('questions.js'); load('progress.js'); }
const RF = inNode ? require('../questions.js') : globalThis.RF;
const P = inNode ? require('../progress.js') : globalThis.Progress;
const say = inNode ? console.log : print;
let checks = 0, fails = 0;
const eq = (got, want, msg) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; say(`FAIL ${msg}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };

// Levels
eq([0, 99, 100, 299, 300, 7499, 7500, 1e6].map(P.levelIndex), [0, 0, 1, 1, 2, 8, 9, 9], 'level thresholds');
eq(P.LEVELS.every((l, i) => !i || l.at > P.LEVELS[i - 1].at), true, 'thresholds rise');
eq(P.unlockedAt(9).slice().sort(), RF.TOPICS.map((t) => t.id).sort(), 'every topic unlocks exactly once');
eq(P.unlockedAt(0).slice().sort(), RF.TOPICS.filter((t) => t.group === 'core').map((t) => t.id).sort(), 'core is open at the start');
eq(['ladder', 'noise', 'eirp'].map(P.unlockLevel), [1, 2, 6], 'unlock level shown to players');

// Points
const core = RF.TOPICS[0], design = RF.TOPICS.find((t) => t.group === 'design');
eq([P.points(core, 1, false), P.points(core, 99, false), P.points(design, 1, false), P.points(design, 1, true)], [15, 10, 25, 5], 'points');

// Streak. 2026-12-21 is a Monday.
const goal = (d, day) => { let r, hits = 0; for (let i = 0; i < P.DAILY_GOAL + 5; i++) { r = P.addRight(d, day); d = r.daily; hits += r.goalHit; } eq(hits, 1, `goal fires once on ${day}`); return d; };
let d = goal(P.freshDaily(), '2026-12-21');
eq([d.streak, d.count], [1, 15], 'first day');
d = goal(d, '2026-12-22'); eq(d.streak, 2, 'next day');
eq(P.currentStreak(d, '2026-12-23'), 2, 'still alive before playing');
eq(P.currentStreak(d, '2026-12-24'), 0, 'missed Wednesday ends it');
eq(goal(d, '2026-12-24').streak, 1, 'restarts at 1');
eq(goal(d, '2026-12-24').longest, 2, 'longest is kept');
let f = goal(P.freshDaily(), '2026-12-25');
eq([P.currentStreak(f, '2026-12-28'), P.currentStreak(f, '2026-12-29')], [1, 0], 'Friday to Monday survives, to Tuesday does not');
eq(goal(f, '2026-12-28').streak, 2, 'weekend off');
eq(goal(goal(f, '2026-12-26'), '2026-12-28').streak, 3, 'weekend play counts too');
eq(goal(goal(P.freshDaily(), '2026-12-31'), '2027-01-01').streak, 2, 'new year');
eq(P.currentStreak(d, '2028-06-01'), 0, 'long gap');
eq([P.countToday(d, '2026-12-22'), P.countToday(d, '2026-12-23')], [15, 0], 'count resets each day');
eq(P.addRight(Object.assign({}, d, { day: '2026-12-21', count: 9 }), '2026-12-21').goalHit, false, 'clock moved back cannot repeat a day');
eq(P.dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05', 'local day');

// Mastery
const st = (right, acc, time) => ({ n: right, right, acc, time });
eq([undefined, st(2, 1, 1), st(3, 0.2, 60), st(12, 0.8, 60), st(12, 0.7, 1), st(25, 0.9, 1.4 * core.par), st(25, 0.9, 1.6 * core.par), st(50, 0.95, core.par), st(50, 0.95, 1.1 * core.par)].map((s) => P.mastery(core, s)),
  [0, 0, 1, 2, 1, 3, 2, 4, 3], 'mastery rules');
let s; for (let i = 0; i < 60; i++) s = RF.updateStat(s, true, 2);
eq([s.right, P.mastery(core, s)], [60, 4], 'right answers are counted');
eq(RF.updateStat({ n: 5, right: 5, acc: 1, time: 3, m: 1 }, false, 9).m, 1, 'reached mastery survives an update');

// Backups
const T = RF.TOPICS;
const full = Object.assign(P.freshSave(), { selected: ['ladder', 'noise'], stats: { noise: { n: 9, right: 7, acc: 0.8, time: 6.5, m: 1 } }, best: { 'ladder,noise': 12 }, xp: 640,
  daily: { day: '2026-12-21', count: 11, last: '2026-12-21', streak: 4, longest: 6 }, unlockAll: true, backup: '2026-12-01' });
const back = P.readBackup(P.writeBackup(full, '2026-12-21'), T);
eq(back.data, Object.assign({}, full, { backup: '2026-12-21' }), 'a backup restores everything');
eq(['', 'hello', '[]', '{}', 'null', '{"app":"other","data":{}}', '{"app":"db-blitz"}'].map((t) => P.readBackup(t, T)), Array(7).fill(null), 'other files are refused');
eq(P.cleanSave({ selected: 'x', stats: { noise: 5, bogus: {} }, best: { 'ladder,bogus': 3, ladder: 'x' }, xp: 'lots', daily: { day: '<b>', streak: -4 }, unlockAll: 'yes' }, T),
  Object.assign(P.freshSave()), 'damaged values fall back to defaults');
eq(P.cleanSave({ xp: 1e99, stats: { noise: { n: 1, acc: 7, time: -1, m: 99 } } }, T).stats.noise, { n: 1, right: 0, acc: 1, time: 0, m: 4 }, 'values are kept in range');
eq([[50, ''], [100, ''], [900, '2026-12-15'], [900, '2026-12-14']].map(([xp, backup]) => P.backupDue({ xp, backup }, '2026-12-21')), [false, true, false, true], 'when to remind');

say(`${checks} checks, ${fails} failed`);
if (fails) throw new Error(`${fails} checks failed`);
