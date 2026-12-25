/**
 * Sound made on the spot, with no recordings: a low drum that quickens with
 * the fighting, wind in winter, and a short call for big moments.
 */
export class Sound {
  constructor() { this.on = false; this.heat = 0; }

  /** Browsers only allow sound after a press, so this is called from a button. */
  toggle() {
    this.on = !this.on;
    if (this.on && !this.context) this.build();
    this.context[this.on ? 'resume' : 'suspend']();
    clearTimeout(this.timer);
    if (this.on) this.drum();
    return this.on;
  }

  build() {
    const c = this.context = new AudioContext();
    this.out = c.createGain();
    this.out.gain.value = 0.5;
    this.out.connect(c.createDynamicsCompressor()).connect(c.destination);
    const length = c.sampleRate * 2;
    this.noise = c.createBuffer(1, length, c.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const wind = c.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 480;
    filter.Q.value = 1.4;
    this.wind = c.createGain();
    this.wind.gain.value = 0;
    wind.connect(filter).connect(this.wind).connect(this.out);
    wind.start();
  }

  /** `heat` is 0 (quiet) to 1 (fighting everywhere). */
  mood(heat, winter, playing) {
    this.heat = playing ? heat : 0;
    if (this.on) this.wind.gain.setTargetAtTime(winter && playing ? 0.12 : 0, this.context.currentTime, 0.6);
  }

  hit(when, pitch, loud) {
    const c = this.context, wave = c.createOscillator(), gain = c.createGain();
    wave.frequency.setValueAtTime(pitch * 2, when);
    wave.frequency.exponentialRampToValueAtTime(pitch, when + 0.08);
    gain.gain.setValueAtTime(loud, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.32);
    wave.connect(gain).connect(this.out);
    wave.start(when);
    wave.stop(when + 0.35);
  }

  drum() {
    if (!this.on) return;
    const beat = 0.62 - this.heat * 0.34;
    if (this.heat > 0.02) {
      const now = this.context.currentTime + 0.03;
      this.hit(now, 52, 0.25 + this.heat * 0.6);
      if (this.heat > 0.25) this.hit(now + beat / 2, 74, this.heat * 0.35);
      if (this.heat > 0.55) this.hit(now + beat * 0.75, 98, this.heat * 0.25);
    }
    this.timer = setTimeout(() => this.drum(), beat * 1000);
  }

  /** A short call. Each kind of news has its own notes. */
  call(kind) {
    if (!this.on) return;
    const notes = {
      capital: [196, 233, 294], end: [196, 247, 294, 392], comeback: [220, 330], lead: [247, 294],
      event: [139, 131], move: [523, 659], family: [784], discovery: [523, 659, 784], settled: [294, 392],
    }[kind];
    if (!notes) return;
    const c = this.context;
    notes.forEach((pitch, i) => {
      const when = c.currentTime + 0.05 + i * 0.16;
      const wave = c.createOscillator(), soft = c.createBiquadFilter(), gain = c.createGain();
      wave.type = kind === 'move' || kind === 'family' ? 'sine' : 'sawtooth';
      wave.frequency.value = pitch;
      soft.type = 'lowpass';
      soft.frequency.value = pitch * 3;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.16, when + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.55);
      wave.connect(soft).connect(gain).connect(this.out);
      wave.start(when);
      wave.stop(when + 0.6);
    });
  }
}
