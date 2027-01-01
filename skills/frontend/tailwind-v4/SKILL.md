---
name: tailwind-v4
description: Styling Aura-Lune React components with Tailwind CSS v4: theme tokens, rem/em type and spacing scales, cn(), components/ui/ primitives, and runtime inline style boundaries. Use when writing or migrating any className or style in src/.
---

# Tailwind v4 in Aura-Lune

## Where Things Live

| File | Holds |
|---|---|
| `src/index.css` | Entry importing Tailwind and the partials below. No rules of its own. |
| `src/styles/theme.css` | `:root` runtime theme defaults, `@theme inline` colour/shadow bridge, `@theme` scales, keyframes |
| `src/styles/base.css` | `@layer base`: element defaults (body, range, select, buttons, scrollbars) |
| `src/styles/utilities.css` | `@layer components` (`label-caps`, `skeleton-shimmer`, `anime-*`) and `@utility` helpers (`bg-accent-gradient`, `range-fill`, `range-brand`, `bottom-above-dock-*`, `pb-above-dock-*`, `scrollbar-none`, `scroll-fade-x`, `scroll-fade-y`, `tooltip-surface`, `bg-glass`, `bg-metal`) |
| `src/styles/player.css` | The Now Playing stage (`player-stage`, `player-deck-body`, `player-aura`, `seven-segment`) and the `short:` variant (window lower than 40rem) |
| `src/utils/cn.ts` | `cn()` = `clsx` + project-aware `tailwind-merge` |
| `src/components/ui/` | Shared primitives (`ModalShell`, `Button`, `IconButton`, `Card`, `SettingRow`, `TextField`, `Badge`, `Popover`, `Callout`, `tones.ts`, …) |
| `src/utils/cssVars.ts` | `cssVars()` types runtime `--*` custom properties for `style` |

There is no `tailwind.config.*`, and never `@tailwind` directives: v4 is configured purely in CSS.

## Tokens (Use These, Never Hex or `rgba()`)

The theme engine (`useThemeManager`) rewrites `--bg-*`, `--accent-*`, and `--text-*` on `<html>` at runtime:

- **Surfaces**: `bg-deep`, `bg-surface`, `bg-surface-hover`, `bg-card`, `bg-ink`, `bg-field`, `bg-modal`, `bg-cover-placeholder` (behind a missing cover), `bg-accent-gradient`; neutral control fill `bg-tint` / `hover:bg-tint-strong`; current page `bg-place text-white`
- **Borders**: `border-line` (subtle), `border-line-accent` (emphasis)
- **Text**: `text-fg`, `text-fg-secondary`, `text-fg-muted`
- **Accents**: `{bg,text,border,fill,…}-accent-{pink,purple,cyan,green,amber}`, fixed `accent-red`, `on-accent`; fixed brands `discord`, `lastfm`, `listenbrainz`
- **Shadows**: `shadow-panel`, `shadow-modal`, `shadow-drawer`, `shadow-dock`, tintable `shadow-halo-sm|halo|halo-lg|halo-xl` (pair with e.g. `shadow-accent-cyan/40`), `shadow-lift`
- **Now Playing hardware** (stage only): `bg-glass` (display), `bg-metal` + `inset-shadow-plate` (faceplate), `inset-shadow-well`; on the glass `text-lit-{pink,purple,cyan,green,amber}` with `text-shadow-lamp` for a lamp that is on and `text-unlit` for one that is off
- **Text shadows / Fonts**: `text-shadow-deep|lamp`; `font-sans` (Outfit), `font-mono` (JetBrains Mono)

Use slash opacity (`bg-accent-pink/15`, `border-accent-cyan/35`) in multiples of 5 (plus `/8` for hover surfaces) so utilities compile to live `color-mix()`. Colours outside the theme use Tailwind defaults (`text-slate-300`, `text-sky-400`), never hex. Tints come from `components/ui/tones.ts`.

### Colour Roles

Each colour has one job. Everything else is neutral.

| Colour | Job |
|---|---|
| `bg-accent-gradient` | Play, plus at most one main action per screen (`primary`) |
| purple | Where you are: selected page, tab, filter, option (the default tone of the primitives) |
| pink | The music: artist, progress, favourite, playing row |
| cyan | The signal: format, engine, active sound processing |
| green | Bit-perfect, success |
| amber | Marks and warnings: bookmarks, ratings, missing items |
| red | Destructive actions, errors |

- An action gets `variant="secondary"` and an uncoloured icon. Never pick a `tone` to tell neighbouring buttons apart; `tinted` reports a state that is on.
- Numbers, dates and section icons stay neutral. A chart takes one colour by what it measures (pink = songs played, purple = your habits, cyan = audio quality); use several only to tell categories apart.
- One surface level per section: a page section is `Card variant="panel"` (bordered); cards inside it have no border.
- Gradient (`bg-accent-gradient`, `bg-linear-*`) and glow (`shadow-halo-*`) belong only to the play button, the one `primary` button of a screen and the Now Playing stage; song progress and volume add `range-brand`. Every other surface, slider, badge and placeholder is one flat colour.
- Labels are for exceptions: a badge or dot says that something is *not* as usual (failed, missing, update) or live. Never mark the normal state ("Ready", "Active", "Online"), and never put a small label above a title.
- Never use an emoji or a text glyph (✓ ● ⚠) as an icon, in code or in a locale text. Facts on one line are separated by ` · `.

