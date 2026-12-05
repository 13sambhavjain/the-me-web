// Tiny Web Audio synth (no files): an arcade-style engine (RPM through gears with upshift drops, an
// uneven firing "chug", random pitch drift, tyre squeal, reverse whine), relay click, boot arpeggio,
// TesterPresent horn, soft thuds. Muted by default; the AudioContext is created lazily the
// first time sound is enabled (the UI calls setMuted(false) from a click = user gesture).

interface Engine {
  osc: OscillatorNode[]; filter: BiquadFilterNode; out: GainNode; lfo: OscillatorNode;
  whine: OscillatorNode; whineGain: GainNode; skid: AudioBufferSourceNode; skidFilter: BiquadFilterNode; skidGain: GainNode;
}

/** Top speed (u/s) of each gear; index 0 = standstill. The car tops out at 15, boosted ~25. */
const GEARS = [0, 3.5, 7, 11, 15.6, 30];

export class Synth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private eng: Engine | null = null;
  private rpm = 900;
  private gear = 1;
  private wobble = 0;
  private lastT = 0;
  private noise: AudioBuffer | null = null;
  muted = true;
  private resumeHandler = () => { void this.ctx?.resume(); };

  setMuted(m: boolean) {
    this.muted = m;
    if (!m && !this.ctx) this.init();
    if (this.ctx && this.master) {
      if (!m) void this.ctx.resume();
      this.master.gain.setTargetAtTime(m ? 0 : 0.6, this.ctx.currentTime, 0.05);
    }
  }

  private init() {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    // noise buffer for clicks / thuds
    const len = Math.floor(ctx.sampleRate * 0.25);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);

    // engine: saw (firing freq) + square sub-octave + quiet triangle overtone → low-pass (opens with
    // load) → amplitude "chug" from a slow LFO (uneven firing) → out
    const osc = (type: OscillatorType, f: number) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
    const lvl = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.Q.value = 2.2; filter.frequency.value = 300;
    const am = lvl(0.72);
    const out = lvl(0);
    const oscs = [osc('sawtooth', 30), osc('square', 15), osc('triangle', 60)];
    [0.55, 0.4, 0.18].forEach((v, i) => oscs[i].connect(lvl(v)).connect(filter));
    filter.connect(am).connect(out).connect(this.master);
    const lfo = osc('sine', 7);
    lfo.connect(lvl(0.28)).connect(am.gain);
    // reverse gear whine
    const whine = osc('sine', 600);
    const whineGain = lvl(0);
    whine.connect(whineGain).connect(this.master);
    // tyre squeal: looped noise through a resonant band-pass
    const sq = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const sd = sq.getChannelData(0);
    for (let i = 0; i < sd.length; i++) sd[i] = Math.random() * 2 - 1;
    const skid = ctx.createBufferSource();
    skid.buffer = sq; skid.loop = true;
    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass'; skidFilter.frequency.value = 1700; skidFilter.Q.value = 6;
    const skidGain = lvl(0);
    skid.connect(skidFilter).connect(skidGain).connect(this.master);
    [...oscs, lfo, whine].forEach((o) => o.start());
    skid.start();
    this.eng = { osc: oscs, filter, out, lfo, whine, whineGain, skid, skidFilter, skidGain };
    window.addEventListener('pointerdown', this.resumeHandler);
    window.addEventListener('keydown', this.resumeHandler);
  }

  private get live() { return !!this.ctx && !this.muted && this.ctx.state === 'running'; }

  /**
   * Engine sound for this frame. `forward` = signed forward speed (reverse whine), `drift` = tyres sliding.
   * RPM climbs through the gears and drops on each upshift, like an arcade racer, so it never drones.
   */
  motor(speed: number, throttle: number, opts: { forward?: number; drift?: boolean } = {}) {
    const e = this.eng;
    if (!this.ctx || !e) return;
    const t = this.ctx.currentTime;
    const now = performance.now() / 1000;            // page clock: keeps moving even if audio is suspended
    const dt = Math.min(0.1, Math.max(0.001, now - this.lastT));
    this.lastT = now;
    const sp = Math.abs(speed);
    const load = Math.min(1, Math.abs(throttle));
    // gear selection with hysteresis
    while (this.gear < GEARS.length - 1 && sp > GEARS[this.gear] + 0.2) this.gear++;
    while (this.gear > 1 && sp < GEARS[this.gear - 1] - 0.5) this.gear--;
    const lo = GEARS[this.gear - 1], hi = GEARS[this.gear];
    const frac = Math.min(1, Math.max(0, (sp - lo) / (hi - lo)));
    const target = sp < 0.3 ? 850 + load * 700 : 1400 + frac * 4600 + load * 300;
    // quick to rise, quicker to fall: an upshift reads as a clear drop
    this.rpm += (target - this.rpm) * (1 - Math.exp(-dt * (target > this.rpm ? 8 : 16)));
    // slow random drift so it is never a pure, uniform tone
    this.wobble = (this.wobble + (Math.random() - 0.5) * dt * 3) * Math.exp(-dt * 2);
    const f = (this.rpm / 60) * 2 * (1 + this.wobble * 0.06);
    e.osc[0].frequency.setTargetAtTime(f, t, 0.025);
    e.osc[1].frequency.setTargetAtTime(f / 2, t, 0.025);
    e.osc[2].frequency.setTargetAtTime(f * 2.01, t, 0.025);
    e.lfo.frequency.setTargetAtTime(f / 4 + 2, t, 0.05);
    e.filter.frequency.setTargetAtTime(180 + load * 700 + this.rpm * 0.1, t, 0.06);
    const vol = this.muted ? 0 : sp < 0.3 && load < 0.05 ? 0.014 : 0.022 + load * 0.03 + frac * 0.012;
    e.out.gain.setTargetAtTime(vol, t, 0.08);
    const rev = Math.max(0, -(opts.forward ?? 0));
    e.whine.frequency.setTargetAtTime(420 + rev * 95, t, 0.05);
    e.whineGain.gain.setTargetAtTime(this.muted || rev < 0.4 ? 0 : 0.008 + Math.min(1, rev / 6) * 0.01, t, 0.06);
    e.skidFilter.frequency.setTargetAtTime(1500 + Math.min(1, sp / 15) * 700, t, 0.05);
    e.skidGain.gain.setTargetAtTime(this.muted || !opts.drift ? 0 : 0.045, t, opts.drift ? 0.03 : 0.08);
  }

  silenceMotor() {
    const e = this.eng;
    if (!this.ctx || !e) return;
    const t = this.ctx.currentTime;
    for (const g of [e.out, e.whineGain, e.skidGain]) g.gain.setTargetAtTime(0, t, 0.05);
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number) {
    if (!this.ctx || !this.master) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(this.master);
    o.start(start);
    o.stop(start + dur + 0.02);
  }

  private burst(start: number, dur: number, freq: number, q: number, vol: number) {
    if (!this.ctx || !this.master || !this.noise) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(start);
    src.stop(start + dur + 0.02);
  }

  relay() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.03, 2400, 3, 0.7);
    this.burst(t + 0.045, 0.025, 1800, 3, 0.45);
  }

  boot() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, t + i * 0.07, 0.16, 'square', 0.06));
    this.tone(1567.98, t + 0.3, 0.35, 'triangle', 0.05);
  }

  horn() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.tone(740, t, 0.12, 'square', 0.08);
    this.tone(988, t + 0.13, 0.12, 'square', 0.08);
    this.tone(740, t + 0.3, 0.1, 'square', 0.05);
    this.tone(988, t + 0.41, 0.16, 'square', 0.05);
  }

  thud(v: number) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.12, 180 + Math.random() * 120, 1.2, Math.min(0.6, 0.1 + v * 0.05));
  }

  chime() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    [1046.5, 1318.5].forEach((f, i) => this.tone(f, t + i * 0.09, 0.22, 'sine', 0.06));
  }

  /** Boost pad: rising filtered-noise whoosh + a quick upward blip. */
  boost() {
    if (!this.live || !this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(500, t);
    f.frequency.exponentialRampToValueAtTime(3200, t + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.27);
    this.tone(660, t, 0.08, 'square', 0.04);
    this.tone(990, t + 0.06, 0.12, 'square', 0.04);
  }

  /** Bug fixed: a squelch, then a tiny "test passed" blip. */
  squash() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.09, 420, 1.6, 0.45);
    this.tone(523.25, t + 0.08, 0.09, 'triangle', 0.06);
    this.tone(1046.5, t + 0.16, 0.14, 'triangle', 0.06);
  }

  /** Countdown beep (go = the long high one). */
  beep(go = false) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.tone(go ? 1174.66 : 587.33, t, go ? 0.32 : 0.14, 'square', 0.06);
  }

  gate() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.tone(880, t, 0.1, 'sine', 0.07);
    this.tone(1318.5, t + 0.07, 0.16, 'sine', 0.07);
  }

  finish(best: boolean) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    const notes = best ? [523.25, 659.25, 783.99, 1046.5, 1318.5] : [523.25, 659.25, 783.99];
    notes.forEach((f, i) => this.tone(f, t + i * 0.09, 0.22, 'square', 0.055));
  }

  dispose() {
    window.removeEventListener('pointerdown', this.resumeHandler);
    window.removeEventListener('keydown', this.resumeHandler);
    try { this.eng?.osc.forEach((o) => o.stop()); this.eng?.lfo.stop(); this.eng?.whine.stop(); this.eng?.skid.stop(); } catch { /* already stopped */ }
    void this.ctx?.close();
    this.ctx = null;
  }
}
