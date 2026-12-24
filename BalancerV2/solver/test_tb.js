// Checks for tb.js: node test_tb.js
const fs = require('fs'), path = require('path'), M = require('./mv2.js'), T = require('./tb.js');
let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log('FAIL ' + m); } };
const near = (a, b, t) => Math.abs(a - b) <= t;
const P = f => new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'profiles', f)));
let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gs = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const cfg = T.defaultConfig(), use = { pl: true, tab: true, wt: true };

// Convention: the model's first prediction equals mv2.js predict() for the published coefficients.
{ const fit = T.fit(cfg, [{ baseline: true, move: T.zeroMove(cfg), data: { GND: { lat: [0.5, 100] } } }]);
  cfg.blades.forEach((b, i) => { const mv = T.zeroMove(cfg); mv.wt[i] = 60; const p = T.predict(cfg, fit, mv)[0], q = M.predict({ level: 0.5, phase: 100, sens: 500, tach: 90 }, 60, b.angle);
    ok(near(p.level, q.level, 1e-3) && near(p.phase, q.phase, 0.1), 'matches mv2 predict at ' + b.name); }); }

// Simulated aircraft whose true effects differ from the starting values.
function plant() {
  const c = {}; cfg.regimes.forEach(r => { c[r.name] = {};
    ['lat', 'vert'].forEach(k => { c[r.name][k] = { v: [0.05 * gs(), 0.05 * gs()] }; T.CTRLS.forEach(u => { const s = r.seed[k][u], a = T.seedVec(s); c[r.name][k][u] = [a[0] + s.sd * gs(), a[1] + s.sd * gs()]; }); });
    const h = cfg.blades.map(() => 0.05 * gs()), m = h.reduce((a, b) => a + b) / 4; c[r.name].track = { h: h.map(x => x - m) };
    T.CTRLS.forEach(u => { const s = r.seed.track[u]; c[r.name].track[u] = s.gain + s.sd * gs(); }); });
  const self = { c,
    apply(mv) { cfg.regimes.forEach(r => { ['lat', 'vert'].forEach(k => { const x = c[r.name][k]; T.CTRLS.forEach(u => mv[u].forEach((a, i) => { const t = -cfg.blades[i].angle * Math.PI / 180, cr = Math.cos(t), ci = Math.sin(t); x.v[0] += a * (x[u][0] * cr - x[u][1] * ci); x.v[1] += a * (x[u][0] * ci + x[u][1] * cr); })); });
      const t = c[r.name].track; T.CTRLS.forEach(u => { const m = mv[u].reduce((a, b) => a + b) / 4; mv[u].forEach((a, i) => { t.h[i] += t[u] * (a - m); }); }); }); },
    read(noise) { const d = {}; cfg.regimes.forEach(r => { const e = {}; ['lat', 'vert'].forEach(k => { const x = c[r.name][k].v[0] + noise * gs(), y = c[r.name][k].v[1] + noise * gs(); e[k] = [Math.hypot(x, y), M.mod360(Math.atan2(y, x) * 180 / Math.PI)]; }); e.track = c[r.name].track.h.map(h => h + noise * gs()); d[r.name] = e; }); return d; },
    worst() { let v = 0, t = 0; cfg.regimes.forEach(r => { ['lat', 'vert'].forEach(k => { v = Math.max(v, Math.hypot(...c[r.name][k].v)); }); t = Math.max(t, Math.max(...c[r.name].track.h) - Math.min(...c[r.name].track.h)); }); return [v, t]; } };
  // the fault is hidden misadjusted hardware plus a small part no adjustment can remove
  self.apply({ pl: cfg.blades.map(() => Math.round(2 * gs())), tab: cfg.blades.map(() => 1.5 * gs()), wt: cfg.blades.map(() => 60 * gs()) });
  return self;
}
const add = (a, b) => T.CTRLS.reduce((o, c) => { o[c] = a[c].map((x, i) => x + b[c][i]); return o; }, {});
{ const err = [], gain = []; let better = 0, runs = 25, t0 = Date.now(), opts = 0;
  for (let q = 0; q < runs; q++) {
    const pl = plant(); let inst = T.zeroMove(cfg); const log = [{ baseline: true, move: T.zeroMove(cfg), data: pl.read(0.02) }];
    const start = pl.worst();
    for (let k = 0; k < 5; k++) { const fit = T.fit(cfg, log), b = T.optimize(cfg, fit, inst, use); opts++;
      ok(b.cost <= T.cost(cfg, fit, T.zeroMove(cfg)) + 1e-9, 'never proposes something worse than doing nothing');
      ok(!T.checkMove(cfg, inst, b.move).some(w => !/net change/.test(w)), 'move obeys limits: ' + T.checkMove(cfg, inst, b.move));
      pl.apply(b.move); inst = add(inst, b.move); log.push({ move: b.move, data: pl.read(0.02) });
      const s = T.fit(cfg, log).score.filter(x => x.flight === k + 1 && x.kind !== 'track'); (err[k] = err[k] || []).push(...s.map(x => Math.hypot(x.pred[0] - x.actual[0], x.pred[1] - x.actual[1]))); }
    const end = pl.worst(); if (end[0] < start[0] && end[1] < start[1]) better++; gain.push([start, end]);
  }
  const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1], e = err.map(a => med(a));
  console.log('simulated: median vibration prediction error by move', e.map(x => x.toFixed(3)).join(' '), 'IPS; worst channel median', med(gain.map(g => g[0][0])).toFixed(2), '->', med(gain.map(g => g[1][0])).toFixed(2), 'IPS; worst spread', med(gain.map(g => g[0][1])).toFixed(2), '->', med(gain.map(g => g[1][1])).toFixed(2), 'in;', ((Date.now() - t0) / opts).toFixed(0), 'ms per step');
  ok(e[4] < e[0], 'predictions improve with moves'); ok(better >= runs * 0.8, 'both vibration and track improve: ' + better + '/' + runs); }

