import type { AudioSystemHealth, PluginHealth } from '../../../types/diagnostics';

export const plugin = (id: string, found: string[], missing_sets: string[] = []): PluginHealth => ({
  id,
  found,
  missing_sets,
});

/** A Linux system on which every check passes. For tests. */
export const HEALTHY: AudioSystemHealth = {
  output: { element: 'pulsesink', backend_name: 'PipeWire', backend_version: '1.4.2', device_count: 2 },
  engines: [
    { engine: 'RubberBand', error: null },
    { engine: 'RubberBandR3', error: null },
    { engine: 'SoundTouch', error: null },
  ],
  formats: [plugin('flac', ['flacdec']), plugin('aac', ['qtdemux', 'avdec_aac']), plugin('ape', ['avdec_ape'])],
  effects: [plugin('reverb', ['freeverb']), plugin('crossfeed', ['bs2b'])],
  streaming: plugin('streaming', ['souphttpsrc']),
  database: { problems: [], tracks_count: 4210, albums_count: 312 },
  gstreamer_version: '1.28.6',
  sample_rate: 48_000,
  channels: 2,
  audio_buffer_ms: 600,
  dsp_block_size: 1024,
  media_controls_active: true,
  media_controls_backend: 'MPRIS v2',
  waybar_ipc_active: false,
  waybar_ipc_path: '/run/user/1000/auralune/status.json',
  fifo_ipc_active: false,
  fifo_ipc_path: '/run/user/1000/auralune/control',
  bundled_plugins: false,
  capabilities: {
    platform: 'linux',
    audio_backend_label: 'PipeWire',
    media_controls_label: 'MPRIS v2 D-Bus',
    supports_card_profiles: true,
    supports_bluetooth_codecs: true,
    supports_waybar_ipc: true,
    supports_fifo_ipc: true,
    media_origin: '',
  },
};
