import { useEffect, useRef } from 'react';
import { Gauge } from '../ui/icons';
import { Chip } from '../ui';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { currentVolume } from '../../state/livePlayback';
import { currentVisualizerFrame, useVisualizerFeed } from '../../state/visualizerFeed';
import { drawVuNeedles, renderVuFace } from './vuFace';
import { isVuSettled, stepVuChannel, VU_THEMES, vuDeflection, type VuChannelState } from './vuMeterMath';
import { VU_THEME_CHIPS, useVuTheme } from './vuTheme';

interface VuMeterWidgetProps {
  /** Volume until the first live one arrives. */
  volume?: number;
  isPlaying: boolean;
}

export function VuMeterWidget({ volume = 1, isPlaying }: VuMeterWidgetProps) {
  useVisualizerFeed();
  const [theme, setTheme] = useVuTheme();
  const channelsRef = useRef<[VuChannelState, VuChannelState]>([
    { level: 0, peak: 0 },
    { level: 0, peak: 0 },
  ]);
  const faceRef = useRef<{ image: HTMLCanvasElement; key: string } | null>(null);

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width, height, dt }) => {
      const { rms } = currentVisualizerFrame();
      const gain = currentVolume(volume);
      const step = (channel: 0 | 1) =>
        stepVuChannel(channelsRef.current[channel], isPlaying ? vuDeflection(rms[channel], gain) : 0, dt);
      const channels: [VuChannelState, VuChannelState] = [step(0), step(1)];
      channelsRef.current = channels;

      const key = `${theme}|${ctx.canvas.width}x${ctx.canvas.height}|${width}x${height}`;
      if (faceRef.current?.key !== key) {
        faceRef.current = { image: renderVuFace(ctx.canvas, width, height, VU_THEMES[theme]), key };
      }
      // The static layer is copied 1:1 (identity transform), the dynamic part is drawn in CSS pixels
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(faceRef.current.image, 0, 0);
      ctx.restore();
      drawVuNeedles(ctx, width, height, channels, VU_THEMES[theme]);

      return !channels.every((channel) => isVuSettled(channel, isPlaying));
    },
    // A needle this slow: 30 fps is visually identical and halves the draw cost.
    { maxFps: 30 },
  );

  useEffect(invalidate, [theme, isPlaying, invalidate]);

  return (
    <div
      className="flex size-full flex-col gap-1.5 rounded-2xl border border-line bg-ink/80 px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <Gauge size={13} />
          <span className="text-xs font-extrabold tracking-wider whitespace-nowrap text-fg">
            VU-METER
          </span>
          <span className="font-mono text-2xs whitespace-nowrap text-fg-muted">
            L/R
          </span>
        </div>

        {/* Meter backlight theme selector (compact pills) */}
        <div className="flex shrink-0 gap-1">
          {VU_THEME_CHIPS.map((th) => (
            <Chip
              key={th.id}
              size="xs"
              tone={th.tone}
              pressed={theme === th.id}
              onClick={() => setTheme(th.id)}
              title={th.title}
              className="px-1.5 text-2xs"
            >
              {th.label}
            </Chip>
          ))}
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className="block min-h-0 w-full flex-1 rounded-lg"
      />
    </div>
  );
}
