/*
 * Recomputes every answer from first principles, using only the raw inputs in q.given.
 * Run from the site folder:
 *   node tests/questions.test.js
 *   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/questions.test.js
 */
const inNode = typeof require === 'function';
if (!inNode) load('questions.js');
const RF = inNode ? require('../questions.js') : globalThis.RF;
const say = inNode ? console.log : print;

const lg = Math.log10, sum = (a) => a.reduce((x, y) => x + y, 0), lin = (d) => 10 ** (d / 10);
const k = 1.380649e-23, T0 = 290;

// Physics written independently of the generators.
const TRUTH = {
  'ladder/toRatio': (g) => lin(g.db), 'ladder/toDb': (g) => 10 * lg(g.ratio),
  'voltage/toRatio': (g) => 10 ** (g.db / 20), 'voltage/toDb': (g) => 20 * lg(g.ratio),
  'dbmw/toPower': (g) => (lin(g.dbm)) / g.scale, 'dbmw/toDbm': (g) => 10 * lg(g.mw),
  'swing/toVpp': (g) => { const w = 1e-3 * lin(g.dbm); return Math.sqrt(w * 50) * Math.SQRT2 * 2 * g.scale; },
  'swing/toDbm': (g) => { const rms = g.vpp / (2 * Math.SQRT2); return 10 * lg(rms * rms / 50 / 1e-3); },
  'chain/rx': (g) => g.pin + sum(g.stages), 'chain/tx': (g) => g.pin + sum(g.stages),
  'combine/equal': (g) => 10 * lg(sum(g.powers.map(lin))), 'combine/unequal': (g) => 10 * lg(sum(g.powers.map(lin))),
  'noise/floor': (g) => 10 * lg(k * T0 * g.hz * 1000) + g.nf,
  'noise/sensitivity': (g) => 10 * lg(k * T0 * g.hz * 1000) + g.nf + g.snr,
  // Friis; a matched passive loss at T0 has F = 1/G.
  'nf/loss': (g) => friis(g.stages), 'nf/second': (g) => friis(g.stages),
  // Two-tone cubic model: fundamental slope 1, IM3 slope 3, they meet at IP3.
  'ip3/oip3': (g) => { const im3 = g.p - g.gap; return (3 * g.p - im3) / 2; },
  'ip3/iip3': (g) => { const im3 = g.p - g.gap; return (3 * g.p - im3) / 2; },
  'ip3/refer': (g) => g.oip3 - g.g,
  'ip3/im3': (g) => (3 * g.p - 2 * g.oip3) - g.p,
  'ip3/slope': (g) => { const ip3 = 20, a = 0, b = -g.x, im = (p) => 3 * p - 2 * ip3; return g.k === 3 ? im(a) - im(b) : (b - im(b)) - (a - im(a)); },
  'pa/dc': (g) => lin(g.pout) / (g.eff / 100) / g.scale, 'pa/backoff': (g) => lin(g.avg) / g.scale,
  'pa/eff': (g) => lin(g.pout) / g.dc * 100,
  'evm/toPct': (g) => 100 * 10 ** (g.db / 20), 'evm/toDb': (g) => 20 * lg(g.p / 100),
  'rl/reflected': (g) => 100 * (10 ** (-g.n / 20)) ** 2, 'rl/gamma': (g) => 10 ** (-g.n / 20),
  'rl/vswr': (g) => { const z = g.s; return -20 * lg(Math.abs((z - 1) / (z + 1))); },
  'rl/mismatch': (g) => { const r = 10 ** (-g.n / 20); return -10 * lg(1 - r * r); },
  'pn/multiply': (g) => g.p + 20 * lg(g.n), 'pn/divide': (g) => g.p + 20 * lg(g.n), 'pn/offset': (g) => g.p + 20 * lg(g.n),
  'reactance/cap': (g) => 1 / (2 * Math.PI * g.f * 1e9 * g.c * 1e-12), 'reactance/ind': (g) => 2 * Math.PI * g.f * 1e9 * g.l * 1e-9,
  'reactance/res': (g) => 1 / (2 * Math.PI * Math.sqrt(g.l * 1e-9 * g.c * 1e-12)) / 1e9,
  'rc/bw': (g) => 1 / (2 * Math.PI * g.r * g.c * 1e-15) / 1e9 * g.scale,
  'eirp/eirp': (g) => 10 * lg(g.n * lin(g.p)) + g.g + 10 * lg(g.n)
};
function friis(st) {
  let f = 0, g = 1;
  st.forEach((s, i) => { f += i ? (lin(s.nf) - 1) / g : lin(s.nf); g *= lin(s.gain); });
  return 10 * lg(f);
}