// The precomputed cost is the same number as adding it up channel by channel.
{ const fit = T.fit(cfg, [{ baseline: true, data: plant().read(0.02) }]), L = cfg.limits;
  const tabs = [0, 1, 2, 3].flatMap(i => [1.5, -1.5].map(x => [0, 1, 2, 3].map(k => (k === i ? x : 0)))), mk = tab => ({ pl: [1, -1, 0, 0], tab, wt: [40, 25, 0, 0] });
  const legal = tabs.filter(t => !T.tabWidens(cfg, fit, mk(t)).length), barred = tabs.filter(t => T.tabWidens(cfg, fit, mk(t)).length);
  ok(legal.length && barred.length && barred.every(t => T.cost(cfg, fit, mk(t)) === Infinity), 'moves that widen the split are refused outright: ' + barred.length + ' of 8');
  const mv = mk(legal[0]); let J = 0;
  T.predict(cfg, T.costFit(fit), mv).forEach(p => { const e = p.mean.reduce((t, m, i) => t + m * m + p.var[i], 0); J += p.weight * (p.kind === 'track' ? 2 * e / L.track ** 2 + 4 * Math.max(0, p.spread / L.track - 1) ** 2 : e / L.vib ** 2 + 4 * Math.max(0, p.level / L.vib - 1) ** 2); });
  T.CTRLS.forEach(c => mv[c].forEach(x => { if (x) J += (c === 'wt' && x > 0 ? 0.04 : 0.03) + 0.1 * (x / { pl: 4, tab: 8, wt: 800 }[c]) ** 2; }));
  [['pl', 4], ['tab', 8]].forEach(([c, m]) => { J += 4 * (mv[c].reduce((x, y) => x + y, 0) / 4 / m) ** 2; }); // all blades together: autorotation RPM
  ok(near(J, T.cost(cfg, fit, mv), 1e-6 * J), 'compiled cost matches direct sum: ' + J + ' ' + T.cost(cfg, fit, mv)); }

