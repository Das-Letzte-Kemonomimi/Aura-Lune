/**
 * Metronome clicks, synthesised with Web Audio.
 *
 * The clicks are their own sound stream, mixed with the music by the system sound server: the
 * engine's samples are not touched. They are scheduled on the audio clock, which is far steadier
 * than a JavaScript timer.
 */
const ACCENT_HZ = 1_600;
const BEAT_HZ = 1_000;
const CLICK_SECONDS = 0.05;
const CLICK_GAIN = 0.35;

export class Metronome {
  private ctx: AudioContext | null = null;
  private pending = new Set<OscillatorNode>();

  /** Plays a click `delayMs` from now. A downbeat (`accent`) is higher and louder. */
  click(delayMs: number, accent: boolean): void {
    if (typeof window.AudioContext !== 'function') return;
    this.ctx ??= new window.AudioContext();
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume();

    const at = ctx.currentTime + Math.max(0, delayMs) / 1000;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.frequency.setValueAtTime(accent ? ACCENT_HZ : BEAT_HZ, at);
    gain.gain.setValueAtTime(accent ? CLICK_GAIN : CLICK_GAIN * 0.7, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + CLICK_SECONDS);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.onended = () => {
      this.pending.delete(oscillator);
      gain.disconnect();
    };
    oscillator.start(at);
    oscillator.stop(at + CLICK_SECONDS);
    this.pending.add(oscillator);
  }

  /** Drops every click that has not played yet (pause, jump, end of practice). */
  cancel(): void {
    for (const oscillator of this.pending) {
      oscillator.onended = null;
      oscillator.stop();
      oscillator.disconnect();
    }
    this.pending.clear();
  }

  close(): void {
    this.cancel();
    void this.ctx?.close();
    this.ctx = null;
  }
}
