import React, { useState, useEffect, useId, useRef } from 'react';
import { CassetteTape, Sparkles } from '../ui/icons';
import { vinylSimulator, type VinylSimConfig } from '../../utils/vinylSimulator';
import { getTranslations, type Language } from '../../i18n';
import { useFrameLoop } from '../../hooks/useFrameLoop';
import { stepSpin, type SpinState } from '../../utils/inertialSpin';
import { playbackSpeed } from '../../utils/playbackSpeed';
import { tauFromFrameLerp } from '../../utils/smoothing';
import { cn } from '../../utils/cn';
import { Chip } from '../ui';
import {
  CASSETTE_SWATCHES,
  TAPE_THEME_CLASSES,
  TAPE_TYPES,
  TAPE_TYPE_LABELS,
  TAPE_VISUAL_THEMES,
  tapePathD,
  type TapeType,
} from './tapeThemes';

export { TAPE_TYPES, TAPE_TYPE_LABELS, type TapeType };

// Former reel inertia: 0.09 (spin-up) / 0.05 (braking) per 60 Hz frame => ~0.18 s / ~0.33 s
const REEL_TAU_UP = tauFromFrameLerp(0.09);
const REEL_TAU_DOWN = tauFromFrameLerp(0.05);
/** Reel animation cap: the spokes are 3-fold symmetric, so 30 fps reads as smooth and halves the work. */
const REEL_MAX_FPS = 30;

const VIEWBOX_W = 240;
const VIEWBOX_H = 145;

/** Rotation centre of an element inside the 240×145 SVG viewBox, as a CSS `transform-origin`. */
const viewBoxOrigin = (x: number, y: number) => `${(x / VIEWBOX_W) * 100}% ${(y / VIEWBOX_H) * 100}%`;

