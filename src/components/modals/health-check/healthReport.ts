import type { AudioSystemHealth, PluginHealth } from '../../../types/diagnostics';
import { DSP_ENGINE_NAMES } from '../../../utils/dspEngines';
import { FORMAT_NAMES } from './healthModel';

/** The copied report: always English, because it goes into bug reports. */
export function healthReport(health: AudioSystemHealth, date: Date): string {
  const { output, database, capabilities: caps } = health;
  const plugin = (item: PluginHealth) =>
    `  - [${item.missing_sets.length > 0 ? 'MISSING' : 'OK'}] ${FORMAT_NAMES[item.id] ?? item.id}: ${
      item.found.join(', ') || 'nothing found'
    }${item.missing_sets.length > 0 ? ` (needs GStreamer plugins: ${item.missing_sets.join(', ')})` : ''}`;
  const count = (value: number | null) => value ?? 'unknown';

  return [
    'AURALUNE AUDIO HEALTH REPORT',
    `Date: ${date.toISOString()}`,
    `Platform: ${caps.platform}${health.bundled_plugins ? ' (bundled GStreamer)' : ''}`,
    `Sound system: ${[output.backend_name, output.backend_version].filter(Boolean).join(' ')}`,
    `Output element: ${output.element ?? 'none'}`,
    `Output devices: ${count(output.device_count)}`,
    `GStreamer: ${health.gstreamer_version}`,
    `Stream: ${health.sample_rate ? `${health.sample_rate} Hz, ${health.channels} ch` : 'nothing loaded'}`,
    `Player buffer: ${health.audio_buffer_ms} ms, DSP block: ${health.dsp_block_size} frames`,
    '',
    'DSP engines:',
    ...health.engines.map(({ engine, error }) => `  - [${error ? 'FAILED' : 'OK'}] ${DSP_ENGINE_NAMES[engine]}${error ? `: ${error}` : ''}`),
    'Formats:',
    ...health.formats.map(plugin),
    'Effects and streaming:',
    ...[...health.effects, health.streaming].map(plugin),
    '',
    `Library: ${count(database.tracks_count)} tracks, ${count(database.albums_count)} albums`,
    `Database: ${database.problems.length > 0 ? 'DAMAGED' : 'intact'}`,
    ...database.problems.map((problem) => `  - ${problem}`),
    '',
    `Media controls (${health.media_controls_backend}): ${health.media_controls_active ? 'on' : 'off'}`,
    ...(caps.supports_waybar_ipc ? [`Waybar: ${health.waybar_ipc_active ? 'on' : 'off'}`] : []),
    ...(caps.supports_fifo_ipc ? [`FIFO control: ${health.fifo_ipc_active ? 'on' : 'off'}`] : []),
  ].join('\n');
}
