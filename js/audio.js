// シンプルな WebAudio 効果音（音声ファイルなし）
export class Sfx {
  constructor() { this.ctx = null; this.muted = false; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(ctx.destination);

    // ホワイトノイズ
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // 水しぶき・風切り音（ループ）
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    this.rushFilter = ctx.createBiquadFilter(); this.rushFilter.type = 'lowpass'; this.rushFilter.frequency.value = 600;
    this.rushGain = ctx.createGain(); this.rushGain.gain.value = 0;
    src.connect(this.rushFilter); this.rushFilter.connect(this.rushGain); this.rushGain.connect(this.master);
    src.start();
  }

  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.6; }

  // speed: 0..1
  rush(level, bright = 0.5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rushGain.gain.setTargetAtTime(Math.min(0.5, level * 0.45), t, 0.08);
    this.rushFilter.frequency.setTargetAtTime(300 + bright * 2600, t, 0.1);
  }

  beep(freq = 660, dur = 0.12, type = 'square', vol = 0.18, when = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }

  splash(size = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(200, t + 0.8 * size);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.7 * Math.min(1.4, size), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.9 * size);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + 1.2 * size);
  }

  whoosh() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2400, t + 0.35);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0, t); g.gain.linearRampToValueAtTime(0.4, t + 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + 0.6);
  }

  // 落下時の「ひゅ〜」
  fall() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(200, t + 1.6);
    g.gain.setValueAtTime(0.15, t); g.gain.linearRampToValueAtTime(0.001, t + 1.7);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 1.8);
  }

  jingle(good = true) {
    const notes = good ? [523, 659, 784, 1046, 784, 1046] : [392, 349, 311, 262];
    notes.forEach((n, i) => this.beep(n, 0.18, 'triangle', 0.16, i * 0.13));
  }
}