// Fewest changes: each rung obeys its count, never gets worse, and matches trying every set.
{ const inst = T.zeroMove(cfg); inst.wt = [30, 0, 0, 0];
  for (let q = 0; q < 6; q++) {
    const fit = T.fit(cfg, [{ baseline: true, data: plant().read(0.02) }]), L = T.ladder(cfg, fit, inst, use, 4), full = T.optimize(cfg, fit, inst, use);
    ok(L.every((l, k) => T.count(l.move) <= k && (!k || l.cost <= L[k - 1].cost + 1e-9) && near(l.cost, T.cost(cfg, fit, l.move), 1e-9)), 'ladder counts and order');
    ok(L.every(l => !T.checkMove(cfg, inst, l.move).some(w => !/net change/.test(w))), 'ladder obeys limits');
    let one = Infinity; T.CTRLS.forEach(c => cfg.blades.forEach((_, i) => { const k = cfg.ctrl[c], hi = c === 'pl' ? k.maxMove : k.max; for (let x = c === 'wt' ? -inst.wt[i] : -hi; x <= hi - (c === 'wt' ? inst.wt[i] : 0); x += k.step) { const mv = T.zeroMove(cfg); mv[c][i] = x; if (!T.checkMove(cfg, inst, mv).some(w => !/net change/.test(w))) one = Math.min(one, T.cost(cfg, fit, mv)); } }));
    ok(near(L[1].cost, one, 1e-6), 'best single change is the true best: ' + L[1].cost + ' ' + one);
    const p = T.pickFewest(cfg, fit, L, full); ok(p === -1 || T.count(L[p].move) <= T.count(full.move), 'pick is no more work than the full move'); } }
{ const fit = T.fit(cfg, [{ baseline: true, data: { HOV: { lat: [0.15, 10] } } }]), L = T.ladder(cfg, fit, T.zeroMove(cfg), use, 4);
  ok(T.pickFewest(cfg, fit, L, T.optimize(cfg, fit, T.zeroMove(cfg), use)) === 0, 'within limits means no change'); ok(!T.inFlight(fit), 'hover is not forward flight'); }
{ const mv = T.zeroMove(cfg); mv.pl[1] = 1; mv.tab[1] = -1; mv.tab[2] = -1; ok(T.opposed(cfg, mv).map(b => b.name).join() === 'BLD A', 'opposing tab and pitch link found'); }
{ const now = [{ kind: 'track', regime: 'GND 20%', mean: [0, 0.1, 0, -0.1] }, { kind: 'track', regime: 'HOV', mean: [0, 0, 0.1, -0.1] }]; ok(near(T.trackShift(now, 'GND 20%', 'HOV')[1], -0.1, 1e-9) && T.trackShift(now, 'GND', 'HOV') === null, 'blade shift ground to hover'); }

// Track matters: with balance already good and one blade high, it still proposes a track move.
{ const data = {}; cfg.regimes.forEach(r => { data[r.name] = { vert: [0.05, 10], track: [0.7, 0, 0, 0] }; });
  const fit = T.fit(cfg, [{ baseline: true, data }]), b = T.optimize(cfg, fit, T.zeroMove(cfg), use);
  ok(b.move.pl[0] < 0, 'high TARGET blade is brought down by shortening its pitch link'); }
// Manual charts: which way each adjustment pushes, read off the figures.
{ const go = (reg, kind, c, i, lv, ph) => { const fit = T.fit(cfg, [{ baseline: true, data: { [reg]: { [kind]: [lv, ph] } } }]), mv = T.zeroMove(cfg); mv[c][i] = { wt: 250, pl: 5, tab: 5 }[c]; return T.predict(cfg, fit, mv).find(p => p.kind === kind).level; };
  ok(near(go('GND', 'lat', 'wt', 0, 0.5, 90), 0, 0.01), 'ground chart: 250 g on TARGET cancels 0.5 IPS at 3 o\'clock'); ok(near(go('GND', 'lat', 'wt', 1, 0.5, 0), 0, 0.01), 'ground chart: A blade cancels 12 o\'clock');
  ok(near(go('HOV', 'vert', 'pl', 0, 0.5, 198), 0, 0.03), 'hover chart: TARGET up cancels the bottom of the chart'); ok(near(go('80KT', 'vert', 'tab', 1, 0.5, 38), 0, 0.03), 'level chart: A tab up cancels the right of the chart'); }
// Fig. 3 read by eye where its lines cross printed grid lines, and the edges of the chart.
{ const k = (t, p, w) => T.autoTarget(t, p, w).nr;
  ok(near(k(50, 0, 2000), 99.6, 0.3), 'hot end of the sea level line meets 2000 kg just under 100%');
  ok(!T.autoTarget(50, 0, 2000).why && T.autoTarget(41, 5000, 2600).why && T.autoTarget(-41, 0, 2600).why && T.autoTarget(15, 10001, 2600).why && T.autoTarget(15, 0, 1999).why && T.autoTarget(15, 0, 3201).why && T.autoTarget(-39, 0, 3100).why && T.autoTarget(30, 9000, 3000).why && T.autoTarget(NaN, 0, 2600).why, 'nothing is read off the chart');
  { const m = T.autoTarget(0, 3000, 3000).maxKg; ok(near(k(0, 3000, m), 110, 0.06) && T.autoTarget(20, 10000, 3000).maxKg === null, 'heaviest weight on the chart: ' + m); }
  ok(k(20, 2000, 2200) > k(10, 2000, 2200) && k(20, 3000, 2200) > k(20, 2000, 2200) && k(20, 2000, 2300) > k(20, 2000, 2200), 'hotter, higher and heavier all turn faster'); }
