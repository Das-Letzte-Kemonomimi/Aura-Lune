import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  RefreshCw,
  Cpu,
  Layers,
  Database,
  Radio,
  Volume2,
} from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { type Language, getTranslations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import { type PlatformCapabilities, usePlatformCapabilities } from '../../utils/platform';
import { Button, Callout, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../ui';

export interface AudioCodecStatus {
  format: string;
  decoder: string;
  available: boolean;
}

export interface AudioSystemHealth {
  pipewire_active: boolean;
  pipewire_version: string | null;
  audio_backend_active?: boolean;
  audio_backend_name?: string;
  audio_backend_version?: string | null;
  sample_rate: number;
  channels: number;
  audio_buffer_ms: number;
  dsp_block_size: number;
  rubberband_available: boolean;
  soundtouch_available: boolean;
  gstreamer_version: string;
  codecs: AudioCodecStatus[];
  db_status: string;
  tracks_count: number;
  albums_count: number;
  mpris_active: boolean;
  media_controls_active?: boolean;
  media_controls_backend?: string;
  waybar_ipc_active: boolean;
  fifo_ipc_active: boolean;
  waybar_ipc_path: string;
  fifo_ipc_path: string;
  capabilities?: PlatformCapabilities;
}

interface AudioHealthCheckModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
}

export const AudioHealthCheckModal: React.FC<AudioHealthCheckModalProps> = ({
  isOpen,
  onClose,
  currentLang = 'en',
}) => {
  const t = getTranslations(currentLang);
  const defaultCaps = usePlatformCapabilities();
  const [loading, setLoading] = useState<boolean>(true);
  const titleId = useId();
  const [health, setHealth] = useState<AudioSystemHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const fetchHealth = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<AudioSystemHealth>('get_audio_system_health');
      setHealth(res);
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchHealth();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const caps = health?.capabilities ?? defaultCaps;
  const backendActive = health?.audio_backend_active ?? health?.pipewire_active ?? false;
  const backendName = health?.audio_backend_name ?? (health?.pipewire_active ? 'PipeWire' : caps.audio_backend_label);
  const backendVersion = health?.audio_backend_version ?? health?.pipewire_version ?? null;
  const mediaControlsActive = health?.media_controls_active ?? health?.mpris_active ?? false;
  const mediaControlsBackend = health?.media_controls_backend ?? caps.media_controls_label;
  const platformLabel =
    caps.platform === 'windows' ? 'Windows' : caps.platform === 'macos' ? 'macOS' : 'Linux (Wayland / X11)';

  const handleCopyReport = () => {
    if (!health) return;
    const ipcLines: string[] = [`${mediaControlsBackend}: ${mediaControlsActive ? 'ACTIVE' : 'INACTIVE'}`];
    if (caps.supports_waybar_ipc) {
      ipcLines.push(`Linux IPC Waybar (${health.waybar_ipc_path}): ${health.waybar_ipc_active ? 'READY' : 'MISSING'}`);
    }
    if (caps.supports_fifo_ipc) {
      ipcLines.push(`Linux IPC FIFO (${health.fifo_ipc_path}): ${health.fifo_ipc_active ? 'READY' : 'MISSING'}`);
    }
    const report = [
      '==================================================',
      '     AURALUNE — AUDIO DIAGNOSTIC REPORT',
      '==================================================',
      `Test date: ${new Date().toISOString()}`,
      `Platform: ${platformLabel}`,
      `Audio backend (${backendName}): ${backendActive ? `ACTIVE${backendVersion ? ` (v${backendVersion})` : ''}` : 'FALLBACK'}`,
      `GStreamer pipeline: v${health.gstreamer_version}`,
      `Audio buffer: ${health.audio_buffer_ms} ms`,
      `DSP block size: ${health.dsp_block_size} frames`,
      `DSP engine Rubber Band: ${health.rubberband_available ? 'AVAILABLE (Phase Vocoder v3)' : 'MISSING'}`,
      `DSP engine SoundTouch: ${health.soundtouch_available ? 'AVAILABLE (WSOLA)' : 'MISSING'}`,
      `SQLite database: ${health.db_status} (${health.tracks_count} tracks, ${health.albums_count} albums)`,
      ...ipcLines,
      '--------------------------------------------------',
      'GStreamer audio decoder codecs:',
      ...health.codecs.map(
        (c) => `  - [${c.available ? 'OK' : 'MISSING'}] ${c.format} -> ${c.decoder}`
      ),
      '==================================================',
    ].join('\n');

    navigator.clipboard
      .writeText(report)
      .then(() => {
        setCopied(true);
        if (copiedTimerRef.current !== null) {
          clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = setTimeout(() => {
          setCopied(false);
          copiedTimerRef.current = null;
        }, 2500);
      })
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  };

  return (
    <ModalShell onClose={onClose} layer="system" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={
          <>
            {t.healthCheck.title} <span className="text-sm text-accent-pink">v1.0</span>
          </>
        }
        subtitle={t.healthCheck.subtitle}
        icon={<Activity size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {loading && (
          <div className="flex flex-col items-center justify-center p-10">
            <Spinner size="lg" />
            <p className="mt-3 text-sm text-fg-muted">{t.healthCheck.auditing}</p>
          </div>
        )}

        {error && (
          <Callout tone="danger" className="text-sm text-accent-red">
            {fmt(t.healthCheck.testError, error)}
          </Callout>
        )}

        {!loading && health && (
          <>
            {/* Section 1: Audio backend */}
            <div className="rounded-2xl border border-line bg-white/3 px-4 py-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Volume2 size={16} className="text-accent-pink" />
                  <span className="text-sm font-bold">{t.healthCheck.audioServerBuffer}</span>
                </div>
                {backendActive ? (
                  <span className="flex items-center gap-1.5 rounded-xl border border-accent-green/35 bg-accent-green/15 px-2 py-1 text-xs font-bold text-accent-green">
                    <CheckCircle2 size={12} /> {fmt(t.healthCheck.backendDirect, backendName)}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 rounded-xl border border-accent-amber/35 bg-accent-amber/15 px-2 py-1 text-xs font-bold text-accent-amber">
                    {fmt(t.healthCheck.backendFallback, backendName)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(32.5),1fr))] gap-2.5">
                <div className="rounded-lg bg-black/25 px-2.5 py-2">
                  <div className="text-xxs text-fg-muted">{t.healthCheck.audioBackend}</div>
                  <div className="mt-0.5 text-ui font-semibold text-fg">
                    {backendVersion ? `${backendName} v${backendVersion}` : `${backendName} • ${t.healthCheck.activeDaemon}`}
                  </div>
                </div>
                <div className="rounded-lg bg-black/25 px-2.5 py-2">
                  <div className="text-xxs text-fg-muted">{t.healthCheck.bufferLatency}</div>
                  <div className="mt-0.5 text-ui font-semibold text-accent-pink">
                    {health.audio_buffer_ms} ms
                  </div>
                </div>
                <div className="rounded-lg bg-black/25 px-2.5 py-2">
                  <div className="text-xxs text-fg-muted">{t.healthCheck.dspBlock}</div>
                  <div className="mt-0.5 text-ui font-semibold text-fg">
                    {health.dsp_block_size} {t.healthCheck.frames}
                  </div>
                </div>
                <div className="rounded-lg bg-black/25 px-2.5 py-2">
                  <div className="text-xxs text-fg-muted">GStreamer Core</div>
                  <div className="mt-0.5 text-ui font-semibold text-accent-purple">
                    v{health.gstreamer_version}
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: DSP engines */}
            <div className="rounded-2xl border border-line bg-white/3 px-4 py-3.5">
              <div className="mb-2.5 flex items-center gap-2">
                <Cpu size={16} className="text-accent-purple" />
                <span className="text-sm font-bold">{t.healthCheck.realtimeDsp}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex items-center justify-between rounded-lg bg-black/25 p-2.5">
                  <div>
                    <div className="text-ui font-bold">Rubber Band v3</div>
                    <div className="text-xxs text-fg-muted">{t.healthCheck.rubberbandDesc}</div>
                  </div>
                  <CheckCircle2 size={16} className="text-accent-green" />
                </div>
                <div className="flex items-center justify-between rounded-lg bg-black/25 p-2.5">
                  <div>
                    <div className="text-ui font-bold">SoundTouch WSOLA</div>
                    <div className="text-xxs text-fg-muted">{t.healthCheck.soundtouchDesc}</div>
                  </div>
                  <CheckCircle2 size={16} className="text-accent-green" />
                </div>
              </div>
            </div>

            {/* Section 3: GStreamer audio codecs */}
            <div className="rounded-2xl border border-line bg-white/3 px-4 py-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers size={16} className="text-accent-pink" />
                  <span className="text-sm font-bold">{t.healthCheck.gstreamerCodecs}</span>
                </div>
                <span className="text-xs text-fg-muted">GStreamer Plugins</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {health.codecs.map((c) => (
                  <div
                    key={c.format}
                    className="flex items-center justify-between rounded-lg bg-black/25 px-3 py-2"
                  >
                    <div className="overflow-hidden">
                      <div className="truncate text-ui font-semibold">
                        {c.format}
                      </div>
                      <div className="font-mono text-xxs text-fg-muted">
                        {c.decoder}
                      </div>
                    </div>
                    {c.available ? (
                      <CheckCircle2 size={15} className="shrink-0 text-accent-green" />
                    ) : (
                      <XCircle size={15} className="shrink-0 text-accent-red" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Section 4: database and desktop integration */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-line bg-white/3 px-3.5 py-3">
                <div className="mb-1.5 flex items-center gap-1.5">
                  <Database size={15} className="text-accent-purple" />
                  <span className="text-sm font-bold">{t.healthCheck.databaseIntegrity}</span>
                </div>
                <div className="text-ui font-semibold text-accent-green">
                  {health.tracks_count} {t.stats.tracksUnit} • {health.albums_count} {t.library.albums.toLowerCase()}
                </div>
                <div className="mt-0.5 text-xxs text-fg-muted">
                  {health.db_status}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-white/3 px-3.5 py-3">
                <div className="mb-1.5 flex items-center gap-1.5">
                  <Radio size={15} className="text-accent-pink" />
                  <span className="text-sm font-bold">{t.healthCheck.desktopIpc}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <span className={cn(
                    'rounded-sm px-1.5 py-0.5 text-xxs',
                    mediaControlsActive ? 'bg-accent-green/20' : 'bg-white/5',
                    mediaControlsActive ? 'text-accent-green' : 'text-fg-muted',
                  )}>
                    {mediaControlsBackend}
                  </span>
                  {caps.supports_waybar_ipc && (
                    <span className={cn(
                      'rounded-sm px-1.5 py-0.5 text-xxs',
                      health.waybar_ipc_active ? 'bg-accent-green/20' : 'bg-white/5',
                      health.waybar_ipc_active ? 'text-accent-green' : 'text-fg-muted',
                    )}>
                      Waybar JSON
                    </span>
                  )}
                  {caps.supports_fifo_ipc && (
                    <span className={cn(
                      'rounded-sm px-1.5 py-0.5 text-xxs',
                      health.fifo_ipc_active ? 'bg-accent-green/20' : 'bg-white/5',
                      health.fifo_ipc_active ? 'text-accent-green' : 'text-fg-muted',
                    )}>
                      {t.healthCheck.fifoControl}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={fetchHealth} disabled={loading}>
          <RefreshCw className={cn(loading && 'motion-safe:animate-spin')} />
          {t.healthCheck.recheckBtn}
        </Button>
        <Button
          variant={copied ? 'tinted' : 'primary'}
          tone="green"
          onClick={handleCopyReport}
          disabled={!health}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? t.healthCheck.copiedReport : t.healthCheck.copyReport}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