let fails = 0, checks = 0;
const seen = {}, keys = {};
const told = new Set();
const ok = (cond, msg) => {
  checks++;
  if (cond) return;
  fails++;
  if (!told.has(msg) && told.size < 40) { told.add(msg); say('FAIL ' + msg); }
};

for (const t of RF.TOPICS) {
  for (let i = 0; i < 6000; i++) {
    const q = RF.make(t.id), id = `${t.id}/${q.variant}`, tag = `${id} "${q.ask}: ${q.text}"`;
    seen[id] = (seen[id] || 0) + 1;
    (keys[t.id] = keys[t.id] || new Set()).add(q.key);
    ok(TRUTH[id], `${id} has no independent formula`);
    const truth = TRUTH[id](q.given);
    const err = q.tol.type === 'abs' ? Math.abs(truth - q.exact) : Math.abs(truth / q.exact - 1);
    ok(err < (q.tol.type === 'abs' ? 0.03 : 1e-3), `${tag} exact ${q.exact} but formula gives ${truth}`);
    // The answer shown must itself be close to the truth: under half the allowed error.
    const m = q.tol.type === 'abs' ? Math.abs(q.mental - truth) / q.tol.v : Math.abs(q.mental / truth - 1) / q.tol.v;
    ok(m <= 0.5, `${tag} shows ${q.mental}, truth ${truth} (${(m * 100).toFixed(0)}% of tolerance)`);
    // Typing exactly what the game shows must count.
    const typed = RF.answerText(q).replace(/[^0-9.−-]/g, '');
    ok(RF.check(q, typed), `${tag} rejects its own answer "${typed}"`);
    ok(Math.abs(q.mental) >= 0.01 || Math.abs(q.mental) < 1e-9 || t.id === 'ladder' || t.id === 'voltage', `${tag} awkwardly small answer ${q.mental}`);
    ok(Math.abs(q.mental) < 10001, `${tag} awkwardly large answer ${q.mental}`);
    // The last step must state the answer (numbers compared, so units can differ).
    const nums = (q.steps.join(' ').match(/−?\d+(\.\d+)?/g) || []).map((s) => Number(s.replace('−', '-')));
    const want = Number(typed.replace('−', '-'));
    ok(nums.some((n) => Math.abs(n - want) <= Math.abs(want) * 0.02 + 1e-9), `${tag} steps never reach ${typed}: ${q.steps.join(' | ')}`);
    ok(!/NaN|undefined|Infinity|\+ −|− −|-\d/.test([q.ask, q.text, RF.answerText(q), RF.exactText(q)].concat(q.steps).join(' ')), `${tag} bad text: ${q.steps.join(' | ')} ${RF.exactText(q)}`);
    if (q.ruler) ok(q.ruler.db >= 0 && q.ruler.db <= q.ruler.span, `${tag} ruler off scale`);
  }
}
Object.keys(TRUTH).forEach((id) => ok(seen[id], `${id} never came up`));

// Input parsing and tolerance edges
const near = { exact: 0.5, mental: 0.5, tol: { type: 'rel', v: 0.1 } };
['.5', '0.5', '0.50', '0,5', '+.5', '0.55', '0.45'].forEach((s) => ok(RF.check(near, s), `should accept ${s}`));
['', '-', '.', '0.56', '-0.5', '5', '1e3', '1.2.3'].forEach((s) => ok(!RF.check(near, s), `should reject "${s}"`));
const dB = { exact: -24, mental: -24, tol: { type: 'abs', v: 0.5 } };
['-24', '−24', '-23.5', '-24.5'].forEach((s) => ok(RF.check(dB, s), `should accept ${s}`));
['24', '-23', '-25'].forEach((s) => ok(!RF.check(dB, s), `should reject ${s}`));

// Topics you miss or answer slowly must come up more often than ones you know.
let good, bad, slow;
for (let i = 0; i < 20; i++) { good = RF.updateStat(good, true, 4); bad = RF.updateStat(bad, i % 4 === 0, 6); slow = RF.updateStat(slow, true, 14); }
const count = { ladder: 0, dbmw: 0, voltage: 0 };
for (let i = 0; i < 20000; i++) count[RF.pickTopic(['ladder', 'dbmw', 'voltage'], { ladder: good, dbmw: bad, voltage: slow })]++;
ok(count.dbmw > 1.8 * count.ladder && count.voltage > 1.8 * count.ladder, `weak topics not favoured: ${JSON.stringify(count)}`);

say(`${checks} checks, ${fails} failed`);
say('Distinct questions: ' + RF.TOPICS.map((t) => `${t.id} ${keys[t.id].size}`).join(', '));
if (fails) throw new Error(`${fails} checks failed`);