// Autorotation: overspeed lengthens all links, 1.5 marks per 1%.
ok(T.autoAdjust(cfg, 100, 104) === 6 && T.autoAdjust(cfg, 100, 97) === -4.5 && T.autoAdjust(cfg, 100, 102) === 0, 'autorotation correction');
{ const mv = T.zeroMove(cfg); mv.pl = [3, 3, 3, 3]; ok(near(T.rpmShift(cfg, mv), -2, 1e-9), 'lengthening slows the rotor'); }
// Real profile (bars measured off MicroVib photos, 07/26/2024, inches): in track in hover, blade 3
// climbs and 4 dives with speed. That is tab work; pitch links would spoil the hover.
{ const fit = T.fit(cfg, [{ baseline: true, data: { HOV: { track: [0.19, -0.19, -0.17, 0.17] }, '80KT': { track: [0.01, -0.12, 0.66, -0.55] }, '140KT': { track: [0.05, -0.35, 1.12, -0.82] } } }]), z = T.zeroMove(cfg);
  const L = T.ladder(cfg, fit, z, use, 4), full = T.optimize(cfg, fit, z, use), k = T.pickFewest(cfg, fit, L, full), m = k < 0 ? full.move : L[k].move, p = T.predict(cfg, fit, m);
  console.log('photo profile move', JSON.stringify(m), p.map(x => x.regime + ' ' + x.spread.toFixed(2)).join(', '));
  ok(m.tab[2] < 0 && m.tab[3] > 0 && m.pl.every(x => !x), 'speed-dependent split is corrected with tabs'); ok(p[0].spread < cfg.limits.track, 'hover track is left good'); }
// Tabs never open the blades up to chase IPS, whatever phase the vibration has.
{ const z = T.zeroMove(cfg), h = { HOV: [0.19, -0.19, -0.17, 0.17], '80KT': [0.01, 0.4, 0, -0.41], '140KT': [0.02, 0.6, 0, -0.62] }; let free = 0, moved = 0;
  for (let ph = 0; ph < 360; ph += 30) {
    const data = { HOV: { track: h.HOV }, '80KT': { track: h['80KT'], vert: [0.4, ph] }, '140KT': { track: h['140KT'], vert: [0.6, ph] } };
    const fit = T.fit(cfg, [{ baseline: true, data }]), all = [...T.ladder(cfg, fit, z, use, 4), T.optimize(cfg, fit, z, use)];
    ok(all.every(l => !T.tabWidens(cfg, fit, l.move).length && isFinite(l.cost)), 'no tab move widens the split, phase ' + ph);
    ok(all.every(l => l.move.tab[1] - l.move.tab[3] <= 1e-9), 'A high and C low are never driven further apart, phase ' + ph);
    const noT = JSON.parse(JSON.stringify(data)); Object.values(noT).forEach(d => { delete d.track; }); const f2 = T.fit(cfg, [{ baseline: true, data: noT }]), b = T.optimize(cfg, f2, z, use).move;
    if (b.tab[1] - b.tab[3] > 0.5) free++; if (all[5].move.tab.some(x => x)) moved++; }
  ok(free > 0 && moved > 0, 'IPS alone would have chosen such a move at ' + free + ' of 12 phases');
  // chart agreement: 0.5 IPS that A up 5 deg cancels reads as about +5 on the A/C pair
  const p = T.tabPairs(cfg, T.fit(cfg, [{ baseline: true, data: { '80KT': { vert: [0.5, 38], track: h['80KT'] } } }])); ok(near(p[1].ips, 4.95, 0.1) && near(p[0].ips, 0, 0.1) && near(p[1].gap, 0.81, 0.01), 'polar chart pair amounts'); }
