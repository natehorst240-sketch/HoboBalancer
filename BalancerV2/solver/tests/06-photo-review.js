// Real offline OCR smoke test plus deterministic recognition and review edge cases.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.FLIGHT_URL || pathToFileURL(path.resolve(__dirname,'../flight.html')).href);
    await page.click('#next');
    const make = async graph => {
      const data = await page.evaluate(graph => {
        const c = document.createElement('canvas');
        c.width = 1000; c.height = 600;
        const g = c.getContext('2d');
        g.fillStyle = 'white'; g.fillRect(0,0,1000,600);
        g.fillStyle = 'black'; g.font = 'bold 36px monospace';
        if (graph) {
          [360,240,300,300].forEach((y,i)=>g.fillRect(140+200*i,y-6,120,12));
        } else {
          ['HOV LT     SOLUTION RUN 1','VIBRATION PROBLEM','0.028 IN/S AT 75.9 DEG',
            'ADD TRIAL ADJUSTMENT','7.48 GRAMS AT BLD A (90)'].forEach((s,i)=>g.fillText(s,40,65+i*85));
        }
        return c.toDataURL().split(',')[1];
      },graph);
      return {name:'screen.png', mimeType:'image/png', buffer:Buffer.from(data,'base64')};
    };
    const photo = await make(false);
    const load = async files => {
      await page.setInputFiles('#photoFiles',files);
      await page.waitForFunction(()=>document.querySelector('#photoCount').textContent.includes('photos'),null,{timeout:60000});
    };
    const ips = '#ent [data-r="2"][data-k="lat"][data-i="0"]';
    const apply = async () => {
      await page.check('#photoList input[type=checkbox]');
      await page.click('#photoApply');
    };
    await load(photo);
    assert.match(await page.innerText('#photoList'),/0.028 IPS at 75.9°/);
    assert.equal(await page.inputValue(ips),'');
    assert(await page.isDisabled('#photoApply'));
    await apply();
    assert.equal(await page.inputValue(ips),'0.028');
    assert.equal(await page.inputValue(ips.replace('i="0"','i="1"')),'75.9');
    await page.locator('.proof').first().click();
    assert(await page.isVisible('#photoZoom canvas'));
    await page.click('#photoZoom button');
    console.log('ok   actual OCR separates the measured pair from the correction and waits for review');

    // Replace only the recognition backend to exercise low confidence and disagreement.
    await page.reload();
    await page.evaluate(()=>{
      window.photoEngine = async()=>({
        setParameters:async()=>{},
        recognize:async()=>{
          const lines = window.outputs.shift();
          return {data:{blocks:[{paragraphs:[{lines:lines.map(text=>({
            text,words:[{confidence:text.includes('?')?40:96}]
          }))}]}]}};
        }
      });
    });
    const feed = outputs=>page.evaluate(o=>window.outputs=o,outputs);
    const solution = ['HOV LT','SOLUTION RUN 1','VIBRATION PROBLEM','0.123 IN/S AT 121.0 DEG'];
    await feed([solution,solution]);
    await load(photo);
    assert.match(await page.innerText('#photoList'),/already contains/);
    assert(await page.isDisabled('#photoApply'));
    await page.click('#photoCancel');
    assert.equal(await page.inputValue(ips),'0.028');
    const tail = ['T/R BAL',...solution.slice(1)];
    await feed([tail,tail,tail,tail]);
    await load([photo,photo]);
    assert.equal(await page.locator('#photoList input:disabled').count(),2);
    await page.locator('.remove').first().click();
    await apply();
    assert.equal(await page.inputValue('#tlP'),'121.0');
    console.log('ok   existing entries and duplicate targets are protected');

    await feed([solution,[...solution.slice(0,3),'0.123 IN/S AT 122.0 DEG'],
      [...solution.slice(0,3),'0.1?3 IN/S AT 121.0 DEG'],['HISTORY','VIEW PLOT'],
      [...solution.slice(0,3),'0.08 WTS AT 259.9 DEG']]);
    await load([photo,photo,photo,photo]);
    assert.equal(await page.locator('#photoList input:disabled').count(),4);
    await page.click('#photoCancel');
    console.log('ok   disagreements, obscured digits, history and suggestion-only photos stay blank');

    const track = ['ROTOR TRACKING','1.00 IN PTP','384.1 RPM'];
    await feed([track,track]);
    await load(await make(true));
    await page.locator('.reading select').first().selectOption('2');
    await page.locator('.reading input').first().fill('2');
    await page.getByText('Select graph',{exact:true}).click();
    await page.locator('#photoList canvas').evaluate(c=>{
      const r=c.getBoundingClientRect();
      for (const [x,y] of [[.1,.1],[.9,.9]]) c.dispatchEvent(new MouseEvent('click',
        {clientX:r.left+x*r.width,clientY:r.top+y*r.height}));
    });
    const ptp = page.locator('.reading input').last();
    await ptp.fill('1.85');
    assert.match(await page.innerText('#photoList'),/differs from PTP/);
    assert(await page.isDisabled('#photoApply'));
    await ptp.fill('1.00');
    assert.match(await page.innerText('#photoList'),/Estimated/);
    await apply();
    assert.equal(await page.locator('#ent [data-r="2"][data-k="track"]').evaluateAll(xs=>xs.filter(x=>x.value!=='').length),4);
    assert.deepEqual(errors,[]);
    console.log('ok   graph extraction checks PTP and requires explicit review');
  } finally { await browser.close(); }
})();
