import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { soundscapeEngine } from './soundscapeAudio';

describe('soundscapeAudio', () => {
  beforeEach(() => {
    localStorage.clear();
    soundscapeEngine.setMasterVolume(0.5);
    soundscapeEngine.setChannelVolume('rain', 0);
    soundscapeEngine.setChannelVolume('vinyl', 0);
    soundscapeEngine.setChannelVolume('campfire', 0);
    soundscapeEngine.setChannelVolume('wind_chimes', 0);
    soundscapeEngine.setChannelVolume('cafe_brown', 0);
  });

  it('updates channel volumes and clamps out-of-bounds inputs', () => {
    soundscapeEngine.setChannelVolume('rain', 0.8);
    expect(soundscapeEngine.getVolumes().rain).toBe(0.8);

    soundscapeEngine.setChannelVolume('rain', 1.5);
    expect(soundscapeEngine.getVolumes().rain).toBe(1.0);

    soundscapeEngine.setChannelVolume('rain', -0.2);
    expect(soundscapeEngine.getVolumes().rain).toBe(0.0);
  });

  describe('following the particle effect', () => {
    it('plays rain with the rain effect', () => {
      soundscapeEngine.setAutoSyncEnabled(true);
      soundscapeEngine.syncWithVisualAmbience('rain');
      expect(soundscapeEngine.getVolumes().rain).toBe(0.7);
    });

    it('leaves the sounds alone for an effect without one, or when it is off', () => {
      const before = { ...soundscapeEngine.getVolumes() };
      soundscapeEngine.setAutoSyncEnabled(true);
      soundscapeEngine.syncWithVisualAmbience('bokeh');
      soundscapeEngine.setAutoSyncEnabled(false);
      soundscapeEngine.syncWithVisualAmbience('rain');
      expect(soundscapeEngine.getVolumes()).toEqual(before);
    });
  });

  describe('master on/off switch', () => {
    const suspend = vi.fn();
    const resume = vi.fn();

    // Minimal Web Audio stand-in: every node factory returns a chainable no-op node.
    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      sampleRate = 44100;
      destination = {};
      constructor() {
        return new Proxy(this, {
          get: (target, prop: string) => {
            if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
            if (prop === 'createBuffer') {
              return (_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
            }
            if (prop.startsWith('create')) {
              const node: Record<string, unknown> = new Proxy(
                { connect: () => node, start: vi.fn(), stop: vi.fn() },
                { get: (t, p: string) => (p in t ? (t as Record<string, unknown>)[p] : new Proxy({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, {})) },
              );
              return () => node;
            }
            return undefined;
          },
        });
      }
      suspend() {
        this.state = 'suspended';
        suspend();
        return Promise.resolve();
      }
      resume() {
        this.state = 'running';
        resume();
        return Promise.resolve();
      }
    }

    beforeEach(() => {
      vi.useFakeTimers();
      suspend.mockClear();
      resume.mockClear();
      vi.stubGlobal('AudioContext', FakeAudioContext);
      window.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
      soundscapeEngine.setEnabled(true);
    });

    afterEach(() => {
      soundscapeEngine.stop();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('pauses all layers when switched off and restores the exact mix when switched on', () => {
      soundscapeEngine.setChannelVolume('rain', 0.7);
      soundscapeEngine.setChannelVolume('vinyl', 0.4);
      soundscapeEngine.setMasterVolume(0.6);
      expect(soundscapeEngine.isSoundscapeActive()).toBe(true);
      const mix = soundscapeEngine.getVolumes();

      soundscapeEngine.setEnabled(false);
      expect(soundscapeEngine.getIsMuted()).toBe(true);
      expect(soundscapeEngine.isSoundscapeActive()).toBe(false);
      expect(suspend).toHaveBeenCalled();
      expect(soundscapeEngine.getVolumes()).toEqual(mix);

      soundscapeEngine.setEnabled(true);
      expect(soundscapeEngine.getIsMuted()).toBe(false);
      expect(soundscapeEngine.isSoundscapeActive()).toBe(true);
      expect(resume).toHaveBeenCalled();
      expect(soundscapeEngine.getVolumes()).toEqual(mix);
    });

    it('stops random one-shot events while off and reschedules them when back on', () => {
      soundscapeEngine.setChannelVolume('rain', 0.7);
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      soundscapeEngine.setEnabled(false);
      expect(vi.getTimerCount()).toBe(0);

      soundscapeEngine.setEnabled(true);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
    });

    it('resumes even while an earlier suspend is still on its way', () => {
      soundscapeEngine.setChannelVolume('rain', 0.7);
      // A real context keeps reporting `running` until the audio thread has gone to sleep.
      const delayedSuspend = vi.spyOn(FakeAudioContext.prototype, 'suspend').mockImplementation(() => Promise.resolve());
      soundscapeEngine.setChannelVolume('rain', 0);
      expect(delayedSuspend).toHaveBeenCalled();
      resume.mockClear();
      soundscapeEngine.setChannelVolume('rain', 0.7);
      expect(resume).toHaveBeenCalled();
      delayedSuspend.mockRestore();
    });

    it('persists the switch state with the other soundscape settings', () => {
      soundscapeEngine.setChannelVolume('rain', 0.5);
      soundscapeEngine.setEnabled(false);
      const saved = JSON.parse(localStorage.getItem('auralune_soundscape_settings') ?? '{}');
      expect(saved.isMuted).toBe(true);
      expect(saved.volumes.rain).toBe(0.5);
    });
  });
});
