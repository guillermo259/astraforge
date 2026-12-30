export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volume = 0.45;
  private lastDeliverAt = 0;
  private lastPlaceAt = 0;
  private railChain = 0;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
  }

  setConfig(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    gainLevel: number,
    delay = 0,
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    const peak = Math.max(0.0001, gainLevel * this.volume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playPlace(isRail = false): void {
    const now = performance.now();
    if (isRail && now - this.lastPlaceAt < 260) {
      this.railChain = Math.min(10, this.railChain + 1);
    } else {
      this.railChain = 0;
    }
    this.lastPlaceAt = now;
    const pitch = isRail ? 280 + this.railChain * 28 : 190;
    this.playTone(pitch, pitch * 1.18, 0.075, 'triangle', 0.16);
    if (!isRail) {
      this.playTone(110, 72, 0.09, 'sine', 0.2);
    }
  }

  playUpgrade(): void {
    this.playTone(440, 660, 0.11, 'triangle', 0.18, 0);
    this.playTone(660, 880, 0.16, 'sine', 0.18, 0.07);
  }

  playRotate(): void {
    this.playTone(520, 440, 0.045, 'sine', 0.08);
  }

  playDelete(): void {
    this.playTone(230, 95, 0.1, 'sawtooth', 0.09);
  }

  playClick(): void {
    this.playTone(680, 620, 0.04, 'sine', 0.07);
  }

  playDeliver(): void {
    const now = performance.now();
    if (now - this.lastDeliverAt < 280) return;
    this.lastDeliverAt = now;
    const notes = [523.25, 587.33, 659.25, 783.99];
    const f = notes[Math.floor(Math.random() * notes.length)];
    this.playTone(f, f * 1.01, 0.13, 'sine', 0.06);
  }

  playTierComplete(): void {
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((f, i) => {
      this.playTone(f, f, 0.35, 'triangle', 0.16, i * 0.09);
    });
  }

  playAchievement(): void {
    this.playTone(659.25, 659.25, 0.18, 'sine', 0.14, 0);
    this.playTone(987.77, 987.77, 0.28, 'sine', 0.14, 0.1);
  }

  playMeteorIntercept(): void {
    this.playTone(920, 260, 0.18, 'sine', 0.14, 0);
  }

  playMeteorHit(): void {
    this.playTone(130, 48, 0.28, 'sawtooth', 0.18, 0);
  }

  playError(): void {
    this.playTone(180, 140, 0.11, 'square', 0.07);
  }
}
