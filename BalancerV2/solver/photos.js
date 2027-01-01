// MicroVib II photo review. Only the caller can write to a flight draft.
(function () {
  'use strict';
  const clean = s => s.toUpperCase().trim().replace(/\s+/g, ' ');
  function parse(blocks) {
    const lines = blocks.flatMap(b => b.paragraphs.flatMap(p => p.lines));
    const good = lines.filter(l => l.words.length && l.words.every(w => w.confidence >= 85))
      .map(l => clean(l.text));
    const unique = re => {
      const hits = good.map(s => s.match(re)).filter(Boolean);
      return hits.length === 1 ? hits[0] : null;
    };
    if (lines.some(l => /HISTORY|VIEW PLOT/.test(clean(l.text)))) return null;
    if (unique(/^ROTOR TRACKING$/)) {
      if (good.some(l => l.includes('SOLUTION RUN'))) return null;
      const spread = unique(/^(\d{1,2}\.\d{2}) (IN|MM) PTP$/);
      const rpm = unique(/^(\d{2,5}\.\d) RPM$/);
      return {kind:'track', spread:spread?.[1], unit:spread?.[2], rpm:rpm?.[1]};
    }
    if (!unique(/^SOLUTION RUN \d+$/) || !unique(/^VIBRATION PROBLEM$/)) return null;
    const reading = unique(/^(\d\.\d{3}) IN\/S AT (\d{1,3}\.\d) DEG$/);
    if (!reading || +reading[2] > 360) return null;
    const header = lines.findIndex(l=>clean(l.text)==='VIBRATION PROBLEM');
    if (header < 0 || !lines[header+1] || clean(lines[header+1].text) !== reading[0]) return null;
    const task = unique(/^(GND(?: 20%)?|HOV|\d{1,3} ?KT|MCP) (LT|VT)$|^T\/R BAL$/);
    if (!task) return null;
    return {kind:task[2] ? (task[2] === 'LT' ? 'lat' : 'vert') : 'tail',
      regime:task[1]?.replace(' KT','KT'), values:reading.slice(1)};
  }

  // The user bounds the entire graph, including its full vertical scale.
  // Reject ambiguous columns instead of choosing the darkest candidate.
  function markers(canvas, n) {
    const w = canvas.width, h = canvas.height;
    if (w < 40*n || h < 90) return null;
    const pixels = canvas.getContext('2d').getImageData(0,0,w,h).data;
    const centers = [];
    for (let i=0; i<n; i++) {
      const rows = [];
      const left = Math.round((i+.15)*w/n), right = Math.round((i+.85)*w/n);
      for (let y=0; y<h; y++) {
        const samples = [];
        for (let x=left; x<right; x++) samples.push(pixels[4*(y*w+x)+1]);
        samples.sort((a,b)=>a-b);
        rows.push(samples[Math.floor(samples.length*.8)]);
      }
      const sorted = [...rows].sort((a,b)=>a-b);
      const threshold = sorted[Math.floor(h/2)] - 45;
      const bands = [];
      for (let y=0; y<h; y++) {
        if (rows[y] >= threshold) continue;
        const start = y;
        while (y<h && rows[y]<threshold) y++;
        if (y-start >= Math.max(2,h*.012)) bands.push([start,y]);
      }
      if (bands.length !== 1) return null;
      const [a,b] = bands[0];
      if (a < .025*h || b > .975*h || b-a > .09*h) return null;
      centers.push((a+b)/2/h);
    }
    return centers;
  }

  function crop(source,x=0,y=0,w=source.width,h=source.height) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);
    return c;
  }
  let engine;
  async function read(image) {
    if (!engine) engine = (async () => {
      if (!window.photoEngine) await new Promise((resolve,reject) => {
        const s = document.createElement('script');
        s.src = 'photo-ocr/engine.js'; s.onload = resolve; s.onerror = reject;
        document.head.append(s);
      });
      const worker = await window.photoEngine();
      await worker.setParameters({tessedit_pageseg_mode:'11'});
      return worker;
    })();
    const worker = await engine;
    const pass = async c => parse((await worker.recognize(c,{}, {blocks:true})).data.blocks || []);
    const first = await pass(image);
    if (!first) return null;
    const copy = crop(image), ctx = copy.getContext('2d');
    ctx.filter = 'grayscale(1) contrast(160%)';
    ctx.drawImage(image,0,0);
    const second = await pass(copy);
    if (!second || second.kind !== first.kind) return null;
    if (first.kind !== 'track') return JSON.stringify(first) === JSON.stringify(second) ? first : null;
    for (const key of ['spread','unit','rpm']) if (first[key] !== second[key]) delete first[key];
    return first;
  }

  window.setupPhotos = function ({config,targets,unit,context}) {
    const $ = id => document.getElementById(id);
    const dialog = $('photoReview'), list = $('photoList');
    let session, items = [], pending = 0;
    const fields = item => targets(item.target);
    function refresh() {
      let ready = 0;
      for (const item of items) {
        const {target, values, status, check} = item;
        const inputs = fields(item);
        let problem = '';
        if (item.busy) problem = 'Reading photo…';
        else if (item.error) problem = item.error;
        else if (!values) problem = 'Unclear · No reading imported. Rotate, crop or retake.';
        else if (!target) problem = 'Choose the flight condition.';
        else if (items.some(other => other !== item && other.target === target && other.values))
          problem = 'Conflict · Multiple photos for this measurement. Remove duplicates.';
        else if (!inputs.length || inputs.length !== values.length || inputs.some(x=>x.value !== '' || x.validity.badInput))
          problem = 'Conflict · Worksheet already contains a value. Nothing will be replaced.';
        check.disabled = !!problem;
        if (problem) check.checked = false;
        status.className = problem ? 'warn' : '';
        status.textContent = problem || (check.checked ? 'Reviewed' : 'Compare every value with the display.');
        if (check.checked) ready++;
      }
      $('photoApply').disabled = !!pending || !ready;
      $('photoApply').textContent = 'Copy reviewed to draft (' + ready + ')';
      $('photoCount').textContent = pending ? pending + ' remaining' : items.length + ' photos';
    }
    function track(item, result) {
      const box = item.details, blades = config().blades;
      box.innerHTML = '<p>Rotor tracking · RPM <b></b></p><label>Condition<select><option value="">Choose…</option></select></label> ' +
        '<label>Display units<select><option value="">Choose…</option><option>IN</option><option>MM</option></select></label> ' +
        '<label>Graph ±<input type="number" min="0" step="any"></label> <label>Displayed PTP<input type="number" min="0" step="any"></label>' +
        '<p>Confirm the units and scale. Select the full graph from its top left to bottom right, excluding labels and borders. Check blade order and all marker lines.</p>' +
        '<button type="button">Select graph</button><p class="bars"></p>';
      box.querySelector('b').textContent = result.rpm || 'unclear';
      const [reg,u] = box.querySelectorAll('select'), [scale,ptp] = box.querySelectorAll('input');
      config().regimes.forEach((r,i)=>reg.add(new Option(r.name,i)));
      if (item.row != null) reg.value = item.row;
      u.value = result.unit || ''; ptp.value = result.spread || '';
      let centers;
      function update() {
        item.check.checked = false;
        item.target = reg.value === '' ? '' : reg.value + ':track';
        item.values = null;
        item.error = 'Track incomplete · Check scale, PTP, units and graph.';
        const out = box.querySelector('.bars');
        out.textContent = '';
        if (centers === null) item.error = 'Unclear blade markers · Select again or retake.';
        if (centers && u.value && +scale.value>0 && ptp.value !== '' && +ptp.value>=0) {
          const heights = centers.map(y=>(1-2*y)*Number(scale.value));
          const spread = Math.max(...heights)-Math.min(...heights);
          if (!Number.isFinite(spread) || Math.abs(spread-Number(ptp.value)) > .011)
            item.error = 'Conflict · Graph spread differs from PTP. Check crop and scale.';
          else {
            item.error = '';
            item.values = heights.map(x=>+(x*(u.value==='IN'?25.4:1)/(unit()==='in'?25.4:1)).toFixed(3));
            out.textContent = 'Estimated ' + unit() + ' · ' + blades.map((b,i)=>b.name+' '+item.values[i]).join(' / ');
          }
        }
        refresh();
      }
      box.oninput = update;
      box.querySelector('button').onclick = () => {
        centers = undefined; update();
        selectArea(item,(graph,x,y)=>{
          centers = markers(graph,blades.length);
          if (centers) {
            const g = item.canvas.getContext('2d');
            g.strokeStyle = '#ff5c00'; g.lineWidth = Math.max(2,item.canvas.width/500);
            centers.forEach((cy,i)=>{
              g.strokeRect(x+i*graph.width/blades.length,y+cy*graph.height,graph.width/blades.length,1);
            });
          }
          update();
        });
      };
      update();
    }

    function selectArea(item,done) {
      const c = item.canvas, ctx = c.getContext('2d');
      ctx.drawImage(item.source,0,0);
      item.hint.textContent = 'Tap top left, then bottom right.';
      let first;
      c.onclick = e => {
        const rect = c.getBoundingClientRect();
        const x = Math.round((e.clientX-rect.left)*c.width/rect.width);
        const y = Math.round((e.clientY-rect.top)*c.height/rect.height);
        if (!first) {
          first = [x,y]; ctx.fillStyle = '#ff5c00'; ctx.fillRect(x-4,y-4,9,9);
          item.hint.textContent = 'Tap bottom right.'; return;
        }
        c.onclick = null; item.hint.textContent = '';
        ctx.drawImage(item.source,0,0);
        const [a,b] = first;
        if (x-a < 50 || y-b < 40) { item.hint.textContent = 'Invalid selection. Try again.'; return; }
        done(crop(item.source,a,b,x-a,y-b),a,b);
      };
    }
    let queue = Promise.resolve();
    function scan(item,prepare) {
      item.values = null; item.target = ''; item.error = ''; item.busy = true;
      item.details.replaceChildren(); item.hint.textContent = ''; item.canvas.onclick = null;
      item.card.querySelectorAll('.tools button').forEach(b=>b.disabled=true);
      pending++; refresh();
      queue = queue.then(async()=>{
        if (!items.includes(item)) return;
        try {
          item.source = await prepare();
          if (!items.includes(item)) return;
          const image = item.source, c = item.canvas;
          c.width = image.width; c.height = image.height;
          c.getContext('2d').drawImage(image,0,0);
          let timer, r;
          try {
            r = await Promise.race([read(image), new Promise((_,reject)=>{
              timer = setTimeout(()=>reject(new Error('Scan timed out')), 60000);
            })]);
          } finally { clearTimeout(timer); }
          if (!items.includes(item) || !r) return;
          if (r.kind === 'track') {
            if (item.row === 'tail') item.error = 'Conflict · Expected a tail measurement.';
            else track(item,r);
            return;
          }
          const index = config().regimes.findIndex(reg=>reg.name === r.regime);
          item.details.textContent = (r.kind === 'tail' ? 'Tail rotor' : r.regime + ' ' + (r.kind === 'lat'?'lateral':'vertical')) +
            ' · ' + r.values[0] + ' IPS at ' + r.values[1] + '°';
          if (r.kind !== 'tail' && index < 0) item.error = 'Unknown condition for this aircraft.';
          else if (r.regime === 'GND' && item.row !== 'tail') {
            // A GND task name alone cannot distinguish flat pitch from raised collective.
            const select = document.createElement('select');
            select.add(new Option('Confirm ground condition…',''));
            config().regimes.forEach((reg,i)=>{
              if (['GND','GND 20%'].includes(reg.name) && (item.row == null || item.row === i))
                select.add(new Option(reg.name,i));
            });
            if (select.options.length === 1) item.error = 'Conflict · Expected a different condition.';
            else {
              item.values = r.values;
              item.details.append(document.createElement('br'),select);
              select.onchange = ()=>{
                item.check.checked = false;
                item.target = select.value === '' ? '' : select.value + ':' + r.kind;
                refresh();
              };
            }
          }
          else if (item.row != null && item.row !== (r.kind === 'tail'?'tail':index))
            item.error = 'Conflict · Photo does not match the selected row.';
          else {
            item.target = r.kind === 'tail' ? 'tail' : index + ':' + r.kind;
            item.values = r.values;
          }
        } catch {
          item.error = 'Could not read photo. Check the file and local OCR files.';
          if (engine) engine.then(w=>w.terminate(),()=>{});
          engine = null;
        } finally {
          if (items.includes(item)) {
            item.busy = false; pending--;
            item.card.querySelectorAll('.tools button').forEach(b=>b.disabled=!item.source);
            refresh();
          }
        }
      });
    }

    function add(files,row) {
      if (!dialog.open) {
        session = context(); dialog.showModal();
      }
      for (const file of files) {
        const card = document.createElement('article');
        card.innerHTML = '<div><canvas></canvas><div class="tools row"><button>Rotate ↻</button><button>Crop screen</button><button>Zoom</button></div><small></small></div>' +
          '<div><strong></strong><div class="reading"></div><p role="status"></p><label class="in"><input type="checkbox">I verified the flight, task and values</label> <button class="remove">Remove</button></div>';
        card.querySelector('strong').textContent = file.name;
        const item = {card,row,canvas:card.querySelector('canvas'),hint:card.querySelector('small'),
          details:card.querySelector('.reading'),check:card.querySelector('input'),status:card.querySelector('p')};
        items.push(item); list.append(card);
        item.check.onchange = refresh;
        const [rotate,trim,zoom] = card.querySelectorAll('.tools button');
        rotate.onclick = () => scan(item,()=>{
          const s = item.source, c = document.createElement('canvas');
          c.width = s.height; c.height = s.width;
          const g = c.getContext('2d'); g.translate(c.width,0); g.rotate(Math.PI/2); g.drawImage(s,0,0);
          return c;
        });
        trim.onclick = () => {
          item.check.checked = false; item.values = null; item.details.replaceChildren();
          item.error = 'Select the entire screen, including the task and run.'; refresh();
          selectArea(item,img=>scan(item,()=>img));
        };
        zoom.onclick = () => showImage(item.canvas);
        card.querySelector('.remove').onclick = () => {
          if (item.busy) pending--;
          items.splice(items.indexOf(item),1); card.remove(); refresh();
        };
        scan(item,async()=>{
          const bitmap = await createImageBitmap(file);
          try {
            const c = document.createElement('canvas');
            const factor = Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
            c.width = bitmap.width*factor; c.height = bitmap.height*factor;
            c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height);
            return c;
          } finally { bitmap.close(); }
        });
      }
    }

    function showImage(c) {
      $('photoZoom').querySelector('div').replaceChildren(crop(c));
      $('photoZoom').showModal();
    }
    $('photoZoom').querySelector('button').onclick = ()=>$('photoZoom').close();
    $('photoZoom').onclose = ()=>$('photoZoom').querySelector('div').replaceChildren();
    function discard() {
      items = []; pending = 0; list.replaceChildren(); dialog.close();
    }
    $('photoCancel').onclick = discard;
    dialog.oncancel = discard;
    $('photoApply').onclick = () => {
      refresh();
      if (pending || context() !== session) return discard();
      const selected = items.filter(item=>item.check.checked);
      for (const item of selected) {
        const inputs = fields(item);
        const proof = item.source;
        inputs.forEach((x,i)=>{
          x.value = item.values[i];
          x.dispatchEvent(new Event('input',{bubbles:true}));
          const source = document.createElement('button');
          source.type = 'button'; source.className = 'proof'; source.textContent = 'Photo';
          source.onclick = ()=>showImage(proof);
          x.after(source);
          x.addEventListener('input',()=>source.remove(),{once:true});
        });
        item.card.querySelector('.remove').click();
      }
      if (!items.length) discard();
    };
    $('photoImport').onclick = ()=>$('photoFiles').click();
    $('photoFiles').onchange = e => {
      add([...e.target.files],null); e.target.value = '';
    };
    let row;
    document.addEventListener('click',e=>{
      const button = e.target.closest('[data-camera]');
      if (!button) return;
      row = button.dataset.camera === 'tail' ? 'tail' : +button.dataset.camera;
      $('photoCapture').click();
    });
    $('photoCapture').onchange = e => {
      add([...e.target.files],row); e.target.value = '';
    };
  };
})();