// Deleting a flight whose move was made leaves the model exactly as if it had never been measured.
{ const mk = w => { const m = T.zeroMove(cfg); m.wt[0] = w; return m; }, fl = (w, l, p, b) => ({ baseline: !!b, move: mk(w), data: { GND: { lat: [l, p] } } }), ac = () => ({ start: mk(10), flights: [fl(0, 0.6, 200, 1), fl(100, 0.4, 190), fl(50, 0.3, 180)], draft: { move: mk(0), data: {}, baseline: false } });
  const sum = a => a.start.wt[0] + a.flights.reduce((t, x) => t + x.move.wt[0], 0) + a.draft.move.wt[0], x = fit => fit.channels.find(c => c.have).x;
  const a = ac(); T.removeFlight(cfg, a, 1, true); ok(a.flights[1].move.wt[0] === 150 && sum(a) === 160 && !a.flights[1].baseline, 'middle flight: move carried');
  ok(x(T.fit(cfg, a.flights)).every((v, i) => v === x(T.fit(cfg, [fl(0, 0.6, 200, 1), fl(150, 0.3, 180)]))[i]), 'middle flight: learning matches the true move');
  const b = ac(); T.removeFlight(cfg, b, 1, false); ok(b.flights[1].move.wt[0] === 50 && sum(b) === 60, 'middle flight: move never made');
  const c = ac(); T.removeFlight(cfg, c, 0, true); ok(c.flights[0].baseline && c.flights[0].move.wt[0] === 0 && c.start.wt[0] === 110 && sum(c) === 160, 'starting point: next takes over, totals kept');
  const e = ac(); T.removeFlight(cfg, e, 2, true); ok(e.draft.move.wt[0] === 50 && sum(e) === 160, 'last flight: move goes to the one being entered');
  const g = ac(); g.flights[2].baseline = true; g.flights[2].move = mk(0); T.removeFlight(cfg, g, 1, true); ok(sum(g) === 110 && g.flights[1].move.wt[0] === 0, 'before a later starting point: move stays installed'); }
// Ground runs only, blades 1 in apart: the manual's first step is track with pitch links.
for (const ph of [0, 90, 180, 270]) { const f = T.fit(cfg, [{ baseline: true, data: { GND: { lat: [0.6, ph], vert: [0.3, 60], track: [0, 0.5, 0, -0.5] }, 'GND 20%': { lat: [0.11, ph], vert: [0.3, 60] } } }]), z = T.zeroMove(cfg), L = T.ladder(cfg, f, z, use, 4), full = T.optimize(cfg, f, z, use), k = T.pickFewest(cfg, f, L, full), m = k < 0 ? full.move : L[k].move;
  const s = T.predict(cfg, f, m).find(p => p.kind === 'track').spread; console.log('ground split, lateral phase', ph, JSON.stringify(m), s.toFixed(2)); ok(m.pl[1] < 0 && m.pl[3] > 0 && s < cfg.limits.track, 'ground split is closed with pitch links, phase ' + ph); }
