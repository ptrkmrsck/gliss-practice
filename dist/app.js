const el = id => document.getElementById(id);
// Keep the transport and motion controls within reach on small screens.
el('pitchPanel').open = !window.matchMedia('(max-width: 560px)').matches;
const option = (text, value) => new Option(text, value);
const number = id => Number(el(id).value);
const unit = id => number(id)/100;
const engine = new Instrument(settings);
const intervals = ['Tonic','m2','M2','m3','M3','P4','Tritone','P5','m6','M6','m7','M7','Octave'];
const just = [1,16/15,9/8,6/5,5/4,4/3,45/32,3/2,8/5,5/3,9/5,15/8,2];
const names = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
let pitches = [], lastTonic = 136.33;
for (const [i,j] of catalog.entries()) el('jins').add(option(j.name,i));
el('jins').value = catalog.findIndex(x=>x.name==='Rast');
el('midi').add(option('Custom Hz',''));
for(let n=16;n<=94;n++) el('midi').add(option(names[n%12]+(Math.floor(n/12)-1),n));

function loadNotes() {
  const tuning = el('tuning').value, j = catalog[number('jins')];
  const maqam = tuning === 'Maqam';
  el('jinsField').hidden = !maqam;
  pitches = maqam ? j.notes.map(([label,hz])=>({label, ratio:hz/j.notes[j.tonic][1]}))
    : Array.from({length:25},(_,i)=>{
      const offset=i-12, ratio=just[Math.abs(offset)];
      return {label:(offset<0?'−':'')+intervals[Math.abs(offset)], ratio:tuning==='12ET'?2**(offset/12):(offset<0?1/ratio:ratio)};
    });
  for (const id of ['a','b']) el(id).replaceChildren(...pitches.map((p,i)=>option(p.label,i)));
  el('a').value=maqam?j.tonic:12;
  el('b').value=maqam?(j.tonic+1<pitches.length?j.tonic+1:j.tonic-1):14;
  const note=el('pitchNote');
  if (maqam) {
    const link=document.createElement('a'); link.href=j.source; link.textContent=j.name+' reference'; link.target='_blank';link.rel='noopener';
    note.replaceChildren(link,' · Note labels are from the source diagram, transposed to your tonic.');
  } else note.textContent=tuning==='12ET'?'Twelve equal steps per octave.':'5-limit just intervals relative to the tonic.';
}
function settings() {
  const a=lastTonic*pitches[number('a')].ratio, b=lastTonic*pitches[number('b')].ratio;
  return {low:Math.min(a,b),high:Math.max(a,b),a,b,balance:unit('balance'),mode:document.querySelector('input[name=pathMode]:checked').value,reverseReturn:document.querySelector('input[name=returnCurve]:checked').value==='reverse',tonic:lastTonic,tempo:number('tempo'),length:unit('length'),curve:number('curve'),wave:el('wave').value.toLowerCase(),guide:unit('guide'),drone:unit('drone'),mix:['root','fifth','octave'].map(unit)};
}
function refresh() {
  const s=settings();
  for(const id of ['a','b']) el(id+'hz').textContent=s[id].toFixed(2)+' Hz';
  for (const id of ['a','b']) {
    const label = pitches[number(id)].label;
    el('hear-'+id).textContent = 'Hear '+label;
    el('hear-'+id).setAttribute('aria-label','Hear endpoint '+id.toUpperCase()+', '+label);
  }
  el('interval').textContent = 'Interval · '+(1200*Math.log2(s.high/s.low)).toFixed(1)+' cents';
  el('tempoOut').value=s.tempo+' BPM · '+(s.tempo/120).toFixed(2)+' Hz';
  el('lengthOut').value=Math.round(100*s.length)+'% of beat';
  el('balanceOut').value = number('balance') + ' / ' + (100-number('balance')) + '%';
  showCurve(s.curve);
  for(const id of ['guide','drone']) el(id+'Out').value=number(id)+'%';
  drawMonitor();
  engine.mix();
  el('loop').textContent=engine.looping?'End loop':'Start loop';
  el('stop').disabled=!engine.voices.length;
}
function showCurve(curve) {
  drawShapeChoices(curve);
  const percent = Math.round(Math.abs(curve) * 100 / 0.95);
  const text = percent === 0 ? 'Linear' : (curve < 0 ? 'Early ' : 'Late ') + percent + '%';
  if (el('curveOut').value !== text) el('curveOut').value = text;
}