## Scales (rem/em Only)

- **Spacing/sizing**: `--spacing: 0.25rem` in 0.5 steps (`p-1.5` = 0.375rem; `w-70` = 17.5rem; `max-w-md`).
- **Font size** (reset `--text-*` namespace — steps outside this table compile to nothing):
  `text-2xs` (0.625) · `text-xxs` (0.6875) · `text-xs` (0.75) · `text-ui` (0.8125, default) · `text-sm` (0.875) · `text-md` (0.9375) · `text-base` (1) · `text-lg` (1.125) · `text-xl` (1.25) · `text-2xl` (1.5) · `text-3xl` (1.875) · `text-4xl` (2.25) · `text-5xl` (3) · `text-6xl` (3.75) · `text-7xl` (4.5 rem).
  Each step moves by `--font-delta` (the user's font size, 13–20 px, floor 9 px), so a fixed height around text needs room to grow; virtualised rows use `growRowHeight()` from `utils/typography.ts`.
- **Line height / tracking**: `leading-tight|snug|normal|relaxed`; `tracking-wide|wider|label|widest`.
- **Radius**: `rounded-md` (small controls, badges), `rounded-lg` (buttons, fields, chips), `rounded-xl` (cards, popovers), `rounded-2xl` (modals, panels), `rounded-full` (round icons, dots).
- **z-index** (local inside a component: `z-1`…`z-20`; app layers): `30` header · `40` dock · `50` queue drawer/popovers · `60` `modal` · `70` `nested` · `80` `system` · `90` `studio` · `100` `tool` · `110` `toolDialog` · `115` desktop lyrics · `120` `top` (command palette, recap, key/BPM) · `124` drag-and-drop overlay · `125` toast (`Toaster`) · `130` volume OSD · `140` startup splash and fatal error.
  `ModalShell`'s `layer` acts as a floor so nested dialogs stay above parent studios and Escape closes the topmost dialog. Render nested dialogs next to the parent shell, not inside a `z-*` + `position` wrapper.
- **Breakpoints & Grids**: Tailwind defaults; window breakpoints ignore the UI scale (`zoom` on `<html>`), so size to the container (`@container`) or measure (`useTrimToFit`, as in the top bar); arbitrary grid tracks use `--spacing(n)` (`grid-cols-[repeat(auto-fit,minmax(--spacing(70),1fr))]`). Reserve `px` only for 1–2px hairlines, shadow/blur offsets inside tokens, or canvas math.

## Workflow & Rules

1. **Motion**: `duration-fast` (150 ms, the default), `duration-base` (200), `duration-slow` (300, overlays that cover a screen), `duration-ambient` (700, stage lighting); everything eases out by default. Never transition `box-shadow`, `filter`, `width` or `height`: WebKitGTK repaints each frame, so use opacity, `translate` or colour. Movement needs `motion-safe:`; a fade does not. Smooth scrolling takes `scrollBehavior()` from `utils/prefersReducedMotion.ts`.
2. **Reuse `components/ui/` primitives**: Never hand-write button, chip, tab bar, field, badge, or card class strings. Read [references/primitives.md](references/primitives.md) for the complete primitive catalog and variants (`ModalShell`, `Button`, `IconButton`, `Chip`, `OptionCard`, `SegmentedControl`, `Card`, `SectionHeader`, `SettingRow`, `SettingsGroup`, `ToolGroup`, `SettingsNav`, `TextField`, `Badge`, `SliderRow`, `Popover`, `Callout`, `ToggleCard`, `SettingsPage`, …).
3. **Compose classes safely**: Use `cn(...)` when conditional or accepting `className`. Never construct dynamic class names with template strings (`` `bg-accent-${tone}` ``) — use complete literal lookup maps (`tones.ts`).
4. **v4 syntax**: Use `bg-linear-to-r` (not `bg-gradient-to-r`), `bg-black/50` (not `bg-opacity-*`), `flex!` (suffix important), `w-(--fill)`, and underscores for spaces in arbitrary values. Avoid pixel arbitrary values when a scale step exists.
5. **Inline `style` boundaries**: Use `style` only for runtime-computed values (progress %, transforms, canvas sizes, per-item data colours, or CSS variables passed via `cssVars()`). Keep hand-drawn artwork (turntable, tape deck, big-screen vinyl gradients) inline; always pair `border` with `border-line*` or a colour.
6. **States belong to CSS & ARIA**: Use `hover:`, `focus-visible:`, `active:`, `disabled:`, `aria-pressed:`, `aria-selected:`, `aria-expanded:`, `data-[active=true]:`, and `motion-safe:animate-*`. Never mutate `e.currentTarget.style`, and leave the focus ring, press, colour transition and disabled look of buttons and fields to `styles/base.css`. Hover is a colour change that each control states itself. A new looping animation is a token in `theme.css` that ends with `var(--loop-play)` (or `var(--busy-play)` for a spinner), so it rests when the window is not in use.

## Verification Checklist

1. No `style={{…}}` holding static values; no `currentTarget.style` mutations.
2. No hex/`rgba` duplicating a theme token; no `var(--…)` in TSX except runtime variables via `cssVars()`.
3. Scales match the tables above; zero un-migrated px arbitrary sizes; DOM roles, ARIA attributes, and test IDs intact.
4. Run `npm run lint && npm run typecheck && npm test` and visually verify layout if UI changed.
