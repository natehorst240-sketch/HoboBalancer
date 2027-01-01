// The update button, over HTTP with the 10 minute caching GitHub Pages uses.
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright'), dir = path.resolve(__dirname, '..');
let bad = 0; const ok = (v, m) => { console.log((v ? 'ok   ' : 'FAIL ') + m); if (!v) bad++; };
(async () => {
  const extra = {}; let down = false;
  const srv = http.createServer((q, r) => { const f = path.basename(q.url.split('?')[0]); if (down || !['flight.html', 'tb.js', 'mv2.js'].includes(f)) { r.writeHead(down ? 503 : 404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('js') ? 'text/javascript' : 'text/html', 'cache-control': 'max-age=600' }); r.end(fs.readFileSync(path.join(dir, f), 'utf8') + (extra[f] || '')); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${srv.address().port}/flight.html?v=2`, browser = await chromium.launch();
  try {
    const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
    const open = async () => { await p.goto('about:blank'); await p.goto(url); await p.waitForTimeout(600); }, shown = () => p.isVisible('#update');
    await open(); ok(!(await shown()), 'quiet when up to date'); await open(); ok(!(await shown()), 'quiet when opened again');
    await p.click('#next'); await p.fill('#ent [data-r="2"][data-k="lat"][data-i="0"]', '0.31');
    extra['tb.js'] = '\nwindow.NEWER = 1;'; await open();
    ok(!(await p.evaluate(() => window.NEWER)) && await shown(), 'an old saved copy opens, and the button shows');
    ok(await p.$eval('#update', e => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; }), 'button fits a phone');
    down = true; await p.click('#update'); await p.waitForFunction(() => /Could not get/.test(document.querySelector('#msg').textContent)); ok(await p.isEnabled('#update'), 'no connection: says so and can be tapped again'); down = false;
    await Promise.all([p.waitForNavigation(), p.click('#update')]); await p.waitForTimeout(400);
    ok(await p.evaluate(() => window.NEWER) === 1 && !(await shown()), 'one tap loads the new version and the button goes away'); ok(await p.inputValue('#ent [data-r="2"][data-k="lat"][data-i="0"]') === '0.31', 'typed readings are kept');
    extra['flight.html'] = '<!-- newer -->'; await p.evaluate(() => { const t = Date.now() + 120000; Date.now = () => t; document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(400); ok(await shown(), 'found when coming back to a page left open');
    const q = await (await browser.newContext()).newPage(); await q.goto(url); await q.waitForTimeout(300); ok(!(await q.isVisible('#update')), 'a first visit is not asked to update'); ok(!errors.length, 'no page errors ' + errors.join('; '));
  } finally { await browser.close(); srv.close(); }
  process.exit(bad ? 1 : 0);
})();