let monitorFrame;
let curveDirty = false;
function requestMonitorFrame() {
  if (monitorFrame === undefined) monitorFrame = requestAnimationFrame(updateMonitor);
}
async function play(mode, replayOnLanding = false) {
  try {
    if(mode==='loop' && engine.looping) engine.endLoop();
    else {
      await engine.play(mode, replayOnLanding);
      requestMonitorFrame();
    }
    refresh();
  } catch(err) { engine.stop();refresh();el('status').textContent=err.message; }
}
let holdSource = null;
const hold = el('hold');
function resetHold() {
  holdSource = null;
  hold.setAttribute('aria-pressed','false');
}
function beginHold(source) {
  if (holdSource !== null) return;
  holdSource = source;
  hold.setAttribute('aria-pressed','true');
  play('up');
}
function releaseHold(source) {
  if (source !== holdSource) return;
  resetHold();
  if (engine.voices.length) play('down');
  else silence(); // Released before audio initialization completed.
}
hold.onpointerdown = event => {
  if (event.button !== 0 || holdSource !== null) return;
  hold.setPointerCapture(event.pointerId);
  beginHold(event.pointerId);
};
hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = event => releaseHold(event.pointerId);
window.addEventListener('keydown',event => {
  const holdKey = event.code === 'Space' || (event.key === 'Enter' && event.target === hold);
  if (!holdKey || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.target !== hold && event.target.closest?.('input,select,textarea,button,a,summary,[contenteditable=true]')) return;
  event.preventDefault();
  if (!event.repeat) beginHold(event.code);
});
window.addEventListener('keyup',event => {
  if (event.code === holdSource) { event.preventDefault(); releaseHold(event.code); }
});
window.addEventListener('blur',() => { if (holdSource !== null) silence(); });
for (const mode of ['loop','up','down','a','b']) {
  const button = el(mode === 'a' || mode === 'b' ? 'hear-'+mode : mode);
  button.onclick = () => { resetHold(); play(mode, mode === 'up' || mode === 'down'); };
}
function silence() { resetHold(); engine.stop();el('status').textContent='Ready';refresh(); }
el('stop').onclick=silence;
window.addEventListener('pagehide',silence);
function applyGlideSettings() {
  engine.retime();
  refresh();
}
for (const id of ['tuning','jins']) el(id).onchange = () => {
  loadNotes();
  applyGlideSettings();
};
el('midi').onchange = () => {
  if (el('midi').value === '') return;
  lastTonic = 440 * 2 ** ((number('midi') - 69) / 12);
  el('tonic').value = lastTonic.toFixed(2);
  applyGlideSettings();
};
el('tonic').oninput = () => {
  const hz = number('tonic');
  if (hz < 20 || hz > 2000 || !Number.isFinite(hz)) return;
  lastTonic = hz;
  el('midi').value = '';
  applyGlideSettings();
};
el('tonic').onblur = () => {
  if (!el('tonic').validity.valid || el('tonic').value === '') {
    el('tonic').value = lastTonic.toFixed(2);
  }
};
for (const id of ['a','b','tempo','length','balance']) el(id).oninput = applyGlideSettings;
for (const id of ['wave','guide','drone','root','fifth','octave']) el(id).oninput = refresh;
el('curve').oninput = () => {
  curveDirty = true;
  requestMonitorFrame();
};
const curveChoices = [...document.querySelectorAll('.curve-picker input')];
for (const radio of curveChoices) radio.onchange = applyGlideSettings;
let previewCurve;
function drawShapeChoices(curve) {
  if (curve === previewCurve) return;
  for (const radio of curveChoices) {
    const returning = radio.name === 'returnCurve';
    // Use an asymmetric example to keep both symmetry icons legible at neutral easing.
    if (returning && previewCurve !== undefined) continue;
    const sample = {
      low: 0, high: 1, length: 1, curve: returning ? -.55 : curve,
      mode: radio.value === 'smooth' ? 'smooth' : 'glide',
      reverseReturn: radio.value === 'reverse'
    };
    const legs = [gesture(sample,true)];
    if (returning) legs.push(gesture(sample,false));
    const path = [], marks = [];
    // Short level segments make the departure and arrival angles visible.
    const left = returning ? 3 : 12, width = 100 - 2*left;
    path.push('M2 33');
    for (const [index,leg] of legs.entries()) {
      for (const [i,[time,pitch]] of leg.entries()) {
        const x = left + width*(index+time)/legs.length;
        const y = 33-30*pitch;
        path.push('L'+x.toFixed(2)+' '+y.toFixed(2));
        if (!returning && i % 16 === 0) {
          marks.push('M'+x+' '+(y-2.3).toFixed(2)+'v4.6');
        }
      }
    }
    path.push('H98');
    el('sample-'+radio.value).setAttribute('d',path.join(' '));
    if (!returning) el('marks-'+radio.value).setAttribute('d',marks.join(' '));
  }
  previewCurve = curve;
}
let plottedShape, plotBounds;
function plotY(hz) {
  const {low,high} = plotBounds;
  return low === high ? 50 : 98 - 96 * (hz-low)/(high-low);
}
loadNotes();refresh();

function drawMonitor() {
  const now = engine.ctx?.currentTime ?? 0;
  const move = engine.moves.findLast(m => m.start <= now);
  const s = settings();
  const shape = [s.low,s.high,s.length,s.curve,s.balance,s.mode,s.reverseReturn].join('|');
  if (shape !== plottedShape) {
    const legs = [gesture(s,true),gesture(s,false)];
    const {low,high} = s;
    plotBounds = {low,high};
    const commands = [];
    for (const [i,leg] of legs.entries()) {
      const start = i === 0 ? 0 : s.balance;
      const width = i === 0 ? s.balance : 1-s.balance;
      for (const [phase,hz] of leg) {
        const x = 200 * (start + width*phase);
        const y = plotY(hz);
        if (!commands.length) commands.push('M'+x+' '+y);
        else commands.push('L'+x+' '+y);
      }
    }
    el('contour').setAttribute('d',commands.join(' '));
    el('highHz').textContent = high.toFixed(2)+' Hz';
    el('lowHz').textContent = low.toFixed(2)+' Hz';
    plottedShape = shape;
  }
  const marker = el('marker');
  marker.hidden = !move;
  if (move) {
    const phase = Math.min(1,(now-move.start)/move.beat);
    const hz = pitchAt(move.path,phase);
    const t = move.ascending ? phase*move.balance : move.balance + phase*(1-move.balance);
    marker.style.left = (100*t)+'%';
    marker.style.top = plotY(hz)+'%';
    const state = engine.looping ? 'Loop' : phase>=move.length ? 'Holding' : move.ascending ? 'Glide up' : 'Glide down';
    if (el('status').textContent !== state) el('status').textContent = state;
  }
}
function updateMonitor() {
  monitorFrame = undefined;
  if (curveDirty) {
    curveDirty = false;
    engine.retime();
    showCurve(number('curve'));
  }
  drawMonitor();
  if (engine.voices.length) requestMonitorFrame();
}