const AnalogLoFiModal = React.lazy(() =>
  import('../modals/AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal }))
);

const LazyCassetteStaticLayer = React.lazy(() =>
  import('./CassetteArtwork').then((m) => ({ default: m.CassetteStaticLayer }))
);

const LazyCassetteCogHub = React.lazy(() =>
  import('./CassetteArtwork').then((m) => ({ default: m.CassetteCogHub }))
);

interface TapeDeckWidgetProps {
  currentLang?: Language;
  isPlaying: boolean;
  positionMs?: number;
  durationMs?: number;
  tempo?: number;
  rate?: number;
  engine?: string;
  isDspActive?: boolean;
  trackTitle?: string;
  artistName?: string;
  tapeType?: TapeType;
  onTapeTypeChange?: (type: TapeType) => void;
  tapeSpeed?: '7.5' | '3.75';
  onTapeSpeedChange?: (speed: '7.5' | '3.75') => void;
  onOpenLoFi?: () => void;
  variant?: 'deck' | 'cinema';
  chromeVisible?: boolean;
  style?: React.CSSProperties;
  className?: string;
  size?: number;
  /** Fills its container instead of a fixed square. */
  fill?: boolean;
}

export const TapeDeckWidget: React.FC<TapeDeckWidgetProps> = ({
  currentLang,
  isPlaying,
  positionMs = 0,
  durationMs = 180000,
  tempo = 1.0,
  rate = 1.0,
  engine = 'Bypass',
  isDspActive,
  trackTitle,
  artistName,
  tapeType: controlledTapeType,
  onTapeTypeChange,
  tapeSpeed: controlledTapeSpeed,
  onTapeSpeedChange,
  onOpenLoFi,
  variant = 'deck',
  chromeVisible = true,
  style,
  className,
  size,
  fill = false,
}) => {
  const t = getTranslations(currentLang);
  const [localTapeType, setLocalTapeType] = useState<TapeType>('TYPE_II');
  const tapeType = controlledTapeType !== undefined ? controlledTapeType : localTapeType;
  const setTapeType = (type: TapeType) => {
    setLocalTapeType(type);
    onTapeTypeChange?.(type);
    vinylSimulator.setMode('tape');
  };

  const [localTapeSpeed, setLocalTapeSpeed] = useState<'7.5' | '3.75'>('7.5');
  const tapeSpeed = controlledTapeSpeed !== undefined ? controlledTapeSpeed : localTapeSpeed;
  const setTapeSpeed = (speed: '7.5' | '3.75') => {
    setLocalTapeSpeed(speed);
    onTapeSpeedChange?.(speed);
  };

  const [simConfig, setSimConfig] = useState<VinylSimConfig>(() => vinylSimulator.getConfig());
  const [internalLoFiModalOpen, setInternalLoFiModalOpen] = useState(false);

  const handleOpenLoFi = () => {
    if (onOpenLoFi) {
      onOpenLoFi();
    } else {
      setInternalLoFiModalOpen(true);
    }
  };

  useEffect(() => {
    const unsub = vinylSimulator.subscribe(setSimConfig);
    return unsub;
  }, []);

  useEffect(() => {
    vinylSimulator.setPlaybackState(isPlaying);
  }, [isPlaying]);

  const effectiveSpeed = playbackSpeed({ engine, tempo, rate, isDspActive });
  const currentTheme = TAPE_VISUAL_THEMES[tapeType];
  const themeClasses = TAPE_THEME_CLASSES[tapeType];
  const isCassette = currentTheme.kind === 'cassette' && currentTheme.cassette !== undefined;

  // Playback progress (0.0 to 1.0)
  const progress = durationMs > 0 ? Math.min(1.0, Math.max(0.0, positionMs / durationMs)) : 0.0;

  const rootRef = useRef<HTMLDivElement | null>(null);
  // Reels and rollers sit in HTML wrappers rotated with a CSS transform (compositor-only),
  // instead of rewriting an SVG `transform` attribute (a full SVG repaint) on every frame.
  const leftSpoolRef = useRef<HTMLDivElement | null>(null);
  const rightSpoolRef = useRef<HTMLDivElement | null>(null);
  const guideRollerRef = useRef<HTMLDivElement | null>(null);
  const pinchRollerRef = useRef<HTMLDivElement | null>(null);

  // Tape wind radii (the left one shrinks, the right one grows)
  const leftTapeRadius = 36 - progress * 20.5; // 36 -> 15.5
  const rightTapeRadius = 15.5 + progress * 20.5; // 15.5 -> 36

  // 7½ IPS turns twice as fast as the standard 3¾ IPS
  const speedMultiplier = tapeSpeed === '7.5' ? 1.0 : 0.5;
  const baseLinearVelocity = 280 * effectiveSpeed * speedMultiplier;

  // Tape runs along the bottom from left to right:
  // - Both reels feed/take-up along their bottom edge moving right -> counter-clockwise (-1), ω = v / r.
  // - Both the guide roller and pinch roller sit below the tape moving right -> clockwise (+1), constant ω.
  const leftTargetDegPerSec = isPlaying ? (baseLinearVelocity / leftTapeRadius) * 36 : 0;
  const rightTargetDegPerSec = isPlaying ? (baseLinearVelocity / rightTapeRadius) * 36 : 0;
  const rollerTargetDegPerSec = isPlaying ? (baseLinearVelocity / 7) * 24 : 0;
  const spinParamsRef = useRef({ leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying });
  useEffect(() => {
    spinParamsRef.current = { leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying };
  });
  const reelsRef = useRef<{ left: SpinState; right: SpinState; roller: SpinState }>({
    left: { angle: 0, speed: 0 },
    right: { angle: 0, speed: 0 },
    roller: { angle: 0, speed: 0 },
  });

  const { wake: wakeReels } = useFrameLoop(
    ({ dt }) => {
      const p = spinParamsRef.current;
      const reels = reelsRef.current;
      const left = stepSpin(reels.left, p.leftTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const right = stepSpin(reels.right, p.rightTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const roller = stepSpin(reels.roller, p.rollerTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, 1);
      reels.left = left;
      reels.right = right;
      reels.roller = roller;

      if (left.speed > 0.01 && leftSpoolRef.current) {
        leftSpoolRef.current.style.transform = `rotate(${left.angle.toFixed(2)}deg)`;
      }
      if (right.speed > 0.01 && rightSpoolRef.current) {
        rightSpoolRef.current.style.transform = `rotate(${right.angle.toFixed(2)}deg)`;
      }
      if (roller.speed > 0.01) {
        const rollerTransform = `rotate(${roller.angle.toFixed(2)}deg)`;
        if (guideRollerRef.current) guideRollerRef.current.style.transform = rollerTransform;
        if (pinchRollerRef.current) pinchRollerRef.current.style.transform = rollerTransform;
      }
      return !(left.settled && right.settled && roller.settled);
    },
    { maxFps: REEL_MAX_FPS, target: rootRef },
  );

  useEffect(() => {
    wakeReels();
  }, [leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying, wakeReels]);

  // Tape counter (4 digits): ticks 2x faster at 7.5 IPS
  const tapeCounterVal = Math.floor((positionMs / 1000) * (tapeSpeed === '7.5' ? 3.2 : 1.6));
  const counterFormatted = String(tapeCounterVal % 10000).padStart(4, '0');

  const uid = useId().replace(/:/g, '');
  const packGradId = `${uid}-tapePackGrad`;
  const spoolGradId = `${uid}-metalSpool`;
  const chassisGradId = `${uid}-chassisGrad`;
  const shellGradId = `${uid}-shellGrad`;
  const clipId = `${uid}-cassetteWindow`;
  const isCinema = variant === 'cinema';
  const resolvedSize = fill ? undefined : (size ?? (isCinema ? undefined : 265));
  const cinemaLabel = [artistName, trackTitle].filter(Boolean).join(' — ') || undefined;

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative flex flex-col justify-between overflow-hidden border bg-linear-to-br from-surface via-deep to-ink',
        fill ? 'size-full rounded-xl' : 'aspect-square rounded-2xl',
        isCinema ? 'p-3.5' : 'p-2.5',
        themeClasses.border,
        themeClasses.glow,
        className,
      )}
      style={{
        ...(resolvedSize !== undefined ? { width: resolvedSize, height: resolvedSize } : {}),
        ...style,
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5 border-b border-line pb-1.5 text-2xs font-bold text-fg-secondary">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <CassetteTape size={13} className={cn('shrink-0', themeClasses.text)} />
          <span className="truncate tracking-wider text-fg">
            {isCinema && !isCassette && trackTitle ? trackTitle : t.player.tapeDeckTitle}
          </span>
          <span className={cn('shrink-0 font-mono text-2xs font-extrabold', themeClasses.text)}>
            {currentTheme.biasShort}
          </span>
        </div>

        {/* Mechanical digital counter */}
        <div
          className={cn(
            'shrink-0 rounded-sm border bg-ink px-1.5 py-px font-mono text-xs tracking-widest inset-shadow-well',
            themeClasses.border,
            themeClasses.text,
          )}
          title={t.player.tapeCounter}
        >
          {counterFormatted}
        </div>
      </div>

      {/* Reels and head transport (SVG). Only the active theme's artwork is rendered. */}
      <div className="relative flex min-h-0 flex-1 w-full items-center justify-center py-1">
        <div className="relative aspect-[240/145] w-full">
          <svg
            viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
            className="absolute inset-0 size-full overflow-visible"
          >
            <defs>
              {/* Brushed chassis plate */}
              <linearGradient id={chassisGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="rgba(30, 27, 50, 0.9)" />
                <stop offset="100%" stopColor="rgba(12, 10, 22, 0.95)" />
              </linearGradient>

              {/* Dynamic magnetic tape gradient */}
              <radialGradient id={packGradId} cx="50%" cy="50%" r="50%">
                <stop offset="55%" stopColor={currentTheme.tapePackStart} />
                <stop offset="85%" stopColor={currentTheme.tapePackMid} />
                <stop offset="100%" stopColor={currentTheme.tapePackEnd} />
              </radialGradient>

              {/* Dynamic NAB reel gradient */}
              <linearGradient id={spoolGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={currentTheme.spoolStart} />
                <stop offset="50%" stopColor={currentTheme.spoolMid} />
                <stop offset="100%" stopColor={currentTheme.spoolEnd} />
              </linearGradient>
            </defs>

            {isCassette && currentTheme.cassette ? (
              <React.Suspense fallback={null}>
                <LazyCassetteStaticLayer
                  theme={currentTheme}
                  cassette={currentTheme.cassette}
                  leftTapeRadius={leftTapeRadius}
                  rightTapeRadius={rightTapeRadius}
                  packGradId={packGradId}
                  shellGradId={shellGradId}
                  clipId={clipId}
                  isPlaying={isPlaying}
                  labelText={isCinema ? cinemaLabel : undefined}
                />
              </React.Suspense>
            ) : (
              <>
                {/* Outer deck plate with corner screws */}
                <rect
                  x="10"
                  y="6"
                  width="220"
                  height="133"
                  rx="10"
                  fill={`url(#${chassisGradId})`}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                />
                {[
                  [17, 13],
                  [223, 13],
                  [17, 132],
                  [223, 132],
                ].map(([sx, sy], idx) => (
                  <circle key={idx} cx={sx} cy={sy} r="1.8" fill="rgba(255,255,255,0.14)" />
                ))}

                {/* Recessed upper reel well */}
                <rect
                  x="16"
                  y="12"
                  width="208"
                  height="96"
                  rx="8"
                  fill="rgba(5, 4, 12, 0.72)"
                  stroke="rgba(255,255,255,0.05)"
                  strokeWidth="0.8"
                />

                {/* Narrow center bridge between reels (x=113..127, clear of both 40-radius reels) */}
                <rect
                  x="113"
                  y="26"
                  width="14"
                  height="68"
                  rx="3"
                  fill="rgba(255,255,255,0.03)"
                  stroke={currentTheme.badgeBorder}
                  strokeOpacity="0.45"
                  strokeWidth="0.7"
                />
                <line
                  x1="120"
                  y1="34"
                  x2="120"
                  y2="86"
                  stroke={currentTheme.accentColor}
                  strokeWidth="1.5"
                  strokeOpacity={isPlaying ? 0.85 : 0.25}
                  strokeLinecap="round"
                />
                <circle
                  cx="120"
                  cy="60"
                  r="3"
                  fill={isPlaying ? currentTheme.accentColor : '#334155'}
                />

                {/* Tape path joining the reels, guide roller, head block, and pinch/capstan */}
                <path
                  d={tapePathD(leftTapeRadius, rightTapeRadius)}
                  fill="none"
                  stroke={currentTheme.tapePath}
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Left & right tape packs */}
                <circle
                  cx="65"
                  cy="60"
                  r={leftTapeRadius}
                  fill={`url(#${packGradId})`}
                  stroke={currentTheme.badgeBorder}
                  strokeOpacity="0.65"
                  strokeWidth="0.8"
                />
                <circle
                  cx="175"
                  cy="60"
                  r={rightTapeRadius}
                  fill={`url(#${packGradId})`}
                  stroke={currentTheme.badgeBorder}
                  strokeOpacity="0.65"
                  strokeWidth="0.8"
                />

                {/* Lower transport / head shield */}
                <rect
                  x="105"
                  y="108"
                  width="30"
                  height="18"
                  rx="3"
                  fill="#151926"
                  stroke="#64748b"
                  strokeWidth="1"
                />
                <rect x="114" y="111" width="12" height="12" rx="1.5" fill="#0b0f19" stroke="#94a3b8" strokeWidth="0.8" />
                <line
                  x1="120"
                  y1="111"
                  x2="120"
                  y2="123"
                  stroke={currentTheme.accentColor}
                  strokeWidth="1.6"
                  strokeOpacity={isPlaying ? 1 : 0.4}
                />

                {/* Capstan shaft (above the tape) */}
                <circle cx="147" cy="113" r="3" fill="#e2e8f0" stroke="#475569" strokeWidth="0.8" />
                <circle cx="147" cy="113" r="1" fill="#0f172a" />
              </>
            )}
          </svg>

          {/* Left Reel / Cog Hub (counter-clockwise) */}
          <div
            ref={leftSpoolRef}
            className="pointer-events-none absolute inset-0 will-change-transform"
            style={{ transformOrigin: viewBoxOrigin(65, 60) }}
          >
            <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
              {isCassette && currentTheme.cassette ? (
                <React.Suspense fallback={null}>
                  <LazyCassetteCogHub cx={65} cy={60} cassette={currentTheme.cassette} />
                </React.Suspense>
              ) : (
                <>
                  <circle cx="65" cy="60" r="40" fill="none" stroke={`url(#${spoolGradId})`} strokeWidth="2" />
                  <circle cx="65" cy="60" r="37" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
                  <path d="M 65 46 L 61 24 L 69 24 Z" fill={`url(#${spoolGradId})`} />
                  <path d="M 53 67 L 32 76 L 36 82 Z" fill={`url(#${spoolGradId})`} />
                  <path d="M 77 67 L 98 76 L 94 82 Z" fill={`url(#${spoolGradId})`} />
                  <circle cx="65" cy="60" r="14" fill={currentTheme.spoolHub} stroke={`url(#${spoolGradId})`} strokeWidth="1.6" />
                  <circle cx="65" cy="60" r="4.5" fill="#09070f" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
                </>
              )}
            </svg>
          </div>

          {/* Right Reel / Cog Hub (counter-clockwise) */}
          <div
            ref={rightSpoolRef}
            className="pointer-events-none absolute inset-0 will-change-transform"
            style={{ transformOrigin: viewBoxOrigin(175, 60) }}
          >
            <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
              {isCassette && currentTheme.cassette ? (
                <React.Suspense fallback={null}>
                  <LazyCassetteCogHub cx={175} cy={60} cassette={currentTheme.cassette} />
                </React.Suspense>
              ) : (
                <>
                  <circle cx="175" cy="60" r="40" fill="none" stroke={`url(#${spoolGradId})`} strokeWidth="2" />
                  <circle cx="175" cy="60" r="37" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
                  <path d="M 175 46 L 171 24 L 179 24 Z" fill={`url(#${spoolGradId})`} />
                  <path d="M 163 67 L 142 76 L 146 82 Z" fill={`url(#${spoolGradId})`} />
                  <path d="M 187 67 L 208 76 L 204 82 Z" fill={`url(#${spoolGradId})`} />
                  <circle cx="175" cy="60" r="14" fill={currentTheme.spoolHub} stroke={`url(#${spoolGradId})`} strokeWidth="1.6" />
                  <circle cx="175" cy="60" r="4.5" fill="#09070f" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
                </>
              )}
            </svg>
          </div>

          {/* Left Guide Roller (clockwise, below left-to-right tape) */}
          <div
            ref={guideRollerRef}
            className="pointer-events-none absolute inset-0 will-change-transform"
            style={{ transformOrigin: viewBoxOrigin(84, 122) }}
          >
            <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
              <circle cx="84" cy="122" r="5" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
              <line x1="84" y1="117.8" x2="84" y2="126.2" stroke="#cbd5e1" strokeWidth="0.8" strokeOpacity="0.6" />
              <circle cx="84" cy="122" r="1.8" fill="#0f172a" />
            </svg>
          </div>

          {/* Right Pinch Roller (clockwise, below left-to-right tape) */}
          <div
            ref={pinchRollerRef}
            className="pointer-events-none absolute inset-0 will-change-transform"
            style={{ transformOrigin: viewBoxOrigin(156, 122) }}
          >
            <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
              <circle cx="156" cy="122" r="5.2" fill="#18181b" stroke="#64748b" strokeWidth="1.2" />
              <line x1="156" y1="117.5" x2="156" y2="126.5" stroke="#94a3b8" strokeWidth="0.9" strokeOpacity="0.65" />
              <circle cx="156" cy="122" r="1.8" fill="#cbd5e1" />
            </svg>
          </div>
        </div>
      </div>

      {/* Bottom control bar: two compact rows that fit cleanly inside 265px */}
      <div
        className={cn(
          'flex flex-col gap-1 border-t border-line pt-1.5 text-2xs font-bold transition-opacity duration-300',
          isCinema && !chromeVisible ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100',
        )}
      >
        {/* Row 1: Tape speed, Lo-Fi FX, and transport LED */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 rounded-md bg-black/45 p-0.5">
            <Chip
              size="xs"
              pressed={tapeSpeed === '3.75'}
              onClick={() => setTapeSpeed('3.75')}
              title={t.player.tapeSpeedStandard}
              className="px-1.5 text-2xs"
            >
              3¾ IPS
            </Chip>
            <Chip
              size="xs"
              pressed={tapeSpeed === '7.5'}
              onClick={() => setTapeSpeed('7.5')}
              title={t.player.tapeSpeedStudio}
              className="px-1.5 text-2xs"
            >
              7½ IPS
            </Chip>
            <Chip
              size="xs"
              tone="cyan"
              pressed={simConfig.enabled}
              onClick={(e) => {
                e.stopPropagation();
                handleOpenLoFi();
              }}
              title={t.player.tapeLoFiTooltip}
              className="gap-1 px-1.5 text-2xs"
            >
              <Sparkles />
              {simConfig.enabled ? `${Math.round(simConfig.intensity * 100)}%` : 'FX'}
            </Chip>
          </div>

          <div className="flex shrink-0 items-center gap-1 pr-0.5">
            <span
              className={cn(
                'size-1.5 rounded-full transition-colors duration-300',
                isPlaying ? themeClasses.dot : 'bg-fg-muted/50',
              )}
            />
            <span className={cn('font-mono text-2xs font-bold uppercase', isPlaying ? themeClasses.text : 'text-fg-muted')}>
              {isPlaying ? t.player.play : t.player.stop}
            </span>
          </div>
        </div>

        {/* Row 2: Studio tape types (FE-I, CR-II, METAL) + cute cassette swatches */}
        <div className="flex items-center justify-between gap-1 rounded-md bg-black/45 p-0.5">
          <div className="flex items-center gap-0.5">
            <Chip
              size="xs"
              tone="amber"
              pressed={tapeType === 'TYPE_I'}
              onClick={() => setTapeType('TYPE_I')}
              title={t.player.tapeTypeFerric}
              className="px-1.5 text-2xs"
            >
              FE-I
            </Chip>
            <Chip
              size="xs"
              tone="cyan"
              pressed={tapeType === 'TYPE_II'}
              onClick={() => setTapeType('TYPE_II')}
              title={t.player.tapeTypeChrome}
              className="px-1.5 text-2xs"
            >
              CR-II
            </Chip>
            <Chip
              size="xs"
              tone="pink"
              pressed={tapeType === 'METAL'}
              onClick={() => setTapeType('METAL')}
              title={t.player.tapeTypeMetal}
              className="px-1.5 text-2xs"
            >
              METAL
            </Chip>
          </div>

          <div className="flex items-center gap-1 pr-0.5">
            {CASSETTE_SWATCHES.map((swatch) => {
              const selected = tapeType === swatch.type;
              return (
                <button
                  key={swatch.type}
                  type="button"
                  aria-label={swatch.label}
                  aria-pressed={selected}
                  title={swatch.label}
                  onClick={() => setTapeType(swatch.type)}
                  className={cn(
                    'size-4.5 rounded-full border motion-safe:transition-transform',
                    swatch.swatchClass,
                    selected ? 'scale-110 border-white ring-1 ring-white/80' : 'border-white/25 opacity-80 hover:opacity-100',
                  )}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Standalone pop-up modal (when there is no parent handler) */}
      {internalLoFiModalOpen && (
        <React.Suspense fallback={null}>
          <AnalogLoFiModal
            isOpen={internalLoFiModalOpen}
            onClose={() => setInternalLoFiModalOpen(false)}
            isPlaying={isPlaying}
            currentLang={currentLang}
          />
        </React.Suspense>
      )}
    </div>
  );
};