// Tail rotor. Geometry as seen from the left side: clockwise rotation, numbers counterclockwise.
{ const TL = T.tail, M2 = M, z = TL.zero(), at = (i, g) => { const u = TL.zero(); u[i] = g; return u; }, idx = (k, a) => TL.stations.findIndex(s => s.kind === k && s.angle === a);
  ok(TL.clock(0) === 12 && TL.clock(90) === 9 && TL.clock(180) === 6 && TL.clock(270) === 3 && TL.clock(30) === 11, 'standing at the rotor 90 is at 9 o\'clock');
  // Clockwise rotation leads towards 3 o'clock at the top and 9 at the bottom, so the heads must too.
  ok(TL.stations.filter(s => s.kind === 'bolt').every(s => { const x = -Math.sin(s.angle * Math.PI / 180), up = s.blade === 0; return (s.end === 'head') === (up ? x > 0 : x < 0); }), 'bolt heads sit on the leading edge of both blades');
  // Before anything is learned the ideal weight is MicroVib's own solution, and mv2 predicts the same.
  const SW = 25 / 0.68, f = TL.fit([{ baseline: true, level: 0.5, phase: 150, move: z }]), s = M2.solve([{ level: 0.5, phase: 150, sens: SW, tach: 120 }]); ok(near(s.mag, SW / 2, 1e-6) && near(s.angle, 270, 1e-6), 'mv2 solution is at 270');
  ok(TL.predict(f, at(idx('wheel', 270), SW / 2)).level < 0.002, 'the same weight cancels it here'); { const p = TL.predict(f, at(idx('wheel', 60), 6)), q = M2.predict({ level: 0.5, phase: 150, sens: SW, tach: 120 }, 6, 60); ok(near(p.level, q.level, 0.002) && near(p.phase, q.phase, 0.3), 'prediction agrees with mv2'); }
  ok(near(TL.predict(f, at(idx('bolt', 350), 1)).level, M2.predict({ level: 0.5, phase: 150, sens: SW, tach: 120 }, SW / 4, 350).level, 0.002), 'a washer gram is 0.25 IPS');
  ok(near(TL.predict(f, at(idx('wheel', 90), 25)).level, 0.5 + 0.68, 0.002), 'a full wheel bolt moves 0.68 IPS');
  ok(near(TL.predict(f, at(idx('hub', 315), 5)).level, M2.predict({ level: 0.5, phase: 150, sens: SW, tach: 120 }, SW / 4, 315).level, 0.002), '5 g on a hub end is 0.25 IPS at the starting numbers');
  ok(TL.ladder(f, z, { wheel: true, bolt: true, hub: true }).filter(Boolean).every(q => q.move.length === 18 && !q.move[16] && !q.move[17]), 'hub ends stay out until a weight is entered');
  { const on = TL.zero(); on[16] = 15; on[17] = 20; const g = TL.fit([{ baseline: true, level: 0.5, phase: 105, move: z }]), t0 = Date.now(), all = TL.ladder(g, on, { wheel: true, bolt: true, hub: true }).filter(Boolean), ms = Date.now() - t0, only = TL.ladder(g, on, { hub: true }).filter(Boolean);
    ok(only.length > 1 && only.every(q => [16, 17].every(i => TL.hubSizes.includes(on[i] + q.move[i])) && q.move.slice(0, 16).every(x => !x)), 'hub moves swap between the three sizes');
    { const o1 = TL.zero(); o1[16] = 15; ok(TL.ladder(g, o1, { wheel: true, bolt: true, hub: true }).filter(Boolean).every(q => !q.move[17]), 'no move on a hub end that was not entered'); }
    ok(all.every((q, n) => !only[n] || q.cost <= only[n].cost + 1e-12), 'every option together is never worse'); ok(TL.check(at(16, 18)).length === 1 && !TL.check(at(16, 25)).length, 'odd hub weight reported'); console.log('tail ladder with hub ends: ' + ms + ' ms'); }
  ok(TL.check(z, at(12, 6)).length === 1 && TL.check(z, at(16, 15)).length === 1 && !TL.check(z, at(0, 6)).length && !TL.check(z, z).length, 'stripping an entered end bare is reported, a blank end is not');
  // Whole jobs on made-up rotors whose true effect is well off the starting numbers.
  let done = 0, runs = 0, shorter = 0; const N = 40;
  for (let k = 0; k < N; k++) { const sens = SW * Math.exp(0.35 * gs()), tach = 120 + 45 * gs(), a = [Math.cos(tach * Math.PI / 180) / sens, -Math.sin(tach * Math.PI / 180) / sens]; let v = [0.45 * gs(), 0.45 * gs()], on = TL.zero().map((_, i) => (i > 11 && i < 16 ? 5 + (k * 7 + i * 3) % 12 : 0)), log = [], mv = TL.zero();
    for (let r = 0; r < 8; r++) { const x = v[0] + 0.02 * gs(), y = v[1] + 0.02 * gs(); log.push({ baseline: !r, level: Math.hypot(x, y), phase: Math.atan2(y, x) * 180 / Math.PI, move: mv });
      if (Math.hypot(...v) <= 0.2) { done++; runs += r; break; }
      const fit = TL.fit(log), lad = TL.ladder(fit, on, { wheel: true, bolt: true }); mv = TL.pick(fit, lad); on = on.map((g, i) => g + mv[i]); ok(!TL.check(on).length && on.slice(12, 16).every(x => x >= 5 && x <= 16), 'tail move inside limits, 5 to 16 g on every bolt end ' + TL.check(on));
      mv.forEach((g, i) => { const q = TL.stations[i], t = -q.angle * Math.PI / 180, e = g * TL.mult(q), c = Math.cos(t) * e, d = Math.sin(t) * e; v = [v[0] + a[0] * c - a[1] * d, v[1] + a[0] * d + a[1] * c]; }); } }
  console.log('tail rotor: ' + done + '/' + N + ' simulated jobs in limits, ' + (runs / done).toFixed(1) + ' moves on average'); ok(done >= 0.95 * N, 'tail jobs finish');
  const full = TL.zero(); [0, 3, 6, 9].forEach(i => { full[i] = 10; }); ok(TL.ladder(f, full, { wheel: true, bolt: false }).filter(Boolean).every(q => !TL.check(full.map((g, i) => g + q.move[i])).length), 'never a fifth wheel bolt');
  { // A first move that made it worse is believed, whichever way the reading went.
    const on = z, use = { wheel: true, bolt: true, hub: true }; let same = 0, n = 0;
    for (const lv of [0.4, 0.6, 1]) for (const ph of [30, 150, 280]) for (const k of [0.6, 1, 1.5]) for (const off of [150, 180, 210]) { const run = { baseline: true, level: lv, phase: ph, move: z }, m = TL.pick(TL.fit([run]), TL.ladder(TL.fit([run]), on, use)), q = M2.predict({ level: lv, phase: ph, sens: SW / k, tach: (120 + off) % 360 }, ...(i => [m[i], TL.stations[i].angle])(m.findIndex(x => x)));
      if (m.filter(x => x).length !== 1 || q.level <= lv) continue; n++; const g = TL.fit([run, { level: q.level, phase: q.phase, move: m }]), u = TL.pick(g, TL.ladder(g, m, use)), i = m.findIndex(x => x); if (u[i] > 0) same++; }
    ok(n > 60 && same === 0, 'never more weight in the hole that made it worse: ' + same + ' of ' + n); }
  { // Taking the last move off: the same as reversing it, hub ends included, and what its run taught is kept.
    const on = z.map((_, i) => (i > 15 ? 20 : i > 11 ? 8 : 0)), mv = TL.zero(); mv[8] = 14; mv[16] = 5; const now = on.map((g, i) => g + mv[i]), use = { wheel: true, bolt: true, hub: true };
    const g = TL.fit([{ baseline: true, level: 0.6, phase: 165, move: z }, { level: 0.9, phase: 140, move: mv }]), back = TL.back(now, mv), sh = TL.shift(g, back), v = at(3, 10), sum = back.map((x, i) => x + v[i]), p = TL.predict(sh, v), q = TL.predict(g, sum);
    ok(near(p.level, q.level, 1e-9) && near(p.phase, q.phase, 1e-6) && near(p.sd, q.sd, 1e-9), 'choosing from after the removal predicts the same as one move');
    ok(near(TL.predict(g, back).level, 0.6, 0.05), 'removal predicts the reading from before the move'); ok(now.every((x, i) => near(x + back[i], on[i], 1e-9)), 'removal restores the hub size and the wheel');
    const u = TL.redo(g, now, mv, use), r = TL.fit([{ baseline: true, level: 0.6, phase: 165, move: z }]), first = TL.pick(r, TL.ladder(r, on, use)); ok(TL.predict(g, u).level < 0.3 && !TL.check(now.map((x, i) => x + u[i]), now).length && u.some((x, i) => Math.abs(now[i] + x - on[i] - first[i]) > 1), 'a new weight, not the first one again');
    ok(TL.back(z, mv) === null && TL.back(on.map((x, i) => (i === 16 ? 5 : x)).map((x, i) => (i === 8 ? 14 : x)), mv) === null && TL.back(on, z) === null, 'no removal when the grams are gone or an end would be bare'); }
  ok(TL.ladder(f, z, { bolt: true }).filter(Boolean).length === 1, 'no move on bolt ends that were not entered');
  ok(TL.ladder(f, z.map((_, i) => (i > 11 && i < 16 ? 5 : 0)), { wheel: false, bolt: true }).filter(Boolean).every(q => q.move.slice(0, 12).every(x => !x)) && TL.check(at(12, 4)).length === 1 && TL.check(at(0, 26)).length === 1, 'bolts only stays off the wheel, limits reported'); }
