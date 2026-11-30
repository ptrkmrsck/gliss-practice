// The same frequency envelope drives the oscillator and the guide display.
function positionAt(time, shape) {
  const t = Math.min(1, Math.max(0, time));
  const k = shape * 6;
  return k === 0 ? t : Math.expm1(k * t) / Math.expm1(k);
}

// One leg travels from its starting pitch to its destination, then holds.
function gesture(s, ascending) {
  const from = ascending ? s.low : s.high;
  const to = ascending ? s.high : s.low;
  // Negating the exponential shape reverses its easing in normalized time.
  const curve = !ascending && s.reverseReturn ? -s.curve : s.curve;
  const samples = [];
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    let v = positionAt(t, curve);
    if (s.mode === 'smooth') v = v * v * (3 - 2*v);
    samples.push([t*s.length, from + (to-from)*v]);
  }
  if (s.length < 1) samples.push([1,to]);
  return samples;
}

function pitchAt(points, phase) {
  for (let i = 1; i < points.length; i++) {
    const [t1,h1] = points[i];
    if (phase < t1) {
      const [t0,h0] = points[i-1];
      return h0 + (h1-h0)*Math.max(0,(phase-t0)/(t1-t0));
    }
  }
  return points[points.length-1][1];
}

// Locate the sounding pitch on the new leg, including its curved easing.
function phaseAtPitch(path, hz) {
  const rising = path[0][1] < path.at(-1)[1];
  if (hz === path.at(-1)[1]) return 1;
  for (let i = 1; i < path.length; i++) {
    const [t1, h1] = path[i];
    if (rising ? hz <= h1 : hz >= h1) {
      const [t0, h0] = path[i-1];
      return t0 + (t1-t0) * Math.max(0,(hz-h0)/(h1-h0));
    }
  }
  return 1;
}

function legTime(s, ascending) {
  return 120 / s.tempo * (ascending ? s.balance : 1 - s.balance);
}

