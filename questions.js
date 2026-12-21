/*
 * Question engine for RF Blitz. No page code in here, so it can be tested alone.
 *
 * Every generator returns:
 *   ask     what to find            "Power in mW"
 *   text    what you are given      "26 dBm"
 *   chain   optional signal chain   [{ name, db }]
 *   unit / prefix                   shown around the typed answer
 *   exact   the true value, used for grading
 *   mental  the value you would reach in your head, shown as the answer
 *   tol     { type: 'abs' | 'rel', v }
 *   steps   the shortcut, one line per step
 *   ruler   optional { db, span } position on the dB ruler (span 10 power, 20 voltage)
 *   given   raw inputs, so tests can recompute the answer from first principles
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RF = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- Shared facts ----------

  // Power ratio for each whole dB. Everything here follows from 3 dB = x2 and 10 dB = x10.
  const LADDER = [1, 1.25, 1.6, 2, 2.5, 3.2, 4, 5, 6.3, 8, 10];

  const WHY = [
    '0 dB is ×1: no change',
    '1 = 10 − 9 dB, so 10 ÷ 8 = 1.25',
    '2 = 12 − 10 dB, so 16 ÷ 10 = 1.6',
    '3 dB is ×2',
    '4 = 10 − 6 dB, so 10 ÷ 4 = 2.5',
    '5 dB is half of 10 dB, so √10 ≈ 3.2',
    '6 = 3 + 3 dB, so 2 × 2 = 4',
    '7 = 10 − 3 dB, so 10 ÷ 2 = 5',
    '8 = 20 − 12 dB, so 100 ÷ 16 ≈ 6.3',
    '9 = 3 + 3 + 3 dB, so 2 × 2 × 2 = 8',
    '10 dB is ×10'
  ];

  // Voltage dB that come up often: [dB, ratio, how to get there]
  const VOLTS = [
    [3, 1.41, '3 dB is half of 6 dB, so √2 ≈ 1.41'],
    [6, 2, '6 dB is ×2'],
    [10, 3.2, '10 dB is half of 20 dB, so √10 ≈ 3.2'],
    [12, 4, '12 = 6 + 6 dB, so 2 × 2 = 4'],
    [14, 5, '14 = 20 − 6 dB, so 10 ÷ 2 = 5'],
    [18, 8, '18 = 6 + 6 + 6 dB, so 2 × 2 × 2 = 8'],
    [20, 10, '20 dB is ×10'],
    [26, 20, '26 = 20 + 6 dB, so 10 × 2 = 20'],
    [32, 40, '32 = 20 + 12 dB, so 10 × 4 = 40'],
    [34, 50, '34 = 40 − 6 dB, so 100 ÷ 2 = 50'],
    [40, 100, '40 = 20 + 20 dB, so 10 × 10 = 100'],
    [46, 200, '46 = 40 + 6 dB, so 100 × 2 = 200'],
    [54, 500, '54 = 60 − 6 dB, so 1000 ÷ 2 = 500'],
    [60, 1000, '60 = 3 × 20 dB, so 10³ = 1000']
  ];
  const voltRow = (db) => VOLTS.find((v) => v[0] === db);

  const GROUPS = [
    { id: 'core', name: 'Core' },
    { id: 'meetings', name: 'Meetings' },
    { id: 'design', name: 'Design' }
  ];

  // par = seconds a comfortable answer takes; used to decide what counts as slow.
  const TOPICS = [
    { id: 'ladder', group: 'core', name: 'Power dB ↔ ratio', par: 5,
      rule: 'Split into tens and a remainder. Each 10 dB is ×10; the ruler gives the rest.',
      example: '27 dB = 20 + 7 → 100 × 5 = 500' },
    { id: 'voltage', group: 'core', name: 'Voltage dB ↔ ratio', par: 5,
      rule: '6 dB is ×2 and 20 dB is ×10. Or halve the dB and use the power ruler.',
      example: '26 dB → 13 dB on the power ruler → ×20' },
    { id: 'dbmw', group: 'core', name: 'dBm ↔ watts', par: 6,
      rule: 'Anchors: 30 dBm = 1 W, 0 dBm = 1 mW, −30 dBm = 1 µW, −60 dBm = 1 nW.',
      example: '26 dBm = 20 + 6 → 100 mW × 4 = 400 mW' },
    { id: 'swing', group: 'core', name: 'dBm ↔ swing in 50 Ω', par: 7,
      rule: 'Anchor: 10 dBm in 50 Ω is 2 Vpp. Every 6 dB doubles the swing, every 20 dB is ×10.',
      example: '−2 dBm is 12 dB below 10 dBm → 2 Vpp ÷ 4 = 500 mVpp' },
    { id: 'chain', group: 'core', name: 'Gain and loss chains', par: 8,
      rule: 'Add all the gains, add all the losses, then apply the net to the input once.',
      example: '−30 dBm, +15, −2, −7 → net +6 → −24 dBm' },
    { id: 'combine', group: 'core', name: 'Combining signals', par: 6,
      rule: 'N equal uncorrelated signals add 10·log N. Unequal: 3 dB apart adds 1.8, 6 dB adds 1, 10 dB adds 0.4.',
      example: 'Four signals at −10 dBm → −10 + 6 = −4 dBm' },

    { id: 'noise', group: 'meetings', name: 'Noise floor and sensitivity', par: 8,
      rule: 'Start at −174 dBm/Hz, add 10·log of the bandwidth, then NF. Add required SNR for sensitivity.',
      example: '100 MHz, 5 dB NF → −174 + 80 + 5 = −89 dBm' },
    { id: 'nf', group: 'meetings', name: 'Cascaded noise figure', par: 10,
      rule: 'Loss ahead of the LNA adds straight to NF. Later stages add (F − 1) divided by the gain before them.',
      example: '2 dB filter, then 3 dB NF → 5 dB' },
    { id: 'ip3', group: 'meetings', name: 'IP3 and IM3', par: 9,
      rule: 'IP3 = tone power + half the dBc gap. The IM3 product moves 3 dB per dB; the gap moves 2 dB per dB.',
      example: '0 dBm tones, IM3 at −40 dBc → OIP3 = 0 + 20 = +20 dBm' },
    { id: 'pa', group: 'meetings', name: 'PA efficiency and backoff', par: 10,
      rule: 'DC power = RF output ÷ efficiency. Take backoff in dB first, then convert to watts.',
      example: '30 dBm at 40% → 1 W ÷ 0.4 = 2.5 W' },
    { id: 'evm', group: 'meetings', name: 'EVM dB ↔ percent', par: 7,
      rule: 'EVM is a voltage ratio. Anchors: −20 dB = 10%, −40 dB = 1%. Every 6 dB halves it.',
      example: '−34 dB is 6 dB above −40 dB → 1% × 2 = 2%' },
    { id: 'rl', group: 'meetings', name: 'Return loss and VSWR', par: 8,
      rule: 'Return loss is power reflected (10·log) and also |Γ| (20·log). |Γ| = (VSWR − 1) ÷ (VSWR + 1).',
      example: '10 dB → 10% reflected; 3:1 VSWR → |Γ| = 0.5 → 6 dB' },

    { id: 'pn', group: 'design', name: 'Phase noise scaling', par: 8,
      rule: 'Multiplying frequency by N adds 20·log N; dividing removes it. In the 20 dB/decade region, 10× the offset is 20 dB lower.',
      example: '−150 dBc/Hz × 100 → −150 + 40 = −110 dBc/Hz' },
    { id: 'reactance', group: 'design', name: 'Reactance and resonance', par: 10,
      rule: 'At 1 GHz: 1 pF ≈ 160 Ω and 1 nH ≈ 6.3 Ω. 1 nH with 1 pF resonates at 5 GHz.',
      example: '200 fF at 10 GHz → 160 ÷ (0.2 × 10) = 80 Ω' },
    { id: 'rc', group: 'design', name: 'RC bandwidth', par: 10,
      rule: '1 kΩ × 1 fF = 1 ps, and bandwidth in GHz ≈ 160 ÷ τ in ps.',
      example: '50 Ω × 1 pF = 50 ps → 160 ÷ 50 = 3.2 GHz' },
    { id: 'eirp', group: 'design', name: 'Array EIRP', par: 9,
      rule: 'EIRP = power per element + element gain + 20·log N: once for added power, once for array gain.',
      example: '16 elements, 10 dBm, 5 dBi → 10 + 5 + 24 = 39 dBm' }
  ];

  // ---------- Helpers ----------

  const pick = (rng, list) => list[Math.floor(rng() * list.length)];
  const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const log10 = (x) => Math.log(x) / Math.LN10;
  const db10 = (x) => 10 * log10(x);
  const db20 = (x) => 20 * log10(x);
  const tidy = (x, digits) => Number(x.toPrecision(digits || 3));

  // 3 significant figures, no trailing zeros, real minus sign.
  function fmt(x, digits) {
    const v = tidy(x, digits);
    let s = String(Math.abs(v));
    if (s.includes('e')) s = Math.abs(v).toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
    return (v < 0 ? '−' : '') + s;
  }
  // dB values: one decimal at most.
  const fdb = (x) => fmt(Math.round(x * 10) / 10, 6);
  const signed = (x) => (x > 0 ? '+' : '') + fdb(x);
  // "a + b" or "a − b"
  const plus = (a, b) => `${fdb(a)} ${b < 0 ? '−' : '+'} ${fdb(Math.abs(b))}`;

  const dbTol = { type: 'abs', v: 0.5 };
  const fineTol = { type: 'abs', v: 0.2 };
  const pct = { type: 'rel', v: 0.1 };

  // Split whole dB into tens and a 0..9 remainder.
  function split(n) {
    const tens = Math.floor(n / 10);
    return { tens, rest: n - tens * 10, ratio: LADDER[n - tens * 10], decade: Math.pow(10, tens) };
  }

  const POWER_UNITS = [['W', 1000], ['mW', 1], ['µW', 1e-3], ['nW', 1e-6], ['pW', 1e-9]];
  function powerUnit(mw) {
    return POWER_UNITS.find((u) => mw >= u[1] * 0.9999) || POWER_UNITS[POWER_UNITS.length - 1];
  }
  function fmtPower(mw) {
    const [u, scale] = powerUnit(mw);
    return `${fmt(mw / scale)} ${u}`;
  }
  const fmtVpp = (v) => (v >= 0.9999 ? `${fmt(v)} Vpp` : `${fmt(v * 1000)} mVpp`);
  const fmtC = (pf) => (pf >= 1 ? `${fmt(pf)} pF` : `${fmt(pf * 1000)} fF`);
  const fmtL = (nh) => (nh >= 1 ? `${fmt(nh)} nH` : `${fmt(nh * 1000)} pH`);
  const fmtR = (ohm) => (ohm >= 1000 ? `${fmt(ohm / 1000)} kΩ` : `${fmt(ohm)} Ω`);

  // Steps for dBm -> power, reused by the PA questions.
  function dbmSteps(n) {
    const s = split(n);
    const anchor = `${fdb(s.tens * 10)} dBm is ${fmtPower(s.decade)}`;
    if (s.rest === 0) return [`${anchor}: each 10 dB is ×10`];
    return [
      `${fdb(n)} dBm = ${plus(s.tens * 10, s.rest)}, and ${anchor}`,
      WHY[s.rest],
      `${fmtPower(s.decade)} × ${s.ratio} = ${fmtPower(s.decade * s.ratio)}`
    ];
  }
  const mentalMw = (n) => { const s = split(n); return s.decade * s.ratio; };

  // ---------- Generators ----------

  const GEN = {
    ladder(rng) {
      if (rng() < 0.5) {
        let n;
        do { n = int(rng, -20, 40); } while (n === 0);
        const s = split(n);
        const mental = s.ratio * s.decade;
        const steps = s.rest === 0
          ? [`Each 10 dB is ×10, so ${fdb(n)} dB is ×${fmt(mental)}`]
          : [WHY[s.rest]];
        if (s.rest !== 0 && s.tens !== 0) {
          steps.push(`${fdb(n)} = ${plus(s.tens * 10, s.rest)} dB, so ${fmt(s.decade)} × ${s.ratio} = ${fmt(mental)}`);
        }
        return { variant: 'toRatio', ask: 'Power ratio', text: `${fdb(n)} dB`, prefix: '×', unit: '',
          exact: Math.pow(10, n / 10), mental, tol: pct, steps, ruler: { db: s.rest, span: 10 }, given: { db: n } };
      }
      const tens = pick(rng, [-2, -1, 0, 0, 1, 1, 2, 3]);
      const odd = rng() < 0.15 ? pick(rng, [[3, 4.8, '×3 is 4.8 dB, just under the 5 dB step'], [6, 7.8, '6 = 2 × 3, so 3 + 4.8 = 7.8 dB']]) : null;
      const rest = odd ? odd[1] : int(rng, tens === 0 ? 1 : 0, 9);
      const base = odd ? odd[0] : LADDER[rest];
      const decade = Math.pow(10, tens);
      const ratio = tidy(base * decade);
      const mental = tens * 10 + rest;
      const steps = [odd ? odd[2] : (rest === 0 ? 'Each ×10 is 10 dB' : WHY[rest])];
      if (tens !== 0) steps.push(`${fmt(ratio)} = ${fmt(decade)} × ${base}, so ${plus(tens * 10, rest)} = ${fdb(mental)} dB`);
      return { variant: 'toDb', ask: 'Power ratio in dB', text: `×${fmt(ratio)}`, unit: 'dB',
        exact: db10(ratio), mental, tol: dbTol, steps, ruler: { db: rest, span: 10 }, given: { ratio } };
    },

    voltage(rng) {
      const [db, ratio, why] = pick(rng, VOLTS);
      const neg = db <= 46 && rng() < 0.35;
      const sdb = neg ? -db : db;
      const r = neg ? tidy(1 / ratio) : ratio;
      const rest = db % 20;
      const ruler = { db: rest, span: 20 };
      if (rng() < 0.5) {
        const steps = [why];
        if (neg) steps.push(`Negative dB flips it: 1 ÷ ${fmt(ratio)} = ${fmt(r)}`);
        return { variant: 'toRatio', ask: 'Voltage ratio', text: `${fdb(sdb)} dB`, prefix: '×', unit: '',
          exact: Math.pow(10, sdb / 20), mental: r, tol: pct, steps, ruler, given: { db: sdb } };
      }
      const steps = neg ? [`${fmt(r)} = 1 ÷ ${fmt(ratio)}, so the answer is negative`, why, `That gives ${fdb(sdb)} dB`] : [why];
      return { variant: 'toDb', ask: 'Voltage ratio in dB', text: `×${fmt(r)}`, unit: 'dB',
        exact: db20(r), mental: sdb, tol: dbTol, steps, ruler, given: { ratio: r } };
    },

    dbmw(rng) {
      if (rng() < 0.55) {
        const n = int(rng, -40, 43);
        const mental = mentalMw(n);
        const [u, scale] = powerUnit(mental);
        return { variant: 'toPower', ask: `Power in ${u}`, text: `${fdb(n)} dBm`, unit: u,
          exact: Math.pow(10, n / 10) / scale, mental: mental / scale, tol: pct, steps: dbmSteps(n),
          ruler: { db: split(n).rest, span: 10 }, given: { dbm: n, scale } };
      }
      const tens = int(rng, -4, 3);
      const odd = rng() < 0.15 ? pick(rng, [[3, 4.8, '×3 is 4.8 dB'], [6, 7.8, '6 = 2 × 3, so 3 + 4.8 = 7.8 dB']]) : null;
      const rest = odd ? odd[1] : int(rng, 0, 9);
      const base = odd ? odd[0] : LADDER[rest];
      const decade = Math.pow(10, tens);
      const mw = base * decade;
      const mental = tens * 10 + rest;
      const steps = [`${fmtPower(decade)} is ${fdb(tens * 10)} dBm`];
      if (rest !== 0) {
        steps.push(odd ? odd[2] : WHY[rest]);
        steps.push(`${fmtPower(mw)} = ${fmtPower(decade)} × ${base}, so ${plus(tens * 10, rest)} = ${fdb(mental)} dBm`);
      }
      return { variant: 'toDbm', ask: 'Power in dBm', text: fmtPower(mw), unit: 'dBm',
        exact: db10(mw), mental, tol: dbTol, steps, ruler: { db: rest, span: 10 }, given: { mw } };
    },

    swing(rng) {
      const reverse = rng() < 0.45;
      const off = pick(rng, reverse ? [6, 12, 14, 20, -6, -12, -14, -20, -26, -32, -34, -40]
        : [0, 3, 6, 10, 12, 14, 20, -3, -6, -10, -12, -14, -20, -26, -32, -34, -40]);
      const dbm = 10 + off;
      const row = off === 0 ? null : voltRow(Math.abs(off));
      const ratio = row ? row[1] : 1;
      const vpp = off >= 0 ? 2 * ratio : 2 / ratio;
      const anchor = '10 dBm in 50 Ω is 2 Vpp (1 V peak)';
      const word = off > 0 ? 'above' : 'below';
      const op = off > 0 ? '×' : '÷';
      const ruler = off === 0 ? null : { db: Math.abs(off) % 20, span: 20 };
      if (!reverse) {
        const steps = off === 0 ? [anchor] : [
          anchor,
          `${fdb(dbm)} dBm is ${Math.abs(off)} dB ${word} that. In voltage, ${row[2]}`,
          `2 Vpp ${op} ${fmt(ratio)} = ${fmtVpp(vpp)}`
        ];
        const big = vpp >= 0.9999;
        const scale = big ? 1 : 1000;
        const exact = 2 * Math.sqrt(2 * 50 * Math.pow(10, dbm / 10) / 1000) * scale;
        return { variant: 'toVpp', ask: `Swing into 50 Ω, in ${big ? 'Vpp' : 'mVpp'}`, text: `${fdb(dbm)} dBm`,
          unit: big ? 'Vpp' : 'mVpp', exact, mental: tidy(vpp * scale), tol: pct, steps, ruler, given: { dbm, scale } };
      }
      return { variant: 'toDbm', ask: 'Power into 50 Ω, in dBm', text: fmtVpp(vpp), unit: 'dBm',
        exact: db10(Math.pow(vpp / 2, 2) / 2 / 50 * 1000), mental: dbm, tol: dbTol,
        steps: [anchor, `${fmtVpp(vpp)} is 2 Vpp ${op} ${fmt(ratio)}. In voltage, ${row[2]}`,
          `10 ${off < 0 ? '−' : '+'} ${Math.abs(off)} = ${fdb(dbm)} dBm`],
        ruler, given: { vpp } };
    },

    chain(rng) {
      const rx = rng() < 0.6;
      const pin = rx ? int(rng, -90, -30) : int(rng, -25, -5);
      const chain = rx
        ? [{ name: 'Filter', db: -int(rng, 1, 3) }, { name: 'LNA', db: int(rng, 12, 22) },
           { name: 'Mixer', db: -int(rng, 5, 9) }, { name: 'VGA', db: int(rng, 6, 30) }]
        : [{ name: 'Mixer', db: -int(rng, 5, 9) }, { name: 'Driver', db: int(rng, 10, 16) },
           { name: 'PA', db: int(rng, 15, 25) }, { name: 'Switch', db: -int(rng, 1, 2) }];
      if (rng() < 0.5) chain.splice(pick(rng, [0, 3]), 1);
      const gains = chain.filter((c) => c.db > 0).map((c) => c.db);
      const losses = chain.filter((c) => c.db < 0).map((c) => -c.db);
      const sum = (a) => a.reduce((x, y) => x + y, 0);
      const net = sum(gains) - sum(losses);
      const list = (a) => (a.length > 1 ? `${a.join(' + ')} = ${sum(a)}` : `${a[0]}`);
      return { variant: rx ? 'rx' : 'tx', ask: 'Output power', text: `${fdb(pin)} dBm in`, chain, unit: 'dBm',
        exact: pin + net, mental: pin + net, tol: dbTol,
        steps: [`Gains: ${list(gains)} dB`, `Losses: ${list(losses)} dB`,
          `Net ${signed(net)} dB, so ${plus(pin, net)} = ${fdb(pin + net)} dBm`],
        given: { pin, stages: chain.map((c) => c.db) } };
    },

    combine(rng) {
      const p = int(rng, -60, 20);
      if (rng() < 0.65) {
        const [n, add, why] = pick(rng, [[2, 3, 'Doubling the power adds 3 dB'], [2, 3, 'Doubling the power adds 3 dB'],
          [3, 4.8, '×3 is 4.8 dB'], [4, 6, WHY[6]], [5, 7, WHY[7]], [8, 9, WHY[9]], [10, 10, WHY[10]],
          [16, 12, '16 = 2 × 2 × 2 × 2, so 4 × 3 = 12 dB'], [100, 20, '100 = 10 × 10, so 20 dB']]);
        return { variant: 'equal', ask: 'Total power', text: `${n} uncorrelated signals at ${fdb(p)} dBm each`, unit: 'dBm',
          exact: p + db10(n), mental: p + add, tol: dbTol,
          steps: [why, `${plus(p, add)} = ${fdb(p + add)} dBm`],
          ruler: add <= 10 ? { db: add, span: 10 } : null, given: { powers: Array(n).fill(p) } };
      }
      const [gap, add, frac] = pick(rng, [[3, 1.8, '½'], [6, 1, '¼'], [10, 0.4, '1/10']]);
      const total = { 3: '1.5', 6: '1.25', 10: '1.1' }[gap];
      return { variant: 'unequal', ask: 'Total power', text: `${fdb(p)} dBm plus ${fdb(p - gap)} dBm, uncorrelated`, unit: 'dBm',
        exact: db10(Math.pow(10, p / 10) + Math.pow(10, (p - gap) / 10)), mental: p + add, tol: fineTol,
        steps: [`${gap} dB lower is about ${frac} of the power`, `×${total} total is +${add} dB`,
          `${plus(p, add)} = ${fdb(p + add)} dBm`],
        given: { powers: [p, p - gap] } };
    },

    noise(rng) {
      const [bw, hz, add, how] = pick(rng, [
        ['100 kHz', 1e5, 50, '100 kHz = 10⁵ Hz → 50 dB'], ['200 kHz', 2e5, 53, '200 kHz = 10⁵ × 2 → 53 dB'],
        ['1 MHz', 1e6, 60, '1 MHz = 10⁶ Hz → 60 dB'], ['2 MHz', 2e6, 63, '2 MHz = 10⁶ × 2 → 63 dB'],
        ['5 MHz', 5e6, 67, '5 MHz = 10⁶ × 5 → 67 dB'], ['10 MHz', 1e7, 70, '10 MHz = 10⁷ Hz → 70 dB'],
        ['20 MHz', 2e7, 73, '20 MHz = 10⁷ × 2 → 73 dB'], ['40 MHz', 4e7, 76, '40 MHz = 10⁷ × 4 → 76 dB'],
        ['80 MHz', 8e7, 79, '80 MHz = 10⁷ × 8 → 79 dB'], ['100 MHz', 1e8, 80, '100 MHz = 10⁸ Hz → 80 dB'],
        ['160 MHz', 1.6e8, 82, '160 MHz = 10⁸ × 1.6 → 82 dB'], ['200 MHz', 2e8, 83, '200 MHz = 10⁸ × 2 → 83 dB'],
        ['400 MHz', 4e8, 86, '400 MHz = 10⁸ × 4 → 86 dB'], ['500 MHz', 5e8, 87, '500 MHz = 10⁸ × 5 → 87 dB'],
        ['1 GHz', 1e9, 90, '1 GHz = 10⁹ Hz → 90 dB'], ['2 GHz', 2e9, 93, '2 GHz = 10⁹ × 2 → 93 dB']]);
      const nf = int(rng, 2, 10);
      const floor = -174 + add + nf;
      if (rng() < 0.6) {
        return { variant: 'floor', ask: 'Input-referred noise floor', text: `${bw} bandwidth, ${nf} dB NF`, unit: 'dBm',
          exact: -174 + db10(hz) + nf, mental: floor, tol: dbTol,
          steps: [how, `−174 + ${add} + ${nf} = ${fdb(floor)} dBm`], given: { hz, nf, snr: 0 } };
      }
      const snr = int(rng, 3, 25);
      return { variant: 'sensitivity', ask: 'Sensitivity', text: `${bw} bandwidth, ${nf} dB NF, ${snr} dB SNR needed`, unit: 'dBm',
        exact: -174 + db10(hz) + nf + snr, mental: floor + snr, tol: dbTol,
        steps: [how, `Noise floor: −174 + ${add} + ${nf} = ${fdb(floor)} dBm`, `Add SNR: ${plus(floor, snr)} = ${fdb(floor + snr)} dBm`],
        given: { hz, nf, snr } };
    },

    nf(rng) {
      if (rng() < 0.6) {
        const loss = pick(rng, [0.5, 1, 1.5, 2, 2.5, 3, 4]);
        const nf = pick(rng, [1, 1.5, 2, 2.5, 3, 4, 5]);
        const part = pick(rng, ['filter', 'switch', 'cable', 'balun']);
        return { variant: 'loss', ask: 'Total noise figure', text: `${fdb(loss)} dB ${part} loss, then an LNA with ${fdb(nf)} dB NF`, unit: 'dB',
          exact: loss + nf, mental: loss + nf, tol: fineTol,
          steps: ['Loss ahead of the LNA adds directly to NF', `${fdb(loss)} + ${fdb(nf)} = ${fdb(loss + nf)} dB`],
          given: { stages: [{ nf: loss, gain: -loss }, { nf, gain: 0 }] } };
      }
      const nf1 = int(rng, 1, 3);
      const g1 = pick(rng, [10, 13, 20]);
      const nf2 = pick(rng, [7, 10, 13]);
      const f1 = mentalMw(nf1), g = mentalMw(g1), f2 = mentalMw(nf2);
      const f = f1 + (f2 - 1) / g;
      return { variant: 'second', ask: 'Total noise figure', text: `LNA: ${nf1} dB NF, ${g1} dB gain. Next stage: ${nf2} dB NF`, unit: 'dB',
        exact: db10(Math.pow(10, nf1 / 10) + (Math.pow(10, nf2 / 10) - 1) / Math.pow(10, g1 / 10)),
        mental: Math.round(db10(f) * 10) / 10, tol: dbTol,
        steps: [`As ratios: F₁ = ${f1}, F₂ = ${f2}, gain = ${g}`,
          `F = ${f1} + (${f2} − 1) ÷ ${g} = ${fmt(f)}`, `×${fmt(f)} is ${fdb(db10(f))} dB`],
        given: { stages: [{ nf: nf1, gain: g1 }, { nf: nf2, gain: 0 }] } };
    },

    ip3(rng) {
      const v = pick(rng, ['oip3', 'oip3', 'iip3', 'refer', 'im3', 'slope']);
      if (v === 'oip3' || v === 'iip3') {
        const out = v === 'oip3';
        const p = out ? int(rng, -10, 15) : int(rng, -50, -20);
        const gap = 2 * int(rng, 15, 32);
        return { variant: v, ask: out ? 'OIP3' : 'IIP3', text: `${fdb(p)} dBm per tone at the ${out ? 'output' : 'input'}, IM3 at −${gap} dBc`, unit: 'dBm',
          exact: p + gap / 2, mental: p + gap / 2, tol: dbTol,
          steps: [`Half the gap: ${gap} ÷ 2 = ${gap / 2} dB`, `${plus(p, gap / 2)} = ${fdb(p + gap / 2)} dBm`], given: { p, gap } };
      }
      if (v === 'refer') {
        const oip3 = int(rng, 5, 40), g = int(rng, 8, 30);
        return { variant: v, ask: 'IIP3', text: `OIP3 is ${signed(oip3)} dBm, gain is ${g} dB`, unit: 'dBm',
          exact: oip3 - g, mental: oip3 - g, tol: dbTol,
          steps: ['Refer to the input by subtracting gain', `${oip3} − ${g} = ${fdb(oip3 - g)} dBm`], given: { oip3, g } };
      }
      if (v === 'im3') {
        const p = int(rng, -10, 15), d = int(rng, 10, 30);
        return { variant: v, ask: 'IM3 level in dBc', text: `OIP3 is ${signed(p + d)} dBm, output is ${fdb(p)} dBm per tone`, unit: 'dBc',
          exact: -2 * d, mental: -2 * d, tol: dbTol,
          steps: [`Tones sit ${d} dB below OIP3`, `The gap is twice that: −2 × ${d} = −${2 * d} dBc`], given: { p, oip3: p + d } };
      }
      const x = pick(rng, [1, 2, 3, 4, 5, 6, 10]);
      const product = rng() < 0.5;
      const k = product ? 3 : 2;
      return { variant: v, ask: product ? 'Drop in the IM3 product, in dB' : 'Improvement in IM3 dBc, in dB', text: `Both input tones go down ${x} dB`, unit: 'dB',
        exact: k * x, mental: k * x, tol: dbTol,
        steps: product ? ['Third-order products move 3 dB per dB', `3 × ${x} = ${3 * x} dB`]
          : ['The product drops 3 dB per dB and the tone drops 1, so the gap opens 2 dB per dB', `2 × ${x} = ${2 * x} dB`],
        given: { x, k } };
    },

    pa(rng) {
      const v = pick(rng, ['dc', 'dc', 'backoff', 'eff']);
      if (v === 'backoff') {
        const psat = int(rng, 24, 36), bo = int(rng, 5, 11);
        const avg = psat - bo;
        const mental = mentalMw(avg);
        const [u, scale] = powerUnit(mental);
        return { variant: v, ask: `Average output in ${u}`, text: `Psat is ${psat} dBm, backed off ${bo} dB`, unit: u,
          exact: Math.pow(10, avg / 10) / scale, mental: mental / scale, tol: pct,
          steps: [`${psat} − ${bo} = ${avg} dBm`].concat(dbmSteps(avg)),
          ruler: { db: split(avg).rest, span: 10 }, given: { avg, scale } };
      }
      const pout = pick(rng, [10, 13, 16, 17, 20, 23, 24, 26, 27, 30, 33]);
      const eff = pick(rng, [10, 20, 25, 40, 50]);
      const mw = mentalMw(pout);
      const dc = mw / (eff / 100);
      if (v === 'dc') {
        const [u, scale] = powerUnit(dc);
        return { variant: v, ask: `DC power in ${u}`, text: `${pout} dBm output at ${eff}% efficiency`, unit: u,
          exact: Math.pow(10, pout / 10) / (eff / 100) / scale, mental: dc / scale, tol: pct,
          steps: [`${pout} dBm is ${fmtPower(mw)}`, `${fmtPower(mw)} ÷ ${eff / 100} = ${fmtPower(dc)}`],
          ruler: { db: split(pout).rest, span: 10 }, given: { pout, eff, scale } };
      }
      return { variant: v, ask: 'Efficiency in %', text: `${pout} dBm output from ${fmtPower(dc)} DC`, unit: '%',
        exact: 100 * Math.pow(10, pout / 10) / dc, mental: eff, tol: pct,
        steps: [`${pout} dBm is ${fmtPower(mw)}`, `${fmtPower(mw)} ÷ ${fmtPower(dc)} = ${eff}%`],
        ruler: { db: split(pout).rest, span: 10 }, given: { pout, dc } };
    },

    evm(rng) {
      // [dB, percent, anchor dB, anchor percent, dB from the anchor, matching ratio]
      const [db, p, aDb, aPct, step, ratio] = pick(rng, [
        [-20, 10, -20, 10, 0, 1], [-22, 8, -40, 1, 18, 8], [-26, 5, -20, 10, -6, 2], [-28, 4, -40, 1, 12, 4],
        [-30, 3.2, -20, 10, -10, 3.2], [-32, 2.5, -20, 10, -12, 4], [-34, 2, -40, 1, 6, 2], [-40, 1, -40, 1, 0, 1],
        [-46, 0.5, -40, 1, -6, 2]]);
      const op = step > 0 ? '×' : '÷';
      const about = ratio === 3.2 ? '≈' : '=';
      const size = Math.abs(step);
      const anchor = 'Anchors: −20 dB is 10% and −40 dB is 1%';
      const ruler = step ? { db: size, span: 20 } : null;
      if (rng() < 0.5) {
        const steps = step ? [anchor, `${fdb(db)} dB is ${size} dB ${step > 0 ? 'above' : 'below'} ${fdb(aDb)} dB, and ${size} dB is ${op}${ratio} in voltage`, `${aPct}% ${op} ${ratio} ${about} ${fmt(p)}%`] : [anchor];
        return { variant: 'toPct', ask: 'EVM in %', text: `${fdb(db)} dB`, unit: '%', exact: 100 * Math.pow(10, db / 20), mental: p, tol: pct, steps, ruler, given: { db } };
      }
      const steps = step ? [anchor, `${fmt(p)}% ${about} ${aPct}% ${op} ${ratio}, and ${op}${ratio} in voltage is ${fdb(step)} dB`, `${plus(aDb, step)} = ${fdb(db)} dB`] : [anchor];
      return { variant: 'toDb', ask: 'EVM in dB', text: `${fmt(p)}%`, unit: 'dB', exact: db20(p / 100), mental: db, tol: dbTol, steps, ruler, given: { p } };
    },

    rl(rng) {
      const v = pick(rng, ['reflected', 'reflected', 'gamma', 'vswr', 'mismatch']);
      if (v === 'reflected') {
        const n = pick(rng, [3, 6, 7, 10, 13, 15, 17, 20]);
        const s = split(n);
        const times = s.ratio * s.decade;
        const p = tidy(100 / times, 2);
        return { variant: v, ask: 'Power reflected, in %', text: `${n} dB return loss`, unit: '%',
          exact: 100 * Math.pow(10, -n / 10), mental: p, tol: pct,
          steps: (s.rest === 0 ? [] : [WHY[s.rest]]).concat(`${n} dB is ×${fmt(times)} in power, so 1 ÷ ${fmt(times)} = ${fmt(p)}% comes back`),
          ruler: { db: s.rest, span: 10 }, given: { n } };
      }
      if (v === 'gamma') {
        const n = pick(rng, [6, 10, 12, 14, 20, 26]);
        const row = voltRow(n);
        const g = tidy(1 / row[1], 2);
        return { variant: v, ask: '|Γ|', text: `${n} dB return loss`, unit: '', exact: Math.pow(10, -n / 20), mental: g, tol: pct,
          steps: [`|Γ| is a voltage ratio. ${row[2]}`, `1 ÷ ${fmt(row[1])} = ${fmt(g)}`], ruler: { db: n % 20, span: 20 }, given: { n } };
      }
      if (v === 'vswr') {
        const [s, n, how] = pick(rng, [[3, 6, '|Γ| = 2 ÷ 4 = 0.5'], [2, 9.5, '|Γ| = 1 ÷ 3'], [1.5, 14, '|Γ| = 0.5 ÷ 2.5 = 0.2'], [1.2, 21, '|Γ| = 0.2 ÷ 2.2 ≈ 0.09']]);
        return { variant: v, ask: 'Return loss in dB', text: `${s}:1 VSWR`, unit: 'dB', exact: -db20((s - 1) / (s + 1)), mental: n, tol: dbTol,
          steps: [`|Γ| = (VSWR − 1) ÷ (VSWR + 1), so ${how}`, `−20·log |Γ| ≈ ${fdb(n)} dB`], given: { s } };
      }
      const [n, loss, how] = pick(rng, [[3, 3, '3 dB reflects 50%, so 50% gets through'], [6, 1.25, '6 dB reflects 25%, so 75% gets through'], [10, 0.5, '10 dB reflects 10%, so 90% gets through']]);
      const through = { 3: '0.5', 6: '0.75', 10: '0.9' }[n];
      return { variant: v, ask: 'Mismatch loss in dB', text: `${n} dB return loss`, unit: 'dB', exact: -db10(1 - Math.pow(10, -n / 10)), mental: loss, tol: fineTol,
        steps: [how, `×${through} is about ${loss} dB of loss`], given: { n } };
    },

    pn(rng) {
      if (rng() < 0.65) {
        const [n, add] = pick(rng, [[2, 6], [4, 12], [5, 14], [8, 18], [10, 20], [20, 26], [40, 32], [50, 34], [100, 40], [200, 46]]);
        const mult = n > 10 || rng() < 0.65;
        const p = mult ? int(rng, -165, -140) : int(rng, -130, -100);
        const out = mult ? p + add : p - add;
        const why = voltRow(add)[2];
        return { variant: mult ? 'multiply' : 'divide', ask: 'Output phase noise, same offset', text: `${fdb(p)} dBc/Hz, frequency ${mult ? 'multiplied' : 'divided'} by ${n}`, unit: 'dBc/Hz',
          exact: p + (mult ? 1 : -1) * db20(n), mental: out, tol: dbTol,
          steps: [`20·log ${n} = ${add} dB (${why})`, `${plus(p, mult ? add : -add)} = ${fdb(out)} dBc/Hz`],
          ruler: { db: add % 20, span: 20 }, given: { p, n: mult ? n : 1 / n } };
      }
      const [a, b, k, d] = pick(rng, [['1 MHz', '10 MHz', 10, 20], ['100 kHz', '1 MHz', 10, 20], ['1 MHz', '2 MHz', 2, 6], ['1 MHz', '4 MHz', 4, 12], ['1 MHz', '5 MHz', 5, 14], ['100 kHz', '10 MHz', 100, 40]]);
      const p = int(rng, -115, -85);
      return { variant: 'offset', ask: `Phase noise at ${b} offset`, text: `VCO is ${fdb(p)} dBc/Hz at ${a}, falling 20 dB/decade`, unit: 'dBc/Hz',
        exact: p - db20(k), mental: p - d, tol: dbTol,
        steps: [`${b} is ${k}× the offset: 20·log ${k} = ${d} dB`, `${plus(p, -d)} = ${fdb(p - d)} dBc/Hz`], given: { p, n: 1 / k } };
    },

    reactance(rng) {
      const v = pick(rng, ['cap', 'cap', 'ind', 'ind', 'res']);
      const f = pick(rng, [1, 2, 4, 5, 10, 20, 40]);
      if (v === 'cap') {
        const c = pick(rng, [0.05, 0.1, 0.2, 0.5, 1, 2, 5]);
        const x = tidy(c * f), z = tidy(160 / x);
        return { variant: v, ask: 'Reactance in Ω', text: `${fmtC(c)} at ${f} GHz`, unit: 'Ω', exact: 1e3 / (2 * Math.PI * f * c), mental: z, tol: pct,
          steps: ['1 pF at 1 GHz is about 160 Ω, and it falls with C and f', `${fmt(c)} pF × ${f} GHz = ${fmt(x)}, so 160 ÷ ${fmt(x)} = ${fmt(z)} Ω`], given: { c, f } };
      }
      if (v === 'ind') {
        const l = pick(rng, [0.05, 0.1, 0.2, 0.5, 1, 2, 5]);
        const x = tidy(l * f), z = tidy(6.3 * x);
        return { variant: v, ask: 'Reactance in Ω', text: `${fmtL(l)} at ${f} GHz`, unit: 'Ω', exact: 2 * Math.PI * f * l, mental: z, tol: pct,
          steps: ['1 nH at 1 GHz is about 6.3 Ω, and it rises with L and f', `${fmt(l)} nH × ${f} GHz = ${fmt(x)}, so 6.3 × ${fmt(x)} = ${fmt(z)} Ω`], given: { l, f } };
      }
      const [l, c, root] = pick(rng, [[1, 1, 1], [0.5, 0.5, 0.5], [0.1, 0.1, 0.1], [0.2, 0.2, 0.2], [1, 0.25, 0.5], [2, 0.5, 1], [0.1, 0.4, 0.2], [0.25, 0.25, 0.25], [2, 2, 2]]);
      const res = tidy(5 / root);
      return { variant: v, ask: 'Resonant frequency in GHz', text: `${fmtL(l)} with ${fmtC(c)}`, unit: 'GHz', exact: 1e3 / (2 * Math.PI * Math.sqrt(l * c * 1e3)), mental: res, tol: pct,
        steps: ['1 nH with 1 pF resonates at about 5 GHz', `√(${fmt(l)} nH × ${fmt(c)} pF) = ${fmt(root)}, so 5 ÷ ${fmt(root)} = ${fmt(res)} GHz`], given: { l, c } };
    },

    rc(rng) {
      let r, c, tau;
      do {
        r = pick(rng, [50, 100, 200, 500, 1000, 2000, 5000, 10000]);
        c = pick(rng, [10, 20, 50, 100, 200, 500, 1000, 2000]);
        tau = (r / 1000) * c;
      } while (tau < 1.5 || tau > 10000);
      const ghz = 160 / tau;
      const big = ghz >= 1;
      const scale = big ? 1 : 1000;
      const shown = tidy(ghz * scale);
      return { variant: 'bw', ask: `RC bandwidth in ${big ? 'GHz' : 'MHz'}`, text: `${fmtR(r)} and ${fmtC(c / 1000)}`, unit: big ? 'GHz' : 'MHz',
        exact: 1e3 / (2 * Math.PI * tau) * scale, mental: shown, tol: pct,
        steps: ['1 kΩ × 1 fF = 1 ps, and bandwidth in GHz is about 160 ÷ τ in ps',
          `τ = ${fmt(r / 1000)} kΩ × ${fmt(c)} fF = ${fmt(tau)} ps`,
          `160 ÷ ${fmt(tau)} = ${fmt(ghz)} GHz${big ? '' : `, or ${fmt(shown)} MHz`}`], given: { r, c, scale } };
    },

    eirp(rng) {
      const [n, add, how] = pick(rng, [[4, 12, '4 doubles twice: 2 × 6'], [8, 18, '8 doubles three times: 3 × 6'], [16, 24, '16 doubles four times: 4 × 6'], [32, 30, '32 doubles five times: 5 × 6'],
        [64, 36, '64 doubles six times: 6 × 6'], [100, 40, '100 is two decades: 2 × 20'], [128, 42, '128 doubles seven times: 7 × 6'], [256, 48, '256 doubles eight times: 8 × 6']]);
      const p = int(rng, -2, 16), g = int(rng, 3, 6);
      const out = p + g + add;
      return { variant: 'eirp', ask: 'EIRP', text: `${n} elements, ${fdb(p)} dBm and ${g} dBi each`, unit: 'dBm', exact: p + g + db20(n), mental: out, tol: dbTol,
        steps: [`20·log ${n}: ${how} = ${add} dB`, `${fdb(p)} + ${g} + ${add} = ${fdb(out)} dBm`], given: { n, p, g } };
    }
  };

  function make(topicId, rng) {
    const q = GEN[topicId](rng || Math.random);
    q.topic = topicId;
    q.key = `${topicId}|${q.ask}|${q.text}|${q.chain ? q.chain.map((c) => c.db).join() : ''}`;
    return q;
  }

  // ---------- Grading ----------

  function parse(input) {
    const s = String(input).trim().replace(/−/g, '-').replace(',', '.');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    return Number(s);
  }

  // Close to either the true value or the head-math value counts, so rounding never costs a point.
  function check(q, input) {
    const x = typeof input === 'number' ? input : parse(input);
    if (x === null || !isFinite(x)) return false;
    return [q.exact, q.mental].some((t) => {
      const room = q.tol.type === 'abs' ? q.tol.v : Math.abs(t) * q.tol.v;
      return Math.abs(x - t) <= room + 1e-9;
    });
  }

  function answerText(q, value) {
    const v = value === undefined ? q.mental : value;
    const n = q.tol.type === 'abs' ? fmt(v, 5) : fmt(v);
    return `${q.prefix || ''}${n}${q.unit === '%' ? '%' : q.unit ? ' ' + q.unit : ''}`;
  }

  // The true value, only when it differs enough from the head-math answer to be worth showing.
  function exactText(q) {
    const abs = q.tol.type === 'abs';
    const gap = Math.abs(q.exact - q.mental) / (abs ? 1 : Math.abs(q.exact));
    if (gap < 0.1 * q.tol.v) return '';
    return answerText(q, abs ? Math.round(q.exact * 100) / 100 : tidy(q.exact));
  }

  const tolText = (q) => (q.tol.type === 'abs' ? `Within ${q.tol.v} dB counts` : `Within ${q.tol.v * 100}% counts`);

  // ---------- Choosing what to ask next ----------

  // 1 for a topic you know well, up to 5 for one you miss or answer slowly. Unseen topics sit in between.
  function weight(topic, stat) {
    if (!stat || !stat.n) return 2.5;
    const miss = 1 - stat.acc;
    const slow = stat.time ? Math.min(2, Math.max(0, stat.time / topic.par - 1)) : 0;
    return 1 + 2 * miss + slow;
  }

  function pickTopic(ids, stats, rng) {
    const r = rng || Math.random;
    const list = TOPICS.filter((t) => ids.includes(t.id));
    const w = list.map((t) => weight(t, stats && stats[t.id]));
    let x = r() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) {
      x -= w[i];
      if (x < 0) return list[i].id;
    }
    return list[list.length - 1].id;
  }

  // Running averages, weighted to recent answers.
  function updateStat(stat, correct, seconds) {
    const s = stat || { n: 0, acc: 0, time: 0 };
    const k = Math.max(0.15, 1 / (s.n + 1));
    const next = Object.assign({}, s, { n: s.n + 1, right: (s.right || 0) + (correct ? 1 : 0), acc: s.acc + k * ((correct ? 1 : 0) - s.acc) });
    if (correct) next.time = s.time ? s.time + 0.25 * (seconds - s.time) : seconds;
    return next;
  }

  return { LADDER, WHY, GROUPS, TOPICS, make, parse, check, answerText, exactText, tolText, fmt, weight, pickTopic, updateStat };
});
