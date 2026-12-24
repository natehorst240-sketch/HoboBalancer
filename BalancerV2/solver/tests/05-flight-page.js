const { chromium } = require('playwright'); const path = require('path'), S = path.resolve(__dirname, '..', '..');
(async () => {
  const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1200, height: 900 } })).newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); const answers = []; p.on('dialog', d => (answers.length && !answers.shift() ? d.dismiss() : d.accept('N123')));
  const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) process.exitCode = 1; }, txt = s => p.$eval(s, e => e.textContent), cell = (r, k, i) => `#ent [data-r="${r}"][data-k="${k}"][data-i="${i}"]`;
  // Go to the tab that holds a control before using it, as a person would.
  const press = p.click.bind(p); for (const m of ['click', 'fill', 'selectOption']) { const raw = p[m].bind(p); p[m] = async (s, ...a) => { const t = await p.$eval(s, e => { const q = e.closest('.pane'); return q && q.hidden ? q.id.slice(2) : ''; }); if (t) await press(`#tabs [data-t="${t}"]`); return raw(s, ...a); }; }
  await p.goto('file://' + (process.env.PAGE || S + '/solver/flight.html'));
  const shown = () => p.$$eval('.pane', a => a.filter(e => !e.hidden).map(e => e.id).join());
  ok(await shown() === 'p-setup' && await p.isVisible('#marks input') && await p.isVisible('#tu button') && !(await p.isVisible('#plan')), 'opens on setup, moves out of sight');
  await p.click('#next'); ok(await shown() === 'p-balance', 'setup leads to the flight entry');
  await p.click('#saveF'); ok(/at least one/.test(await txt('#msg')), 'empty flight refused');
  await p.fill(cell(0, 'lat', 0), '0.4'); await p.click('#saveF'); ok(/both level and phase/.test(await txt('#msg')), 'level without phase refused');
  await p.fill(cell(0, 'lat', 1), '200'); for (let i = 0; i < 4; i++) await p.fill(cell(2, 'track', i), String([18, 0, 0, 0][i])); await p.click('#saveF');
  ok(/TARGET.*shorten/.test(await txt('#doList')), 'high blade shortened: ' + await txt('#doList')); ok(/add|g/.test(await txt('#doList')), 'weight proposed');
  ok(/shorten, barrel counterclockwise/.test(await txt('#doList')), 'barrel direction shown');
  ok(await p.$eval('#inst', t => [...t.rows].map(r => r.cells.length).join()) === '5,5,5' && await p.$$eval('#inst [data-i]', a => a.every(e => e.closest('td').cellIndex === +e.dataset.i + 1 && e.closest('tr').rowIndex === (e.dataset.k === 'tab' ? 1 : 2))), 'installed boxes sit under their blade and beside their label');
  await p.fill('#marks [data-m="0"]', 'red <b>'); await p.dispatchEvent('#marks [data-m="0"]', 'change');
  ok(/TARGET \(red <b>\)/.test(await txt('#doList')) && /TARGET \(red/.test(await txt('#ent')), 'own blade mark shown beside the position');
  ok(/★/.test(await txt('#alts')) && /Best 1 change/.test(await txt('#alts')), 'fewest-changes choices shown: ' + await txt('#alts')); ok(/No forward-speed/.test(await txt('#status')), 'says a forward speed is still needed');
  { const li = async () => (await p.$$('#doList li')).length; await p.click('[data-a="n1"]'); ok(await li() === 1 && await p.$$eval('#plan input', a => a.filter(x => +x.value).length) === 1, 'one change is one change'); await p.click('[data-a="best"]'); }
  await p.fill('#plan [data-k="tab"][data-i="0"]', '2'); await p.fill('#plan [data-k="pl"][data-i="0"]', '-1'); ok(/opposite ways/.test(await txt('#chk')), 'opposing tab and link warned'); ok(/0\.5° to 1° at a time/.test(await txt('#chk')), 'large tab move cautioned'); await p.click('[data-a="best"]');
  const before = await txt('#pred'); await p.fill('#plan [data-k="wt"][data-i="0"]', '200'); ok(await txt('#pred') !== before, 'typing a move changes the prediction');
  await p.fill('#plan [data-k="wt"][data-i="2"]', '200'); ok(/two adjacent/.test(await txt('#chk')), 'non-adjacent weights warned');
  await p.click('[data-a="best"]'); await p.click('#made'); ok(await p.$eval('#mvT [data-k="pl"][data-i="0"]', e => +e.value) < 0, 'move carried to next flight');
  await p.reload(); ok(await p.$eval('#mvT [data-k="pl"][data-i="0"]', e => +e.value) < 0, 'draft survives reload');
  await p.fill(cell(0, 'lat', 0), '0.1'); await p.fill(cell(0, 'lat', 1), '190'); await p.click('#saveF'); ok(/typical miss/.test(await txt('#scN')), 'scorecard filled');
  await p.click('#acNew'); ok(await shown() === 'p-setup', 'new aircraft starts on setup'); ok(await p.$eval('#ac', e => e.value) === 'N123' && /No flights/.test(await txt('#log')), 'new aircraft starts empty');
  await p.setInputFiles('#mv', S + '/profiles/A1090021.HST'); await p.waitForFunction(() => /imported/.test(document.querySelector('#msg').textContent)); ok(/8 flights imported/.test(await txt('#msg')), 'history imported');
  ok(/under GND\. /.test(await txt('#msg')), 'ground runs placed at flat pitch');
  await p.setInputFiles('#mv', S + '/profiles/A1090021.HST'); await p.waitForFunction(() => /already/.test(document.querySelector('#msg').textContent)); ok(true, 'second import refused');
  await press('#tabs [data-t="balance"]');
  await p.setInputFiles('#mv', S + '/profiles/PLOT0101.TRK'); await p.waitForSelector('#tGo'); ok(/spread 14\.07/.test(await txt('#trk')), 'track file read'); await p.click('#tGo'); ok(Math.abs(await p.$eval(cell(3, 'track', 2), e => +e.value) - 6.738) < 0.002, 'track placed in 80KT, mm');
  await p.click('#tu [data-u="in"]'); ok(Math.abs(await p.$eval(cell(3, 'track', 2), e => +e.value) - 0.265) < 0.001 && await p.$eval('[data-p="limits.track"]', e => +e.value) === 0.5, 'inches view converts entry and limit');
  await p.click('#tu [data-u="mm"]'); ok(await p.$eval('[data-p="limits.track"]', e => +e.value) === 12.7, 'mm view shows the 12.7 mm limit');
  await p.setInputFiles('#mv', S + '/profiles/731H1.TRK'); await p.waitForFunction(() => /Over 50 mm/.test(document.querySelector('#trk').textContent)); ok(true, 'extreme track file flagged'); await p.click('#tNo');
  const small = [...require('fs').readFileSync(S + '/profiles/PLOT0101.TRK')]; for (let i = 0; i < 4; i++) small[0x28 + 4 * i] -= 3; // heights / 8: 1.76 spread
  await p.setInputFiles('#mv', { name: 'SMALL.TRK', mimeType: 'application/octet-stream', buffer: Buffer.from(small) }); await p.waitForFunction(() => /SMALL/.test(document.querySelector('#trk').textContent)); await p.click('#tGo'); ok(/unit first/.test(await txt('#msg')), 'ambiguous track unit must be chosen');
  await p.selectOption('#tU', 'in'); await p.click('#tGo'); ok(Math.abs(await p.$eval(cell(3, 'track', 2), e => +e.value) - 6.7375 / 8 * 25.4) < 0.01, 'inches file converted');
  await p.click('#acNew'); await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('hobo-flight')); const n = JSON.parse(JSON.stringify(o.ac.N123)); n.cfg.regimes = n.cfg.regimes.filter(r => r.name !== 'GND 20%'); n.cfg.regimes[0].weight = 1; delete n.cfg.gnd20; n.flights = []; o.ac.OLD = n; o.cur = 'OLD'; localStorage.setItem('hobo-flight', JSON.stringify(o)); });
  await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('hobo-flight')), c = o.ac.OLD.cfg; delete c.amm; delete c.regimes[0].latWeight; c.regimes[0].weight = 0.5; delete c.tabTrk; c.regimes[3].seed.track.tab = { gain: 0, sd: 0.05, src: 'guess' }; c.ctrl.wt.max = 400; c.regimes[0].seed.lat.wt = { sens: 320, tach: 340, sd: 0.4 / 320, src: 'doc' }; localStorage.setItem('hobo-flight', JSON.stringify(o)); });
  await p.reload(); ok(/GND 20%/.test(await txt('#ent')), 'older saved setup gains the 20% torque row');
  ok(await p.$eval('#cfg', e => { const c = JSON.parse(e.value); return c.regimes[0].weight === 1 && c.regimes[0].latWeight === 0.5 && c.regimes[0].seed.lat.wt.sens === 500 && c.regimes[3].seed.track.tab.gain === 0.12 && c.ctrl.wt.max === 800; }), 'older saved setup gets the manual starting values');
  await p.fill('#aT', '0'); await p.fill('#aP', '0'); ok(/Enter temperature/.test(await txt('#aN')), 'zero counts as entered, weight still asked for'); await p.fill('#aW', '6400');
  const nr = +(await txt('#aN')).match(/NR([\d.]+)%/)[1]; ok(Math.abs(nr - (await p.evaluate(() => window.TB.autoTarget(0, 0, 6400 / 2.20462262).nr))) < 1e-9, 'target from OAT, altitude and pounds: ' + nr);
  await p.fill('#aM', String(nr + 4)); ok(/FAIL: 4\.0% too fastLengthen all four pitch links equally by about 6\.0/.test(await txt('#aR')), 'autorotation overspeed fails: ' + await txt('#aR')); await p.fill('#aM', String(nr - 2)); ok(/PASS/.test(await txt('#aR')), 'exactly 2% low passes'); await p.fill('#aM', (nr - 2.1).toFixed(1)); ok(/FAIL.*slowShorten/.test(await txt('#aR')), 'just past 2% low fails');
  await p.selectOption('#aU', 'kg'); ok(/No target.*2000 to 3200 kg/.test(await txt('#aN')) && !(await txt('#aR')), 'pounds typed as kilograms give no target'); await p.selectOption('#aU', 'lb'); await p.reload(); ok(await shown() === 'p-auto' && /FAIL/.test(await txt('#aR')), 'tab and numbers survive reload');
  await p.selectOption('#gAt', 'GND 20%'); await p.setInputFiles('#mv', S + '/profiles/A1090021.HST'); await p.waitForFunction(() => /under GND 20%/.test(document.querySelector('#msg').textContent)); ok(await p.$$eval('#cV [data-c]', a => a.map(e => e.dataset.c).join()) === 'GND 20%', 'ground runs can go under 20% torque');
  // Tail rotor: positions on the drawing, one full round, and the record of what is on.
  await p.click('#tlS'); ok(/both the vibration and the phase/.test(await txt('#msg')), 'tail run needs level and phase');
  { const c = i => p.$eval(`#tlF [data-s="${i}"] circle`, e => [+e.getAttribute('cx'), +e.getAttribute('cy')]), [w0, w90, w180, w270, h350, , h170] = await Promise.all([0, 3, 6, 9, 12, 13, 14].map(c)), n10 = await c(13);
    ok(w0[1] < w180[1] && w90[0] < w270[0], '360 on top, 90 on the left as seen from the left side'); ok(h350[0] > n10[0] && h350[1] < w0[1] && h170[1] > w180[1] && h170[0] < w180[0], 'bolt heads on the leading edges'); }
  await p.fill('#tlL', '0.6'); await p.fill('#tlP', '150'); await p.click('#tlS'); ok(/over the 0.2 IPS limit/.test(await txt('#tlN')) && /First move/.test(await txt('#tlN')), 'tail run judged');
  await p.click('#tlO [data-o="wheel"]'); const mv = await txt('#tlD'); ok(/Add [\d.]+ g at Wheel 270° \(3 o'clock\)/.test(mv), 'wheel move named by angle and by clock: ' + mv);
  await p.click('#tlF [data-s="0"]'); await p.fill('#tlA', '30'); await p.dispatchEvent('#tlA', 'change'); ok(/25 g maximum/.test(await txt('#tlC')), 'overweight bolt warned'); await p.click('#tlO [data-o="wheel"]');
  await p.click('#tlK'); ok(/Moved since the last run/.test(await txt('#tlM')) && !(await p.isVisible('#tlK')), 'move waits for the next run'); await p.reload(); ok(await shown() === 'p-tail' && /Moved since/.test(await txt('#tlM')), 'tail tab and move survive reload');
  await p.fill('#tlL', '0.15'); await p.fill('#tlP', '170'); await p.click('#tlS'); ok(/within the 0.2 IPS limit/.test(await txt('#tlN')) && /Learned from your runs/.test(await txt('#tlQ')) && await p.$eval('#tlF [data-s="9"]', e => +e.textContent) > 0, 'second run learns, weight shown as installed');
  { // A first move that made it worse: take it off, and choose again from what the run showed.
    const keep = await p.evaluate(() => localStorage['hobo-flight']); await p.click('#tlU'); await p.fill('#tlL', '0.95'); await p.fill('#tlP', '150'); await p.click('#tlS');
    const was = await p.evaluate(() => { const a = JSON.parse(localStorage['hobo-flight']), r = a.ac[a.cur].tail.runs; return r[r.length - 1].move; }), label = i => p.$eval(`#tlF [data-s="${i}"]`, e => e.getAttribute('aria-label')), k = was.findIndex(x => x);
    ok(/did not help/.test(await txt('#tlR')) && await p.getAttribute('#tlO [data-o="redo"]', 'aria-pressed') === 'true' && /Remove/.test(await txt('#tlD')) && /Add/.test(await txt('#tlD')), 'a move that did not help comes off and new weight is chosen: ' + await txt('#tlD'));
    await p.click('#tlO [data-o="off"]'); ok(new RegExp(`${was[k]} g on now, change -${was[k]} g`).test(await label(k)), 'the last move alone can come off');
    await p.click('#tlK'); ok(/ 0 g on now/.test(await label(k)), 'old weight is gone after the move'); await p.click('#tlX'); await p.click('#tlO [data-o="redo"]'); ok(/Remove/.test(await txt('#tlD')), 'undo brings the choices back');
    await p.evaluate(v => { localStorage['hobo-flight'] = v; }, keep); await p.reload(); }
  await p.click('#tlU'); ok(/Moved since/.test(await txt('#tlM')) && await p.$eval('#tlL', e => e.value) === '0.15', 'last run can be reopened'); await p.click('#tlS');
  ok(await p.evaluate(() => { const k = 'hobo-flight', o = JSON.parse(localStorage.getItem(k)); return o.ac[o.cur].tail.runs.length === 2 && o.ac[o.cur].tail.draft.move.length === 18; }), 'tail runs are in the saved data a backup copies');
  ok(/blade bolt ends 350°, 10°, 170°, 190°; hub ends 315°, 135°/.test(await txt('#tlY')) && !(await p.$('#tlO [data-o="bolt"]')), 'asks for the ends not entered');
  await p.click('#tlF [data-s="12"]'); ok(/not entered yet/.test(await txt('#location')) && !/0 g now/.test(await txt('#location')), 'a blank end is not shown as 0 g'); ok(await p.isDisabled('#tlA'), 'no bolt change before its weight is entered'); await p.fill('#tlW', '6'); await p.dispatchEvent('#tlW', 'change'); ok(!/350/.test(await txt('#tlY')) && await p.isVisible('#tlO [data-o="bolt"]'), 'bolt end entered');
  await p.fill('#tlA', '-3'); await p.dispatchEvent('#tlA', 'change'); ok(/Blade bolt 350°: 3 g, should be 5 to 16 g/.test(await txt('#tlC')), 'under 5 g warned'); await p.fill('#tlA', '-6'); await p.dispatchEvent('#tlA', 'change'); await p.click('#tlK'); ok(/350°: cannot be left without weight/.test(await txt('#tlC')) && /cannot be left/.test(await txt('#msg')) && await p.isVisible('#tlK'), 'an end cannot be stripped bare'); await p.fill('#tlW', '0'); await p.dispatchEvent('#tlW', 'change');
  // One tap must be enough to move to the next box after a change.
  { const next = async (from, to) => { await p.click(from); await p.keyboard.press('Control+A'); await p.keyboard.type('7'); await p.click(to); return p.$eval(to, e => e === document.activeElement); };
    ok(await next('#tlW', '#tlA') && await p.isEnabled('#tlA'), 'one tap from weight on now to change'); await p.click('#tlF [data-s="3"]'); ok(await next('#tlW', '#tlA') && await next('#tlA', '#tlW'), 'and back');
    await p.fill('#tlW', '0'); await p.click('#tlF [data-s="12"]'); ok(await p.$eval('#tlI', e => e.value) === '12', 'one tap on the picture after a change'); await p.fill('#tlW', '0'); await p.dispatchEvent('#tlW', 'change');
    await p.click('#tabs [data-t="setup"]'); await p.evaluate(() => { document.querySelectorAll('#p-setup details').forEach(d => { d.open = true; }); }); const s0 = await p.evaluate(() => localStorage.getItem('hobo-flight'));
    ok(await next('#marks [data-m="0"]', '#marks [data-m="1"]') && await next('#inst [data-k="tab"][data-i="0"]', '#inst [data-k="tab"][data-i="1"]') && await next('#lim [data-p="ctrl.wt.step"]', '#lim [data-p="ctrl.wt.max"]'), 'one tap between setup boxes');
    await p.evaluate(v => localStorage.setItem('hobo-flight', v), s0); await p.reload(); await p.click('#tabs [data-t="tail"]'); }
  await p.click('#tlF [data-s="16"]'); ok(/Hub end 315/.test(await p.$eval('#tlI', e => e.selectedOptions[0].textContent)), 'hub end can be picked');
  ok(!(await p.$('#tlO [data-o="hub"]')), 'no hub option before a size is entered'); ok(await p.isDisabled('#tlA'), 'no hub change before its size is entered'); await p.selectOption('#tlW', '20'); ok(await p.isVisible('#tlO [data-o="hub"]') && /20/.test(await p.$eval('#tlF [data-s="16"]', e => e.textContent)), 'hub size entered'); ok(!/not entered/.test(await txt('#tlA')), 'a hub end cannot be left empty');
  await p.selectOption('#tlA', { label: 'large ≈25 g' }); ok(/Swap medium ≈20 g for large ≈25 g at Hub end 315/.test(await txt('#tlD')), 'hub swap named: ' + await txt('#tlD')); await p.selectOption('#tlW', '0');
  await p.evaluate(() => { const k = 'hobo-flight', o = JSON.parse(localStorage.getItem(k)), t = o.ac[o.cur].tail; [t.start, t.draft.move].concat(t.runs.map(r => r.move)).forEach(m => { m.length = 16; }); localStorage.setItem(k, JSON.stringify(o)); });
  await p.reload(); ok(await p.$$eval('#tlH tr', r => r.length) === 3 && await p.$('#tlF [data-s="17"]') !== null, 'saves without hub ends still load');
  // Editing one box after a reload must not round the others.
  { const auto = () => p.evaluate(() => { const o = JSON.parse(localStorage.getItem('hobo-flight')); return o.ac[o.cur].auto; });
    await p.fill('#aT', '-20'); await p.fill('#aP', '0'); await p.fill('#aW', '7054.55'); await p.reload(); const a = await auto(); await p.fill('#aM', '107'); const b = await auto();
    ok(a.kg === b.kg && a.oat === b.oat && a.pa === b.pa && b.meas === 107 && /Target NR/.test(await txt('#aN')), 'editing NR leaves weight, temperature and altitude alone'); await p.fill('#aT', '0'); }
  await p.fill('#aP', '3000'); await p.fill('#aW', '6600'); ok(/above its 110% maximum.*goes up to about \d{4} lb/.test(await txt('#aN')), 'off the top of the chart: ' + await txt('#aN'));
  await p.click('#demo'); ok(!/No forward-speed/.test(await txt('#status')), 'forward speed present in the example');
  ok(await p.$$eval('#cV svg', a => a.length) === 3 && await p.$$eval('#cS svg', a => a.length) === 5 && await p.$$eval('#cS > div:first-child svg g', a => a.length) === 4 && /TARGET \/ BLD B/.test(await txt('#pairs')), 'three polar charts, pair table, and a four-blade tracker per condition');
  ok(await p.locator('#ent small').count() > 0, 'previous readings visible in the entry sheet');
  await p.click('#rotor [data-blade="2"] text');
  ok(await p.evaluate(() => document.activeElement.matches('#plan [data-i="2"]')), 'rotor selects matching blade column');
  await p.click('#trace [data-series="1"]');
  ok(await p.locator('#trace g').first().evaluate(g => +g.style.opacity < 1), 'isolating one track dims the others');
  await p.fill('#plan [data-k="wt"][data-i="0"]', '10'); ok(await p.$eval('#trace [data-series="1"]', e => e.getAttribute('aria-pressed')) === 'true' && await p.locator('#trace g').first().evaluate(g => +g.style.opacity < 1), 'isolated blade stays isolated after an edit'); await p.click('#trace [data-series="1"]');
  { const cells = await p.evaluate(() => { document.querySelector('#zero').click(); const q = document.querySelector('#plan [data-k="wt"][data-i="0"]'), out = []; [0, 5, 100, 400, 800].forEach(v => { q.value = v; q.oninput(); document.querySelectorAll('#profile td').forEach((t, i) => { const m = t.textContent.match(/([\d.]+) → ([\d.]+)/); if (m && i % 4 !== 3) out.push([+m[2], !!t.querySelector('.warn')]); }); }); return out; });
    ok(cells.some(c => c[1]) && cells.some(c => !c[1]) && cells.every(([v, red]) => v === 0.2 || red === v > 0.2), 'profile is red only over the limit'); }
  { const fills = () => p.$$eval('#rotor [data-blade] g path:first-child', a => a.map(e => getComputedStyle(e).fill)), rgb = v => p.evaluate(q => { const e = document.createElement('i'); e.style.color = `var(--${q})`; document.body.append(e); const r = getComputedStyle(e).color; e.remove(); return r; }, v);
    ok(new Set(await fills()).size === 1 && /no color set/.test(await txt('#rotor')), 'blades are gray until their colors are set');
    await p.click('#tabs [data-t="setup"]'); for (const [i, k] of ['yellow', 'blue', 'white', 'red'].entries()) await p.selectOption(`#marks [data-c="${i}"]`, k);
    await p.click('#tabs [data-t="balance"]'); const want = await Promise.all(['yellow', 'blue', 'white', 'red'].map(rgb)); ok((await fills()).join() === want.join() && /TARGET \(yellow\)/.test(await txt('#trace')), 'blades take the colors set for this aircraft');
    const cn = await p.$$eval('#cV .vals i', a => [...new Set(a.map(e => getComputedStyle(e).backgroundColor))]); ok(cn.length === 3 && !cn.some(x => want.includes(x)), 'flight conditions never use a blade color');
    await p.click('#tabs [data-t="setup"]'); await p.selectOption('#marks [data-c="0"]', 'red'); ok((await p.$$eval('#marks select', a => a.map(e => e.value))).join() === 'red,blue,white,yellow', 'picking a used color swaps the two blades'); await p.reload(); ok(await p.$eval('#marks [data-c="0"]', e => e.value) === 'red', 'blade colors are saved');
    await p.fill('#marks [data-m="1"]', 'S/N 12'); await p.dispatchEvent('#marks [data-m="1"]', 'change'); await p.click('#tabs [data-t="balance"]'); ok(/BLD A \(blue, S\/N 12\)/.test(await txt('#trace')), 'color and mark shown together'); }
  { const v = p.viewportSize(); await p.setViewportSize({ width: 390, height: 844 }); ok(await p.$eval('#profile', e => e.scrollWidth <= e.clientWidth), 'whole flight profile fits a phone'); await p.click('#tabs [data-t="setup"]'); ok(await p.$eval('#inst', e => e.offsetWidth <= e.parentElement.clientWidth), 'all four installed blades fit a phone');
    await p.click('#tabs [data-t="tail"]'); ok(await p.$$eval('.orientation > span', a => { const r = a.map(e => e.getBoundingClientRect()); return r[0].right <= r[1].left + 1 && r[1].right <= r[2].left + 1 && Math.abs(r[0].top - r[2].top) < 1; }), '90 stays left and 270 right on a phone'); await p.click('#tabs [data-t="balance"]'); await p.setViewportSize(v); }
  const beforeProfile = await txt('#profile');
  await p.fill('#plan [data-k="tab"][data-i="0"]', '3'); ok(beforeProfile !== await txt('#profile'), 'profile follows what-if edits'); ok(/open up TARGET \(red\) and BLD B \(white\)/.test(await txt('#chk')), 'widening tab move warned'); await p.click('[data-a="best"]'); ok(!/open up/.test(await txt('#chk')), 'recommendation does not widen'); const d = process.env.SHOTS; if (d) { await p.screenshot({ path: d + '/wide.png', fullPage: true }); await p.setViewportSize({ width: 390, height: 844 }); await p.screenshot({ path: d + '/phone.png', fullPage: true }); }
  { const st = () => p.evaluate(() => { const o = JSON.parse(localStorage.getItem('hobo-flight')); return o.ac[o.cur]; }), rows = async () => (await st()).flights.length, inst = () => p.$$eval('#inst input', a => a.map(x => +x.value).join());
    // editing survives a reload and a change of aircraft, and never turns into a new flight
    await p.fill(cell(0, 'lat', 0), '0.77'); const n = await rows(), was = await inst();
    await p.click('#log [data-e="1"]'); await p.fill(cell(0, 'lat', 0), '0.21'); await p.reload(); ok(/Editing flight 2/.test(await txt('#entT')), 'edit mode survives reload');
    const me = await p.$eval('#ac', e => e.value); await p.selectOption('#ac', 'N123'); await p.selectOption('#ac', me); ok(/Editing flight 2/.test(await txt('#entT')), 'edit mode survives switching aircraft');
    await p.click('#log [data-d="0"]'); ok(await rows() === n && /Finish or cancel/.test(await txt('#msg')), 'no deleting in the middle of an edit');
    await p.click('#saveF'); ok(await rows() === n && await inst() === was && (await st()).flights[1].data.GND.lat[0] === 0.21, 'edited flight is updated, not added again');
    ok(await p.$eval(cell(0, 'lat', 0), e => e.value) === '0.77', 'unsaved new-flight readings come back after an edit');
    // deleting keeps moves that are on the aircraft
    for (const v of ['0.18', '0.15']) { await p.fill('#mvT [data-k="wt"][data-i="0"]', '30'); await p.fill(cell(0, 'lat', 0), v); await p.fill(cell(0, 'lat', 1), '100'); await p.click('#saveF'); }
    const tot = await inst(); await p.click('#log [data-d="2"]'); ok(await inst() === tot && (await st()).flights[2].move.wt[0] === 60, 'deleted flight hands its real move to the next one');
    answers.push(true, false); await p.click('#log [data-d="1"]'); ok(await inst() !== tot && (await st()).flights[1].move.wt[0] === 60, 'moves never made come off the totals');
    const t2 = await inst(); await p.click('#log [data-d="0"]'); ok(await inst() === t2 && (await st()).flights[0].baseline, 'deleting the starting point keeps installed totals'); }
  await p.setViewportSize({ width: 390, height: 844 }); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways page scroll on a phone');
  ok(!errs.length, 'no page errors ' + errs.join('; ')); await b.close();
})();