class Instrument {
  constructor(read) {
    this.read = read;
    this.voices = [];
    this.moves = [];
    this.request = 0;
    this.looping = false;
  }
  async play(mode, replayOnLanding = false) {
    const ticket = ++this.request;
    this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    await this.ctx.resume();
    if (ticket !== this.request) return;
    if (this.ctx.state !== 'running') throw Error('Audio paused. Press play again.');
    const audition = mode === 'a' || mode === 'b';
    if (this.voices.length && !audition) {
      this.audition = null;
      this.redirect(mode, replayOnLanding);
      return;
    }
    const settings = this.read();
    const start = this.ctx.currentTime + .018;
    if (!this.voices.length) {
      this.voices = [settings.low, settings.tonic, settings.tonic * 1.5, settings.tonic / 2].map(hz => {
        const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
        osc.frequency.value = hz;
        gain.gain.value = 0;
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(start);
        return {osc, gain};
      });
      this.mix();
    }
    if (audition) {
      this.audition = mode;
      this.holdEndpoint(this.ctx.currentTime);
      return;
    }
    this.looping = mode === 'loop';
    this.ascending = mode !== 'down';
    this.next = start;
    this.schedule();
    if (this.looping) this.timer = setInterval(() => this.tick(), 20);
  }
  holdEndpoint(now) {
    const s = this.read();
    this.endLoop();
    this.moves = [];
    this.voices[0].osc.frequency.cancelScheduledValues(now);
    this.ascending = s[this.audition] === s.high;
    this.next = now - legTime(s,this.ascending);
    this.schedule(now);
  }
  redirect(mode, replayOnLanding) {
    const now = this.ctx.currentTime;
    const current = this.moves.findLast(move => move.start <= now) ?? this.moves[0];
    const at = Math.max(now, current.start);
    const hz = pitchAt(current.path,(at-current.start)/current.beat);
    const s = this.read();
    const loop = mode === 'loop';
    const rising = loop ? hz < s.high : mode === 'up';
    this.endLoop();
    const landed = at >= current.start + current.length * current.beat;
    const replay = replayOnLanding && landed && rising === current.ascending;
    if (replay || rising !== current.ascending) {
      const phase = replay ? 0 : phaseAtPitch(gesture(s,rising),hz);
      this.voices[0].osc.frequency.cancelScheduledValues(at);
      this.moves = [];
      this.ascending = rising;
      this.next = at - phase * legTime(s,rising);
      this.schedule(at);
    } else {
      // Keep following the current leg.
      this.next = current.start + current.beat;
      this.ascending = !rising;
    }
    if (loop) {
      this.looping = true;
      this.tick();
      this.timer = setInterval(() => this.tick(),20);
    }
  }
  schedule(resumeAt = this.next) {
    const s = this.read();
    const start = this.next, beat = legTime(s,this.ascending);
    const path = gesture(s,this.ascending);
    const param = this.voices[0].osc.frequency;
    param.setValueAtTime(pitchAt(path,(resumeAt-start)/beat),resumeAt);
    for (const [phase,hz] of path.slice(1)) {
      const at = start + beat * phase;
      if (at <= resumeAt) continue;
      param.linearRampToValueAtTime(hz,at);
    }
    this.moves = this.moves.filter(m => m.start + m.beat > this.ctx.currentTime);
    this.moves.push({start, beat, path, ascending:this.ascending, length:s.length, balance:s.balance});
    this.ascending = !this.ascending;
    this.next += beat;
  }
  retime() {
    if (!this.moves.length) return;
    if (this.audition) { this.holdEndpoint(this.ctx.currentTime); return; }
    const now = this.ctx.currentTime;
    const move = this.moves.findLast(m => m.start <= now) ?? this.moves[0];
    const phase = Math.min(1, Math.max(0, (now - move.start) / move.beat));
    const resumeAt = Math.max(now, move.start);
    // Keep the position within this beat when its duration changes.
    this.voices[0].osc.frequency.cancelScheduledValues(now);
    this.moves = [];
    this.ascending = move.ascending;
    this.next = resumeAt - phase * legTime(this.read(), move.ascending);
    this.schedule(resumeAt);
    this.tick();
  }
  tick() {
    if (!this.looping) return;
    if (this.next < this.ctx.currentTime) this.next = this.ctx.currentTime + .01;
    while (this.next < this.ctx.currentTime + .06) this.schedule();
  }
  endLoop() {
    this.looping = false;
    clearInterval(this.timer);
    const now = this.ctx.currentTime;
    const future = this.moves.find(m => m.start > now);
    if (future && this.moves.length > 1) {
      this.voices[0].osc.frequency.cancelScheduledValues(future.start);
      this.moves = this.moves.filter(m => m.start < future.start);
      const last = this.moves.at(-1);
      if (last) {
        const param = this.voices[0].osc.frequency;
        const hz = pitchAt(last.path,1);
        param.linearRampToValueAtTime(hz,future.start);
      }
    }
  }
  mix() {
    const s = this.read();
    const levels = [s.guide*.23, ...s.mix.map(n => n*s.drone*.15)];
    this.voices.forEach(({osc,gain}, i) => {
      osc.type = s.wave;
      gain.gain.setTargetAtTime(levels[i], this.ctx.currentTime,.009);
      if (i) osc.frequency.setTargetAtTime(s.tonic*[1,1,1.5,.5][i],this.ctx.currentTime,.015);
    });
  }
  clearVoices() {
    this.audition = null;
    clearInterval(this.timer);
    this.looping = false;
    this.moves = [];
    for (const {osc,gain} of this.voices) {
      const now = this.ctx.currentTime;
      gain.gain.cancelAndHoldAtTime ? gain.gain.cancelAndHoldAtTime(now) : gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0,now,.004);
      osc.stop(now+.03);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    }
    this.voices = [];
  }
  stop() { this.request++; this.clearVoices(); }
}