// Already in limits and quiet: no work.
{ const fit = T.fit(cfg, [{ baseline: true, data: { HOV: { lat: [0.02, 10], track: [0.02, 0, 0, -0.02] } } }]);
  ok(T.isZero(T.optimize(cfg, fit, T.zeroMove(cfg), use).move), 'no move when there is nothing to gain'); }
// Weights installed on opposite blades get cleared to an adjacent pair or left alone, never made worse.
{ const inst = T.zeroMove(cfg); inst.wt = [50, 0, 50, 0]; const mv = T.zeroMove(cfg); ok(T.checkMove(cfg, inst, mv).length === 1, 'non-adjacent weights flagged'); }

// A negative recorded total (history import without starting weights) is not a reason to add weight.
{ const inst = T.zeroMove(cfg); inst.wt = [0, 0, -70, 0]; const fit = T.fit(cfg, [{ baseline: true, data: { GND: { lat: [0.01, 10] } } }]);
  ok(T.isZero(T.optimize(cfg, fit, inst, use).move), 'negative installed total ignored'); }
// Real history: moves come across signed and per blade, and vibration round-trips.
{ const f = T.flightsFromHistory(cfg, M.decodeHistory(P('A1090021.HST')), (m, a, b) => M.split(m, a, b));
  ok(f.flights.length === 8, 'eight flights'); ok(near(f.flights[2].move.wt[2], 278.7, 0.01), '278.7 g at BLD B before run 3');
  ok(near(f.flights[3].move.wt[1], 753.2, 0.01) && near(f.flights[3].move.wt[2], -753.2, 0.01), 'signed pair before run 4'); ok(near(f.flights[6].move.wt[1], -76.3, 0.01), 'removal before run 7');
  const s = T.fit(cfg, f.flights), M1 = M.decodeHistory(P('A1090021.HST')).runs, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  console.log('A1090021 one-step errors, IPS (flights 3-8), noise scale', s.scale.vib);
  s.score.filter(x => x.moved).forEach(x => { const p = M1[x.flight - 1], r = M1[x.flight], q = M.predict({ level: p.level, phase: p.phase, sens: p.sens, tach: p.tach }, r.change.mag, r.change.loc);
    // refit on data before this flight only, so the noise scale cannot see the answer
    const honest = T.predict(cfg, T.fit(cfg, f.flights.slice(0, x.flight)), f.flights[x.flight].move)[0].mean;
    console.log('  flight', x.flight + 1, 'this model', d(honest, x.actual).toFixed(3), 'MicroVib', d(M.vec(q.level, q.phase), x.actual).toFixed(3), 'no change', d(x.before, x.actual).toFixed(3)); });
  { const p = T.predict(cfg, T.fit(cfg, f.flights.slice(0, 2)), f.flights[2].move)[0].mean, a = T.readVib(f.flights[2].data.GND.lat); ok(d(p, a) < 0.2, 'first real move is predicted within 0.2 IPS from the manual start'); }
  const g = T.flightsFromHistory(cfg, M.decodeHistory(P('A1090731.HST')), M.split); ok(g.flights.length === 1 && Object.keys(g.flights[0].data).length === 4, 'one flight, four regimes'); }
