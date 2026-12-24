// Whole-flight track and balance model: one hardware move (pitch links, tabs, weights on every
// blade) judged against every regime's lateral, vertical and blade track at once.
//
// Per vibration channel the state is [v, a_pl, a_tab, a_wt], all complex: the vibration vector and
// the IPS-per-unit effect of each kind of adjustment. Per regime's track it is [h_1..h_n, g_pl,
// g_tab, g_wt]: blade heights about the mean and inches-per-unit gains. A Kalman filter runs over
// the flight log, so every move refines every coefficient by how much it could have told us.
// Phase convention is MicroVib's, as in mv2.js predict(): dv = u/SENS at phase -(blade angle) - TACH.
(function (root) {
  'use strict';
  const T = {}, D2R = Math.PI / 180;
  const mod360 = a => ((a % 360) + 360) % 360;
  T.CTRLS = ['pl', 'tab', 'wt'];
  T.CTRL_NAMES = { pl: 'Pitch link', tab: 'Trim tab', wt: 'Hub weight' };

  // src: 'doc' = the A109 maintenance manual charts (0B-A-18-10-01-00A-373A-A) or AN-MV2-A109, 'guess' = not published; zero effect assumed with a
  // spread, so the optimizer is charged for using it until flights show what it does.
  T.defaultConfig = function () {
    const known = (sens, tach, rel) => ({ sens, tach, sd: rel / sens, src: 'doc' });
    const unk = sd => ({ sens: null, tach: 0, sd, src: 'guess' });
    // Measured off the manual's correction charts, clock hours read as phase / 30: ground weights
    // 500 g/IPS at tach 90, hover pitch links 9.7 marks/IPS at 342, level-flight tabs 9.9 deg/IPS at
    // 52. MicroVib ships 320 g and 8 deg, all at 340. In A1090021 the four moves over
    // 100 g give raw tach 97, 75, 79, 61, near the manual; the last two (76 and 51 g) give 328 and
    // 332. Starting from the manual predicts the first of them to 0.16 IPS instead of 1.0. One
    // aircraft, flat-pitch lateral only: tabs, links and hover weights are unchecked, so they keep a
    // wide spread.
    const lat = rel => ({ pl: unk(0.03), tab: unk(0.02), wt: known(500, 90, rel) });
    const vert = (fwd, hov) => ({ pl: hov ? known(9.7, 342, 0.7) : unk(0.07), tab: fwd ? known(9.9, 52, 0.7) : unk(0.02), wt: unk(0.0005) });
    // Tab up raises the blade (manual step 6.4). No published amount: 0.12 in per degree is inferred
    // from the manual's charts, where a degree in level flight is worth about as much vibration as a
    // pitch link mark (0.12 in) in hover. Hence the wide spread.
    const trk = fwd => ({ pl: { gain: 0.12, sd: 0.03, src: 'doc' }, tab: { gain: fwd ? 0.12 : 0, sd: fwd ? 0.06 : 0.02, src: 'guess' }, wt: { gain: 0, sd: 0.0002, src: 'guess' } });
    const reg = (name, fwd, tasks) => ({ name, weight: 1, fwd, tasks, seed: { lat: lat(name === 'GND' ? 0.5 : 0.7), vert: vert(fwd, name === 'HOV'), track: trk(fwd) } });
    return {
      name: 'A109',
      // Names are positions, not particular blades (AN-MV2-A109 fig. 5-7, and the operator).
      bladeNote: 'Blade names are positions with the magnetic pickup over the interrupter, seen from above: TARGET 45° forward-right, A aft-right, B aft-left, C forward-left. The tracker shows them in the order Target, A, B, C.',
      blades: [{ name: 'TARGET', angle: 0 }, { name: 'BLD A', angle: 90 }, { name: 'BLD B', angle: 180 }, { name: 'BLD C', angle: 270 }],
      // Operator, 2026-12-24: lateral is hard to correct at flat pitch and responds far more
      // consistently with collective raised to about 20% torque, so the two are separate regimes.
      // Halving the flat-pitch weight and doubling its scatter are our choices, not measured.
      regimes: [Object.assign(reg('GND', false, { lat: 'GND LT', vert: null }), { latWeight: 0.5, scatter: 2 }), reg('GND 20%', false, { lat: null, vert: null }), reg('HOV', false, { lat: 'HOV LT', vert: 'HOV VT' }),
        reg('80KT', true, { lat: null, vert: '80KT VT' }), reg('140KT', true, { lat: null, vert: '140KT VT' }), reg('MCP', true, { lat: null, vert: 'MCP VT' })],
      ctrl: { pl: { unit: 'grad', step: 1, maxMove: 4, turn: ['clockwise', 'counterclockwise'], perRpm: 1.5 }, tab: { unit: 'deg', step: 0.5, max: 8 }, wt: { unit: 'g', step: 5, max: 800, bolt: 400, adjacentOnly: true } },
      limits: { vib: 0.2, track: 0.5 },
      // track: two 80 kt readings 20 s apart with nothing changed differed by about 0.1 in per blade.
      noise: { vib: 0.03, vibDrift: 0.03, track: 0.1, trackDrift: 0.05 }
    };
  };

  T.zeroMove = cfg => { const o = {}; T.CTRLS.forEach(c => { o[c] = cfg.blades.map(() => 0); }); return o; };
  T.isZero = m => !m || T.CTRLS.every(c => (m[c] || []).every(x => !x));

  // ---- filter ----
  // One scalar measurement y = H x + e, var R. Returns {innov, s}.
  function update(x, P, H, y, R) {
    const n = x.length, PH = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) PH[i] += P[i][j] * H[j];
    let s = R, e = y; for (let i = 0; i < n; i++) { s += H[i] * PH[i]; e -= H[i] * x[i]; }
    for (let i = 0; i < n; i++) x[i] += PH[i] / s * e;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) P[i][j] -= PH[i] * PH[j] / s;
    return { innov: e, s };
  }
  // x <- F x, P <- F P F' + Q where F is identity plus rows: rows[i] replaces row i.
  function propagate(x, P, rows, q) {
    const n = x.length, k = rows.length;
    const F = []; for (let i = 0; i < n; i++) F.push(i < k ? rows[i] : x.map((_, j) => (i === j ? 1 : 0)));
    const mul = (A, B) => A.map(r => B[0].map((_, j) => { let t = 0; for (let m = 0; m < n; m++) if (r[m]) t += r[m] * B[m][j]; return t; }));
    const nx = F.map(r => r.reduce((t, a, j) => t + a * x[j], 0));
    const nP = mul(mul(F, P), F[0].map((_, j) => F.map(r => r[j])));
    for (let i = 0; i < k; i++) nP[i][i] += q;
    return [nx, nP];
  }
  const quad = (P, H) => { let t = 0; for (let i = 0; i < H.length; i++) if (H[i]) for (let j = 0; j < H.length; j++) t += H[i] * P[i][j] * H[j]; return t; };
  const dot = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += a[i] * b[i]; return t; };
  const BIG = 100;

  // Rows giving the quantities after a move: [vr, vi] or the n blade heights.
  function vibRows(cfg, move) {
    const r = [1, 0], i = [0, 1];
    T.CTRLS.forEach(c => {
      let zr = 0, zi = 0;
      cfg.blades.forEach((b, k) => { const u = (move && move[c] && +move[c][k]) || 0; zr += u * Math.cos(b.angle * D2R); zi -= u * Math.sin(b.angle * D2R); });
      r.push(zr, -zi); i.push(zi, zr);
    });
    return [r, i];
  }
  function trackRows(cfg, move) {
    const n = cfg.blades.length;
    const d = T.CTRLS.map(c => { const u = cfg.blades.map((_, k) => (move && move[c] && +move[c][k]) || 0); const m = u.reduce((a, b) => a + b, 0) / n; return u.map(x => x - m); });
    return cfg.blades.map((_, k) => cfg.blades.map((__, j) => (j === k ? 1 : 0)).concat(d.map(x => x[k])));
  }
  T.seedVec = s => (s && s.sens > 0 ? [Math.cos(s.tach * D2R) / s.sens, -Math.sin(s.tach * D2R) / s.sens] : [0, 0]);

  function newVib(seed) {
    const x = [0, 0], d = [BIG, BIG];
    T.CTRLS.forEach(c => { const a = T.seedVec(seed[c]); x.push(a[0], a[1]); d.push(seed[c].sd ** 2, seed[c].sd ** 2); });
    return { x, P: d.map((v, i) => d.map((_, j) => (i === j ? v : 0))) };
  }
  function newTrack(cfg, seed) {
    const x = cfg.blades.map(() => 0), d = cfg.blades.map(() => BIG);
    T.CTRLS.forEach(c => { x.push(seed[c].gain || 0); d.push(seed[c].sd ** 2); });
    return { x, P: d.map((v, i) => d.map((_, j) => (i === j ? v : 0))) };
  }
  function resetState(f, k) {
    for (let i = 0; i < k; i++) { f.x[i] = 0; for (let j = 0; j < f.x.length; j++) f.P[i][j] = f.P[j][i] = i === j ? BIG : 0; }
    f.have = false;
  }

  T.readVib = r => { if (!r || r[0] == null || r[1] == null || r[0] === '' || r[1] === '' || !isFinite(r[0]) || !isFinite(r[1])) return null; return [r[0] * Math.cos(r[1] * D2R), r[0] * Math.sin(r[1] * D2R)]; };
  T.readTrack = (r, n) => { if (!r || r.length !== n || r.some(h => h == null || h === '' || !isFinite(h))) return null; const m = r.reduce((a, b) => a + +b, 0) / n; return r.map(h => h - m); };

  // Run one channel over the log with the noise multiplied by `scale`.
  function runChannel(cfg, reg, kind, flights, scale) {
    const n = cfg.blades.length, isT = kind === 'track', k = isT ? n : 2;
    const f = isT ? newTrack(cfg, reg.seed.track) : newVib(reg.seed[kind]);
    f.have = false;
    const R = ((isT ? cfg.noise.track : cfg.noise.vib * (reg.scatter || 1)) * scale) ** 2, Q = ((isT ? cfg.noise.trackDrift : cfg.noise.vibDrift) * scale) ** 2;
    const score = []; let ll = 0, cum = T.zeroMove(cfg);
    flights.forEach((fl, fi) => {
      const rowsOf = isT ? trackRows : vibRows;
      if (fl.baseline || fi === 0) { resetState(f, k); cum = T.zeroMove(cfg); }
      else {
        const p = propagate(f.x, f.P, rowsOf(cfg, fl.move), Q); f.x = p[0]; f.P = p[1];
        T.CTRLS.forEach(c => { cum[c] = cum[c].map((v, j) => v + ((fl.move && +fl.move[c][j]) || 0)); });
      }
      const d = (fl.data || {})[reg.name] || {};
      const y = isT ? T.readTrack(d.track, n) : T.readVib(d[kind]);
      if (!y) return;
      const pred = f.x.slice(0, k), sd = Math.sqrt(y.reduce((t, _, i) => t + f.P[i][i], 0) / k + R);
      const had = f.have; let e2 = 0;
      y.forEach((v, i) => {
        const H = f.x.map((_, j) => (j === i ? 1 : 0)), u = update(f.x, f.P, H, v, R);
        if (had) { ll -= 0.5 * (Math.log(u.s) + u.innov * u.innov / u.s); e2 += u.innov * u.innov / u.s; }
      });
      if (had) score.push({ flight: fi, regime: reg.name, kind, pred, actual: y, before: f.last, sd, z: Math.sqrt(e2 / k), moved: !T.isZero(cum) });
      f.last = y; f.have = true; f.lastFlight = fi; cum = T.zeroMove(cfg);
    });
    return { f, score, ll };
  }

  // Fit all channels. Scatter is learned too: one multiplier on the vibration noise and one on the
  // track noise, chosen by likelihood with a mild pull towards 1, so an aircraft that does not
  // repeat gets wider predictions and slower learning instead of false confidence.
  const SCALES = [1, 1.5, 2, 3, 4, 6, 8];
  T.fit = function (cfg, flights) {
    const out = { channels: [], score: [], scale: {} };
    const groups = { vib: [], track: [] };
    cfg.regimes.forEach(reg => { ['lat', 'vert', 'track'].forEach(kind => groups[kind === 'track' ? 'track' : 'vib'].push([reg, kind])); });
    Object.keys(groups).forEach(g => {
      let best = null;
      SCALES.forEach(s => {
        const rs = groups[g].map(([reg, kind]) => Object.assign(runChannel(cfg, reg, kind, flights, s), { reg, kind }));
        const ll = rs.reduce((t, r) => t + r.ll, 0) - 0.5 * (Math.log(s) / 0.7) ** 2;
        if (!best || ll > best.ll + 1e-9) best = { ll, rs, s };
      });
      out.scale[g] = best.s;
      best.rs.forEach(r => {
        out.channels.push({ regime: r.reg.name, kind: r.kind, weight: r.reg.weight * (r.kind === 'lat' && r.reg.latWeight != null ? r.reg.latWeight : 1), fwd: !!r.reg.fwd, x: r.f.x, P: r.f.P, have: r.f.have, stale: r.f.have && r.f.lastFlight !== flights.length - 1, seed: r.reg.seed[r.kind] });
        out.score.push(...r.score);
      });
    });
    out.score.sort((a, b) => a.flight - b.flight);
    return out;
  };

  // Every measured channel after `move` (null = as it is now).
  T.predict = function (cfg, fit, move) {
    return fit.channels.filter(c => c.have).map(c => {
      const rows = c.kind === 'track' ? trackRows(cfg, move) : vibRows(cfg, move);
      const m = rows.map(H => dot(H, c.x)), v = rows.map(H => quad(c.P, H));
      const o = { regime: c.regime, kind: c.kind, weight: c.weight, stale: c.stale, mean: m, var: v };
      if (c.kind === 'track') { o.spread = Math.max(...m) - Math.min(...m); o.sd = Math.sqrt(v.reduce((a, b) => a + b, 0) / v.length); }
      else { o.level = Math.hypot(m[0], m[1]); o.phase = mod360(Math.atan2(m[1], m[0]) / D2R); o.sd = Math.sqrt((v[0] + v[1]) / 2); }
      return o;
    });
  };

  // Expected cost of a move: 1 per channel sitting right at its limit, uncertainty included
  // (E|v|^2 is |mean|^2 + variance), an extra charge for being over a limit, and a small price for
  // work. The expected-square part is exactly quadratic in the move, so it is reduced once to
  // c + g'u + u'Qu and only the over-limit charge needs the per-channel means.
  // Hard rule from the operator: never fix IPS with a tab move that opens the blades up. In every
  // regime with track, the tabs by themselves may not widen the overall spread or the gap between
  // two opposite blades. Gaps that stay under half the track limit are let through (our choice),
  // or a rotor in perfect track could never have a tab moved.
  const spreadOf = h => Math.max(...h) - Math.min(...h);
  function widened(cfg, chans, tab) {
    const n = cfg.blades.length, out = [], floor = cfg.limits.track / 2, mean = tab.reduce((a, b) => a + b, 0) / n;
    if (tab.every(x => !x)) return out;
    chans.forEach(c => {
      const h = c.x.slice(0, n), g = c.x[n + 1], a = h.map((v, i) => v + g * (tab[i] - mean));
      const test = (what, before, after) => { if (after > Math.max(before, floor) + 1e-9) out.push({ regime: c.regime, what, before, after }); };
      test(null, spreadOf(h), spreadOf(a));
      if (n % 2 === 0) for (let i = 0; i < n / 2; i++) test([i, i + n / 2], Math.abs(h[i] - h[i + n / 2]), Math.abs(a[i] - a[i + n / 2]));
    });
    return out;
  }
  const trackChans = fit => fit.channels.filter(c => c.have && c.weight > 0 && c.kind === 'track');
  T.tabWidens = (cfg, fit, move) => widened(cfg, trackChans(fit), move.tab.map(Number));

  // The polar-chart reading for tabs, set beside the blade split. For each opposite pair [i, j]:
  // ips = degrees of "i up or j down" that best cancels forward-flight vertical vibration (negative
  // = i down or j up); gap = mean height of i above j in forward flight, null if not measured.
  T.tabPairs = function (cfg, fit) {
    const n = cfg.blades.length; if (n !== 4) return null;
    const v = fit.channels.filter(c => c.have && c.fwd && c.weight > 0 && c.kind === 'vert'), t = trackChans(fit).filter(c => c.fwd);
    let re = 0, im = 0, d = 0; if (!v.length) return null;
    v.forEach(c => { const [x, y, , , a, b] = c.x; re -= c.weight * (a * x + b * y); im -= c.weight * (a * y - b * x); d += c.weight * (a * a + b * b); });
    if (!(d > 0)) return null; re /= d; im /= d;
    return [0, 1].map(i => { const th = -cfg.blades[i].angle * D2R; return { i, j: i + 2, ips: re * Math.cos(th) + im * Math.sin(th), gap: t.length ? t.reduce((s, c) => s + c.x[i] - c.x[i + 2], 0) / t.length : null }; });
  };

  // True once any forward speed has a vibration reading; the 407 procedure needs one to diagnose.
  T.inFlight = fit => fit.channels.some(c => c.have && c.fwd && c.weight > 0 && c.kind !== 'track');
  // The manual puts the blades in track with pitch links on the ground and in hover before anything
  // else, and gives no figure for what that does to ground vibration. Charging for that unknown made
  // the optimizer leave a ground split alone, so there, a pitch link effect whose direction is not
  // known yet is not held against using the links. Forward flight still charges it: tabs work there.
  T.costFit = fit => ({ channels: fit.channels.map(c => (c.fwd || c.kind === 'track' || !c.have || Math.hypot(c.x[2], c.x[3]) > Math.sqrt(c.P[2][2]) ? c : Object.assign({}, c, { P: c.P.map((r, i) => r.map((v, j) => ([2, 3].includes(i) || [2, 3].includes(j) ? 0 : v))) }))) });
  T.compileCost = function (cfg, fit0) {
    const fit = T.costFit(fit0);
    const n = cfg.blades.length, N = 3 * n, L = cfg.limits;
    const unit = (...ix) => { const m = T.zeroMove(cfg); ix.forEach(i => { m[T.CTRLS[Math.floor(i / n)]][i % n] += 1; }); return m; };
    const used = fit.channels.filter(c => c.have && c.weight > 0);
    const at = mv => { let e = 0; const means = [];
      T.predict(cfg, { channels: used }, mv).forEach(p => {
        const sq = p.mean.reduce((t, m, i) => t + m * m + p.var[i], 0);
        e += p.weight * (p.kind === 'track' ? 2 * sq / L.track ** 2 : sq / L.vib ** 2); means.push(p.mean); });
      return { e, means }; };
    const z = at(unit()), one = [], g = [], Q = [];
    for (let i = 0; i < N; i++) one.push(at(unit(i)));
    for (let i = 0; i < N; i++) { Q.push(new Array(N).fill(0)); Q[i][i] = (at(unit(i, i)).e - 2 * one[i].e + z.e) / 2; g.push(one[i].e - z.e - Q[i][i]); }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) Q[i][j] = Q[j][i] = (at(unit(i, j)).e - one[i].e - one[j].e + z.e) / 2;
    const ch = used.map((c, k) => ({ track: c.kind === 'track', w: c.weight, m0: z.means[k], B: z.means[k].map((m, r) => one.map(o => o.means[k][r] - m)) }));
    const tch = trackChans(fit);
    const size = [cfg.ctrl.pl.maxMove, cfg.ctrl.tab.max, cfg.ctrl.wt.max];
    return function (u) {
      if (tch.length && widened(cfg, tch, u.slice(n, 2 * n)).length) return Infinity;
      let J = z.e;
      const nz = []; for (let i = 0; i < N; i++) if (u[i]) nz.push(i);
      for (const i of nz) { J += g[i] * u[i]; for (const j of nz) J += u[i] * Q[i][j] * u[j]; }
      for (const c of ch) {
        let hi = -Infinity, lo = Infinity, sq = 0;
        for (let r = 0; r < c.m0.length; r++) { let m = c.m0[r]; const B = c.B[r]; for (const i of nz) m += B[i] * u[i]; sq += m * m; if (m > hi) hi = m; if (m < lo) lo = m; }
        const over = (c.track ? (hi - lo) / L.track : Math.sqrt(sq) / L.vib) - 1;
        if (over > 0) J += c.w * 4 * over * over;
      }
      for (let k = 0; k < 3; k++) {
        let sum = 0; for (let i = 0; i < n; i++) { const x = u[k * n + i]; sum += x; if (x) J += (k === 2 && x > 0 ? 0.04 : 0.03) + 0.1 * (x / size[k]) ** 2; } // removing weight is preferred to adding it
        // Moving all blades together does nothing for track or 1/rev but shifts autorotation RPM.
        if (k < 2) J += 4 * (sum / n / size[k]) ** 2;
      }
      return J;
    };
  };
  const flat = m => T.CTRLS.reduce((a, c) => a.concat(m[c].map(Number)), []);
  T.cost = (cfg, fit, move) => T.compileCost(cfg, fit)(flat(move));

  // Which blades may carry weight once the move is done: each adjacent pair, or no weight change.
  function weightSets(cfg, use) {
    const n = cfg.blades.length, none = { free: [], clear: false };
    if (!use) return [none];
    if (!cfg.ctrl.wt.adjacentOnly) return [{ free: cfg.blades.map((_, i) => i), clear: false }];
    const o = [none]; for (let i = 0; i < n; i++) o.push({ free: [i, (i + 1) % n], clear: true });
    return o;
  }

  // The adjustable amounts for one choice of weight blades, and the move that choice forces.
  function setup(cfg, installed, use, ws) {
    const n = cfg.blades.length, at = { pl: 0, tab: n, wt: 2 * n }, vars = [], u = new Array(3 * n).fill(0);
    T.CTRLS.forEach(c => {
      if (!use[c]) return;
      const k = cfg.ctrl[c], add = (i, lo, hi) => vars.push({ c, i, at: at[c] + i, lo, hi, step: k.step });
      for (let i = 0; i < n; i++) {
        let now = (installed[c] && +installed[c][i]) || 0;
        if (c === 'wt') now = Math.max(0, now); // a negative total only means the starting weights were never entered
        if (c === 'pl') add(i, -k.maxMove, k.maxMove);
        else if (c === 'tab') add(i, Math.min(0, -k.max - now), Math.max(0, k.max - now));
        else if (ws.free.includes(i)) add(i, -now, Math.max(0, k.max - now));
        else if (ws.clear && now) u[at.wt + i] = -now;
      }
    });
    return { vars, u };
  }
  // Improve u in place over `vars` by single and paired steps; returns its cost.
  function search(J_, vars, u) {
    let J = J_(u);
    const attempt = ch => {
      const old = ch.map(([v]) => u[v.at]);
      ch.forEach(([v, x]) => { u[v.at] = Math.min(v.hi, Math.max(v.lo, x)); });
      const j = J_(u);
      if (j < J - 1e-9) { J = j; return true; }
      ch.forEach(([v], q) => { u[v.at] = old[q]; });
      return false;
    };
    for (const m of [32, 16, 8, 4, 2, 1, 1]) for (let it = 0; it < 40; it++) {
      let hit = false;
      vars.forEach(v => {
        if (m * v.step > v.hi - v.lo) return;
        for (const s of [-1, 1]) hit = attempt([[v, u[v.at] + s * m * v.step]]) || hit;
        if (u[v.at]) hit = attempt([[v, 0]]) || hit;
      });
      if (!hit) for (let a = 0; a < vars.length; a++) for (let b = a + 1; b < vars.length; b++) {
        const p = vars[a], q = vars[b]; if (m * p.step > p.hi - p.lo || m * q.step > q.hi - q.lo) continue;
        for (const s of [-1, 1]) for (const t of [-1, 1]) hit = attempt([[p, u[p.at] + s * m * p.step], [q, u[q.at] + t * m * q.step]]) || hit;
      }
      if (!hit) break;
    }
    return J;
  }
  const unflat = (u, n) => ({ pl: u.slice(0, n), tab: u.slice(n, 2 * n), wt: u.slice(2 * n) });

  // Best installable move. use: {pl, tab, wt} booleans. installed: hardware on the aircraft now.
  T.optimize = function (cfg, fit, installed, use) {
    const J_ = T.compileCost(cfg, fit); let best = null;
    weightSets(cfg, use.wt).forEach(ws => {
      const { vars, u } = setup(cfg, installed, use, ws), J = search(J_, vars, u);
      if (!best || J < best.cost - 1e-9) best = { move: unflat(u, cfg.blades.length), cost: J };
    });
    return best;
  };

  // One change = one kind of adjustment on one blade.
  T.count = m => flat(m).filter(x => Math.abs(x) > 1e-9).length;

  // Best move using at most 1, 2 .. most changes: the "maximum number of adjustments" steps of the
  // Bell 407 MM ch. 18 procedure. Every pair is tried; from three on, the best WIDE sets so far are
  // extended. o[0] is no change; o[k] is never worse than o[k - 1].
  const WIDE = 10;
  T.ladder = function (cfg, fit, installed, use, most) {
    const n = cfg.blades.length, J_ = T.compileCost(cfg, fit), z = new Array(3 * n).fill(0), out = [{ move: unflat(z, n), cost: J_(z) }];
    for (let k = 1; k <= most; k++) out.push(out[0]);
    const keep = (u, J) => { for (let k = u.filter(x => x).length; k <= most; k++) if (J < out[k].cost - 1e-9) out[k] = { move: unflat(u.slice(), n), cost: J }; };
    weightSets(cfg, use.wt).forEach(ws => {
      const { vars, u } = setup(cfg, installed, use, ws), forced = u.filter(x => x).length;
      if (forced) keep(u, J_(u));
      let beam = [{ u, on: [] }];
      for (let k = forced + 1; k <= most; k++) {
        const seen = new Set(), next = [];
        beam.forEach(b => vars.forEach((v, vi) => {
          if (b.on.includes(vi)) return;
          const on = b.on.concat(vi).sort((p, q) => p - q), key = on.map(i => vars[i].at).join();
          if (seen.has(key)) return;
          seen.add(key);
          const w = b.u.slice(), J = search(J_, on.map(i => vars[i]), w); keep(w, J); next.push({ u: w, on, J });
        }));
        next.sort((p, q) => p.J - q.J); beam = k === forced + 1 ? next : next.slice(0, WIDE);
      }
    });
    return out;
  };

  // Channels over their limit after a move, by the predicted value.
  T.over = (cfg, ps, room) => ps.filter(p => p.weight > 0 && (p.kind === 'track' ? p.spread > cfg.limits.track * (room || 1) : p.level > cfg.limits.vib * (room || 1)));
  // How many changes to make: the fewest predicted to bring everything inside `room` of its limit;
  // failing that, the fewest that get 90% of what the full move would. -1 = full move. 0.75 and 90%
  // are our choices: with assumed installation error in simulation, 0.75 reached limits as often as
  // the full move with about a third fewer changes.
  T.pickFewest = function (cfg, fit, ladder, full, room) {
    room = room || 0.75; if (!T.over(cfg, T.predict(cfg, fit, null)).length) return 0;
    const J0 = ladder[0].cost, bad = m => T.over(cfg, T.predict(cfg, fit, m), room).length, k = ladder.findIndex(l => !bad(l.move));
    if (k >= 0 || !bad(full.move)) return k;
    // Never settle for fewer changes that leave more tracks over the limit than the full move would.
    const split = m => T.over(cfg, T.predict(cfg, fit, m)).filter(p => p.kind === 'track').length, s0 = split(full.move);
    return ladder.findIndex(l => J0 - l.cost >= 0.9 * (J0 - full.cost) && split(l.move) <= s0);
  };
  // Blades where the tab and pitch link go opposite ways, which the 407 procedure treats as a sign
  // that fewer changes would do.
  T.opposed = (cfg, m) => cfg.blades.filter((_, i) => m.pl[i] * m.tab[i] < 0);

  // Autorotation RPM. Manual step 7.5: 1.5 graduations on all four links is about 1% NR, longer is
  // slower. A move on some links is taken as its average over all of them (our assumption).
  T.rpmShift = (cfg, m) => (cfg.ctrl.pl.perRpm ? -m.pl.reduce((a, b) => a + (+b || 0), 0) / cfg.blades.length / cfg.ctrl.pl.perRpm : null);
  // Equal change for all links given chart and measured NR in percent; 0 inside the 2% tolerance.
  T.autoAdjust = (cfg, chart, measured) => (Math.abs(measured - chart) <= 2 + 1e-9 ? 0 : (measured - chart) * cfg.ctrl.pl.perRpm);

  // Delete flight k of { start, flights, draft }. Its move was logged on the way to it, so if it was
  // really made it still separates the flights on either side: hand it to the next one (or to the
  // flight being entered). With a starting point gone, the next flight has nothing to be compared
  // against: it becomes the starting point and its own move stays on the aircraft as installed.
  T.removeFlight = function (cfg, a, k, made) {
    const add = (to, m) => T.CTRLS.forEach(c => m[c].forEach((v, i) => { to[c][i] = Math.round(((+to[c][i] || 0) + (+v || 0)) * 100) / 100; }));
    const [x] = a.flights.splice(k, 1), next = a.flights[k] || a.draft;
    if (next.baseline) { if (made) add(a.start, x.move); return; }
    if (x.baseline || k === 0) { add(a.start, next.move); next.move = T.zeroMove(cfg); next.baseline = true; } else if (made) add(next.move, x.move);
  };

  // Target NR in percent from "Rotor RPM in Autorotation", Fig. 3 of 0B-A-18-10-01-00A-373A-A issue
  // 013 (75 KIAS, collective full down). Traced from the figure: temperature and pressure altitude
  // give a point on the shared axis (x, in image pixels), then x and weight give NR. The fits stay
  // within 0.04% and 0.06% NR of the traced lines. Nothing is extrapolated: off the chart, no target.
  T.autoTarget = function (oat, pa, kg) {
    if (!(pa >= 0 && pa <= 10000)) return { why: 'Pressure altitude must be 0 to 10,000 ft on this chart.' };
    const hot = 50 - pa / 500;
    if (!(oat >= -40 && oat <= hot)) return { why: `At ${pa} ft the chart covers -40 to ${Math.floor(hot)} °C.` };
    if (!(kg >= 2000 && kg <= 3200)) return { why: 'Gross weight must be 2000 to 3200 kg (4410 to 7054 lb) on this chart.' };
    const u = (oat - 5) / 45, v = (pa - 5000) / 5000;
    const x = 598.76 - 293.252 * v + 1.237 * v * v + 0.058 * v ** 3 - 253.559 * u + 11.162 * u * v - 0.037 * u * v * v + 25.61 * u * u - 1.236 * u * u * v - 3.358 * u ** 3;
    if (x > 1168) return { why: 'These conditions are off the edge of the chart.' };
    const w = kg - 2000, nr = 115.78753 - 0.024686985 * x + 0.014837832 * w + 4.831145e-8 * w * x;
    // maxKg: the weight where this temperature and altitude meet the 110% line, if the chart has one.
    if (nr > 110.05) { const top = 2000 + (110 - 115.78753 + 0.024686985 * x) / (0.014837832 + 4.831145e-8 * x); return { why: 'The chart reads above its 110% maximum here.', maxKg: top >= 2000 ? top : null }; }
    if (nr < 94.95) return { why: 'The chart reads below its 95% minimum here. Pick a higher weight, altitude or temperature.' };
    return { nr: Math.round(nr * 10) / 10 };
  };

  // Rule breaks in a move, whoever proposed it.
  T.checkMove = function (cfg, installed, move) {
    const w = [], n = cfg.blades.length, fin = T.CTRLS.reduce((o, c) => { o[c] = cfg.blades.map((_, i) => ((installed[c] && +installed[c][i]) || 0) + (+move[c][i] || 0)); return o; }, {});
    cfg.blades.forEach((b, i) => {
      if (fin.wt[i] < -1e-9) w.push(`${b.name}: removes more weight than is recorded as installed`);
      if (fin.wt[i] > cfg.ctrl.wt.max + 1e-9) w.push(`${b.name}: ${fin.wt[i]} g is over the ${cfg.ctrl.wt.max} g limit`);
      if (Math.abs(fin.tab[i]) > cfg.ctrl.tab.max + 1e-9) w.push(`${b.name}: tab would be at ${fin.tab[i]} deg, over the ${cfg.ctrl.tab.max} deg limit`);
      if (Math.abs(+move.pl[i] || 0) > cfg.ctrl.pl.maxMove) w.push(`${b.name}: pitch link move is over the ${cfg.ctrl.pl.maxMove} set in Setup`);
    });
    const on = []; fin.wt.forEach((x, i) => { if (x > 1e-9) on.push(i); });
    if (cfg.ctrl.wt.adjacentOnly && (on.length > 2 || (on.length === 2 && ![1, n - 1].includes(on[1] - on[0])))) w.push('Weights would not be on two adjacent blades only');
    const net = move.pl.reduce((a, b) => a + (+b || 0), 0), rpm = T.rpmShift(cfg, move);
    if (Math.abs(net) > 1e-9) w.push(`Pitch links have a net change of ${net > 0 ? '+' : ''}${net}: this shifts autorotation RPM${rpm == null ? '' : ` by about ${rpm > 0 ? '+' : ''}${rpm.toFixed(1)}%`}`);
    return w;
  };

  // Each blade's height change from one regime to the other, or null unless both have track.
  T.trackShift = function (now, from, to) {
    const g = r => now.find(p => p.kind === 'track' && p.regime === r), a = g(from), b = g(to);
    return a && b ? b.mean.map((h, i) => h - a.mean[i]) : null;
  };
  // Learned coefficient next to its starting value.
  T.coefficients = function (cfg, fit) {
    const o = [];
    fit.channels.forEach(c => T.CTRLS.forEach((k, i) => {
      const isT = c.kind === 'track', b = isT ? cfg.blades.length + i : 2 + 2 * i, s = c.seed[k];
      const sd = Math.sqrt(isT ? c.P[b][b] : (c.P[b][b] + c.P[b + 1][b + 1]) / 2), r = { regime: c.regime, kind: c.kind, ctrl: k, sd, kept: sd / s.sd, src: s.src };
      if (isT) r.gain = c.x[b];
      else { r.effect = Math.hypot(c.x[b], c.x[b + 1]); r.tach = mod360(-Math.atan2(c.x[b + 1], c.x[b]) / D2R); }
      o.push(r);
    }));
    return o;
  };

  // ---- MicroVib files ----
  // Blade track record (96 bytes): blade count at 0x24, then C32 heights from 0x25 and lead-lag
  // from 0x41, each about the blade mean (they sum to zero in both files on hand, which is the
  // check below). Order is blades 1-4 = Target, A, B, C
  // (confirmed by the operator). The MicroVib
  // shows track in mm or inches by a setting (both seen on its screen). The two files on hand must
  // be mm (spreads 14.07 and 82.66); whether a file saved in the inches setting holds inches is not
  // known, and no unit flag has been identified, so callers must ask when it is ambiguous.
  T.decodeTrk = function (bytes, c32) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const str = (o, n) => { let s = ''; for (let i = 0; i < n && b[o + i]; i++) s += String.fromCharCode(b[o + i]); return s; };
    if (b.length !== 96) return null;
    const n = b[0x24]; if (n < 2 || n > 4) return null; // only the 4-blade layout has been seen
    const rd = o => Array.from({ length: n }, (_, i) => c32(b, o + 4 * i));
    const h = rd(0x25), l = rd(0x41), zero = a => Math.abs(a.reduce((x, y) => x + y, 0)) < 0.01 * Math.max(1, ...a.map(Math.abs));
    if (!h.every(isFinite) || !zero(h) || !zero(l)) return null;
    return { group: str(2, 8), task: str(10, 8), when: new Date(Date.UTC(1980, 0, 1) + ((b[22] | b[23] << 8) * 86400 + (b[24] | b[25] << 8) * 2) * 1000), heights: h, leadLag: l };
  };

  // Decoded .HST (MV2.decodeHistory) to flights. A new flight starts when a task repeats; the
  // change entered against any of its tasks is the move before it, counted once.
  // `place` sends a task to another regime, e.g. { 'GND LT': 'GND 20%' }.
  T.flightsFromHistory = function (cfg, hist, split, place) {
    const flights = [], notes = [], lastOf = {}, n = cfg.blades.length; let cur = null;
    const where = {}; cfg.regimes.forEach(r => ['lat', 'vert'].forEach(k => { if (r.tasks && r.tasks[k]) where[r.tasks[k]] = [r.name, k]; }));
    hist.runs.slice().sort((a, b) => a.when - b.when).forEach(r => {
      const w = where[r.task];
      if (!w) { notes.push(`${r.task}: not a main-rotor regime in Setup, skipped`); return; }
      if (!r.verified) { notes.push(`${r.task} ${r.when.toISOString()}: failed the record checks (${r.problems.join('; ')}), skipped`); return; }
      const reg = (place && place[r.task]) || w[0], kind = w[1];
      if (!cur || (cur.data[reg] && cur.data[reg][kind])) { cur = { when: r.when, baseline: !flights.length, move: T.zeroMove(cfg), data: {} }; flights.push(cur); }
      cur.data[reg] = cur.data[reg] || {}; cur.data[reg][kind] = [r.level, r.phase];
      const prev = lastOf[r.task]; lastOf[r.task] = r;
      if (!(Math.abs(r.change.mag) > 1e-9)) return;
      const unit = (hist.group.tasks[r.taskIndex].positions[0] || {}).unit, c = unit === 'GRAMS' ? 'wt' : unit === 'TAB DG' ? 'tab' : null;
      if (!c) { notes.push(`${r.task}: a change in "${unit}" units was not imported; enter it by hand`); return; }
      if (cur.baseline) { notes.push(`${r.task}: a change before the first run in the file has nothing to compare against, skipped`); return; }
      const vec = m => m.reduce((t, x) => [t[0] + x.amount * Math.cos(x.angle * D2R), t[1] + x.amount * Math.sin(x.angle * D2R)], [0, 0]);
      const want = vec([{ amount: r.change.mag, angle: r.change.loc }]);
      let mv = prev ? prev.adj.map(([amount, angle]) => ({ amount, angle })) : [];
      const got = vec(mv);
      if (!(Math.hypot(got[0] - want[0], got[1] - want[1]) <= 0.01 * Math.abs(r.change.mag) + 1e-6)) {
        mv = split(r.change.mag, r.change.loc, cfg.blades);
        notes.push(`${r.task} ${r.when.toISOString()}: the per-blade split is not in the file; used an equivalent split onto the two nearest blades`);
      }
      const add = cfg.blades.map(() => 0); let ok = true;
      mv.forEach(m => { if (Math.abs(m.amount) < 1e-9) return; const i = cfg.blades.findIndex(b => mod360(b.angle - m.angle + 1) < 2); if (i < 0) ok = false; else add[i] += Math.round(m.amount * 100) / 100; });
      if (!ok) { notes.push(`${r.task}: change position does not match a blade, skipped`); return; }
      if (cur.move[c].some(x => x)) { if (cur.move[c].some((x, i) => Math.abs(x - add[i]) > 0.02)) notes.push(`${r.task}: change differs from the one another task recorded for the same flight; kept the first`); }
      else cur.move[c] = add;
    });
    return { flights, notes };
  };

  // ---- tail rotor ----
  // Wheel: twelve positions, at most four bolts, 25 g each with bolt and nut, 100 g in all, 0.2 IPS
  // (AN-MV2-A109 p. 6). Angles are the wheel's: 360 at the taped blade, counting against rotation.
  // Blade bolts (operator, 2026-10-22, not in the app note): washers under the head, on the leading
  // edge, and under the nut, on the trailing edge; always 5 to 16 g each, so zero
  // means not entered and that end gets no move. Effects per
  // gram are the operator's, 2026-12-24: a full 25 g wheel bolt moves 0.68 IPS at most, a blade bolt
  // gram 0.25 IPS, and a hub end about 0.25 IPS from one size to the next. MicroVib's 16 g/IPS would
  // give the wheel bolt 1.56 IPS, so only its angle, 120, is used; hence the wide spread. One scale is
  // learned for all three places, their ratios are taken as given.
  // Hub ends: always one weight each, about 15, 20 or 25 g (estimates, not weighed).
  const PER = { wheel: 0.68 / 25, bolt: 0.25, hub: 0.05 };
  const TL = T.tail = { per: PER, hubSizes: [15, 20, 25], limit: 0.2, maxBolts: 4, maxPer: 25, maxWheel: 100, minStack: 5, maxStack: 16, seed: { sens: 1 / PER.wheel, tach: 120, rel: 0.5, relRun: 1 } };
  TL.stations = Array.from({ length: 12 }, (_, i) => ({ kind: 'wheel', angle: i * 30 })).concat([[350, 0, 'head'], [10, 0, 'nut'], [170, 1, 'head'], [190, 1, 'nut']].map(([angle, blade, end]) => ({ kind: 'bolt', angle, blade, end })), [315, 135].map(angle => ({ kind: 'hub', angle })));
  TL.mult = s => PER[s.kind] / PER.wheel;
  TL.zero = () => TL.stations.map(() => 0);
  // Hour on a clock face for someone standing at the left side looking at the rotor.
  TL.clock = angle => ((360 - angle) / 30 + 12) % 12 || 12;
  const tlW = u => TL.stations.reduce((s, q, i) => { const g = (+u[i] || 0) * TL.mult(q); return [s[0] + g * Math.cos(q.angle * D2R), s[1] - g * Math.sin(q.angle * D2R)]; }, [0, 0]);
  // rel is how far the starting effect may be off. It is tight for the first move, which has nothing
  // else to go on, and loose once a move has been run: at 0.5 a move that made things worse was put down
  // to scatter, and more weight was asked for in the same place.
  TL.fit = function (runs) {
    const rel = runs.some(r => !r.baseline && r.move.some(g => +g)) ? TL.seed.relRun : TL.seed.rel;
    const none = { sens: null, tach: 0, sd: 1e-6 }, cfg = { blades: TL.stations.map(s => ({ angle: s.angle })), noise: { vib: 0.03, vibDrift: 0.03 } };
    const reg = { name: 'TR', seed: { lat: { pl: none, tab: none, wt: { sens: TL.seed.sens, tach: TL.seed.tach, sd: rel / TL.seed.sens } } } };
    const zero = TL.zero(), fl = runs.map(r => ({ baseline: r.baseline, move: { pl: zero, tab: zero, wt: r.move.map((g, i) => (+g || 0) * TL.mult(TL.stations[i])) }, data: { TR: { lat: [r.level, r.phase] } } }));
    let best = null; SCALES.forEach(s => { const r = runChannel(cfg, reg, 'lat', fl, s), ll = r.ll - 0.5 * (Math.log(s) / 0.7) ** 2; if (!best || ll > best.ll + 1e-9) best = { ll, r }; });
    const f = best.r.f, ix = [0, 1, 6, 7]; return { x: ix.map(i => f.x[i]), P: ix.map(i => ix.map(j => f.P[i][j])), score: best.r.score, learned: best.r.score.some(s => s.moved) };
  };
  const tlAt = (fit, [zr, zi]) => { const H = [[1, 0, zr, -zi], [0, 1, zi, zr]]; return { m: H.map(h => dot(h, fit.x)), v: H.map(h => quad(fit.P, h)) }; };
  TL.predict = (fit, u) => { const { m, v } = tlAt(fit, tlW(u)); return { level: Math.hypot(m[0], m[1]), phase: mod360(Math.atan2(m[1], m[0]) / D2R), sd: Math.sqrt((v[0] + v[1]) / 2) }; };
  TL.effect = fit => ({ sens: 1 / Math.hypot(fit.x[2], fit.x[3]), tach: mod360(-Math.atan2(fit.x[3], fit.x[2]) / D2R) });
  // The same fit with move u already made: what is known about the reading and the effect after it.
  TL.shift = function (fit, u) {
    const [zr, zi] = tlW(u), F = [[1, 0, zr, -zi], [0, 1, zi, zr], [0, 0, 1, 0], [0, 0, 0, 1]], FP = F.map(r => [0, 1, 2, 3].map(j => r.reduce((t, v, k) => t + v * fit.P[k][j], 0)));
    return { ...fit, x: F.map(r => dot(r, fit.x)), P: FP.map(r => F.map(q => dot(q, r))) };
  };
  // Take the last move back off and choose again from there, as one move. Keeps what its run taught.
  // Null when it cannot come off: the grams now on were corrected below it, or an end would be bare.
  TL.back = function (on, last) {
    const u = last.map(g => (g ? -g : 0)); return u.some(g => g) && !on.some((g, i) => g + u[i] < -1e-9 || (i > 11 && g > 0 && g + u[i] < 1e-9)) ? u : null;
  };
  TL.redo = function (fit, on, last, use) {
    const back = TL.back(on, last); if (!back) return null;
    const at = on.map((g, i) => Math.round((g + back[i]) * 10) / 10), f = TL.shift(fit, back), m = TL.pick(f, TL.ladder(f, at, use)); return back.map((g, i) => g + m[i]);
  };
  // Limits broken by what would be on the rotor. was: before the move, to tell an end stripped bare
  // from one never entered.
  TL.check = function (g, was) {
    const w = [], wheel = g.slice(0, 12), n = wheel.filter(x => x > 0).length, sum = wheel.reduce((a, b) => a + b, 0);
    if (n > TL.maxBolts) w.push(`${n} bolts on the wheel, ${TL.maxBolts} maximum`); if (sum > TL.maxWheel) w.push(`${+sum.toFixed(1)} g on the wheel, ${TL.maxWheel} g maximum`);
    g.forEach((x, i) => { const s = TL.stations[i], at = s.kind === 'wheel' ? `Wheel ${s.angle || 360}°` : `${s.kind === 'hub' ? 'Hub end' : 'Blade bolt'} ${s.angle}°`;
      if (x < 0) w.push(`${at}: more removed than is on it`); else if (x === 0 && s.kind !== 'wheel' && was && was[i] > 0) w.push(`${at}: cannot be left without weight`); else if (s.kind === 'wheel' && x > TL.maxPer) w.push(`${at}: ${x} g, ${TL.maxPer} g maximum with bolt and nut`); else if (s.kind === 'bolt' && x > 0 && (x < TL.minStack || x > TL.maxStack)) w.push(`${at}: ${x} g, should be ${TL.minStack} to ${TL.maxStack} g`); else if (s.kind === 'hub' && x > 0 && !TL.hubSizes.includes(x)) w.push(`${at}: ${x} g, the weights are ${TL.hubSizes.join(', ')} g`); });
    return w;
  };
  // Best move for each number of changes (0 to 4), at most two blade-bolt stacks and two wheel
  // positions, or the hub ends with one stack. A hub end always carries one of the
  // three weights (operator), so zero there means not entered and that end gets no move. Unknown effects are charged, so a first move is short. Grams carry a small cost.
  TL.ladder = function (fit, on, use) {
    const old = new Set(TL.check(on)), [vr, vi, ar, ai] = fit.x, P = fit.P, L = TL.limit;
    const ok = u => TL.check(on.map((g, i) => g + u[i]), on).every(w => old.has(w));
    const cost = u => { const { m, v } = tlAt(fit, tlW(u)); let J = (m[0] ** 2 + m[1] ** 2 + v[0] + v[1]) / L ** 2 + 4 * Math.max(0, Math.hypot(m[0], m[1]) / L - 1) ** 2; u.forEach(x => { if (x) J += 0.03 + 0.01 * x; }); return J; };
    // The weight vector that minimizes the expected square: -(conj(a) v + cov) / (|a|^2 + var a).
    const den = ar * ar + ai * ai + P[2][2] + P[3][3], want = [-(ar * vr + ai * vi + P[0][2] + P[1][3]) / den, -(ar * vi - ai * vr + P[1][2] - P[0][3]) / den];
    const best = [{ move: TL.zero(), cost: cost(TL.zero()) }], keep = u => { const n = u.filter(x => x).length; if (n > 4) return; const J = cost(u); if ((!best[n] || J < best[n].cost - 1e-12) && ok(u)) best[n] = { move: u, cost: J }; };
    const stacks = [[]], amounts = on.slice(12, 16).map(g => { const o = []; if (g) for (let t = TL.minStack; t <= TL.maxStack; t++) if (t !== g) o.push(t - g); return o; });
    if (use.bolt) for (let i = 0; i < 4; i++) amounts[i].forEach(d => { stacks.push([[12 + i, d]]); for (let j = i + 1; j < 4; j++) amounts[j].forEach(e => stacks.push([[12 + i, d], [12 + j, e]])); });
    if (use.hub && (on[16] || on[17])) {
      const h = [16, 17].map(i => [0].concat(on[i] ? TL.hubSizes.filter(z => z !== on[i]).map(z => z - on[i]) : [])), one = stacks.filter(q => q.length < 2);
      h[0].forEach(a => h[1].forEach(b => { if (a || b) one.forEach(q => stacks.push(q.concat(a ? [[16, a]] : [], b ? [[17, b]] : []))); }));
    }
    const dir = TL.stations.map(s => [Math.cos(s.angle * D2R), -Math.sin(s.angle * D2R)]), half = x => Math.round(x * 2) / 2, clip = (x, i) => Math.max(-Math.max(0, on[i]), Math.min(Math.max(0, TL.maxPer - on[i]), half(x)));
    stacks.forEach(st => {
      const u = TL.zero(); st.forEach(([i, d]) => { u[i] = d; }); keep(u); if (!use.wheel) return;
      const w = tlW(u), rx = want[0] - w[0], ry = want[1] - w[1];
      for (let i = 0; i < 12; i++) { const a = clip(rx * dir[i][0] + ry * dir[i][1], i); if (a) { const q = u.slice(); q[i] = a; keep(q); }
        for (let j = i + 1; j < 12; j++) { const D = dir[i][0] * dir[j][1] - dir[i][1] * dir[j][0]; if (Math.abs(D) < 0.4) continue; const x = clip((rx * dir[j][1] - ry * dir[j][0]) / D, i), y = clip((dir[i][0] * ry - dir[i][1] * rx) / D, j); if (x && y) { const q = u.slice(); q[i] = x; q[j] = y; keep(q); } } }
    });
    return best;
  };
  // Fewest changes predicted at or under 75% of the limit, else the fewest with 90% of the gain. Over
  // the limit, a doubtful effect alone is no reason to offer nothing: take the best move that is
  // predicted to lower the reading by 5% or more.
  TL.pick = function (fit, lad) {
    const l = lad.filter(Boolean), full = Math.min(...l.map(q => q.cost)), now = TL.predict(fit, l[0].move).level; if (now <= TL.limit) return l[0].move;
    const q = (l.find(q => TL.predict(fit, q.move).level <= 0.75 * TL.limit) || l.find(q => l[0].cost - q.cost >= 0.9 * (l[0].cost - full)));
    if (q !== l[0]) return q.move;
    const low = l.slice(1).map(r => ({ r, p: TL.predict(fit, r.move).level })).sort((a, b) => a.p - b.p)[0]; return (low && low.p <= 0.95 * now ? low.r : l[0]).move;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = T; else root.TB = T;
})(typeof window !== 'undefined' ? window : globalThis);