// Flat-pitch and 20% torque ground runs stay apart, and flat pitch teaches more slowly.
{ const h = M.decodeHistory(P('A1090021.HST')), f = T.flightsFromHistory(cfg, h, M.split, { 'GND LT': 'GND 20%' });
  ok(f.flights.length === 8 && f.flights.every(x => x.data['GND 20%'] && !x.data.GND), 'ground runs sent to 20% torque');
  const mv = T.zeroMove(cfg); mv.wt[0] = 100; const kept = r => T.coefficients(cfg, T.fit(cfg, [{ baseline: true, data: { [r]: { lat: [0.5, 0] } } }, { move: mv, data: { [r]: { lat: [0.3, 0] } } }])).find(x => x.regime === r && x.kind === 'lat' && x.ctrl === 'wt').kept;
  ok(kept('GND') > kept('GND 20%'), 'flat pitch learns slower'); }
// Track files: heights sum to zero, right task.
{ const a = T.decodeTrk(P('731H1.TRK'), M.c32), b = T.decodeTrk(P('PLOT0101.TRK'), M.c32);
  ok(a.task === 'HOV VT' && b.task === '80KT VT', 'track tasks'); ok(near(b.heights[2], 6.7375, 1e-3) && near(a.leadLag[1], 28.4117, 1e-3), 'track values');
  ok(T.decodeTrk(new Uint8Array(96), M.c32) === null, 'blank track file refused'); }
// A baseline flight forgets the vibration, keeps what was learned.
{ const mk = (l, p) => ({ GND: { lat: [l, p] } }), mv = T.zeroMove(cfg); mv.wt[0] = 100;
  const a = T.fit(cfg, [{ baseline: true, data: mk(0.5, 0) }, { move: mv, data: mk(0.1, 0) }]), b = T.fit(cfg, [{ baseline: true, data: mk(0.5, 0) }, { move: mv, data: mk(0.1, 0) }, { baseline: true, data: mk(1, 90) }]);
  ok(near(a.channels[0].x[6], b.channels[0].x[6], 1e-9), 'coefficient kept over a new baseline'); ok(near(b.channels[0].x[1], 1, 1e-3), 'state restarted'); }
console.log((bad ? 'FAIL: ' + bad + ' of ' : 'PASS: ') + n + ' checks, tb.js'); process.exit(bad ? 1 : 0);
