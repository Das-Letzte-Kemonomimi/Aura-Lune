---
version: alpha
name: Auralune
description: A dark, dense desktop music player. Violet-tinted surfaces, one brand gradient kept for the music, and a hardware-like Now Playing stage.
colors:
  # Theme tokens, here with the default theme (Cyber-Kitsune). Themes replace them at runtime.
  primary: "#b163ff"
  accent-purple: "#b163ff"
  accent-pink: "#f94462"
  accent-cyan: "#06b6d4"
  accent-green: "#10b981"
  accent-amber: "#f59e0b"
  deep: "#090a12"
  surface: "rgba(18, 20, 36, 0.75)"
  surface-hover: "rgba(28, 32, 54, 0.85)"
  line: "rgba(255, 255, 255, 0.08)"
  line-accent: "rgba(168, 85, 247, 0.35)"
  fg: "#f8fafc"
  fg-muted: "#7a8ba2"
  on-accent: "#ffffff"
  # Fixed: no theme changes it.
  accent-red: "#ef4444"
  # Mixed from the theme tokens, so they follow every theme.
  fg-secondary: "color-mix(in srgb, #94a3b8 80%, #f8fafc)"
  ink: "color-mix(in srgb, #090a12, #b163ff 5%)"
  tint: "color-mix(in srgb, #b163ff 13%, transparent)"
  tint-strong: "color-mix(in srgb, #b163ff 24%, transparent)"
  place: "color-mix(in srgb, #b163ff 74%, black)"
typography:
  page-title: { fontFamily: Outfit Variable, fontSize: 1.125rem, fontWeight: 700 }
  section-title: { fontFamily: Outfit Variable, fontSize: 0.9375rem, fontWeight: 700 }
  hero-title: { fontFamily: Outfit Variable, fontSize: 1.5rem, fontWeight: 800, lineHeight: 1.25 }
  body: { fontFamily: Outfit Variable, fontSize: 0.8125rem, fontWeight: 400 }
  control: { fontFamily: Outfit Variable, fontSize: 0.8125rem, fontWeight: 600 }
  caption: { fontFamily: Outfit Variable, fontSize: 0.75rem, fontWeight: 400 }
  label-caps: { fontFamily: Outfit Variable, fontSize: 0.75rem, fontWeight: 700, letterSpacing: 0.08em }
  readout: { fontFamily: JetBrains Mono Variable, fontSize: 0.75rem, fontWeight: 600 }
rounded:
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  2xl: 1rem
  full: 9999px
spacing:
  unit: 0.25rem
  control-gap: 0.5rem
  stack: 0.75rem
  panel-gap: 1.25rem
  panel-padding: 1.25rem
  dialog-inset: 1.5rem
motion:
  fast: { duration: 150ms, timingFunction: ease-out }
  base: { duration: 200ms, timingFunction: ease-out }
  slow: { duration: 300ms, timingFunction: ease-out }
  ambient: { duration: 700ms, timingFunction: ease-out }
components:
  panel: { backgroundColor: "{colors.surface}", rounded: "{rounded.2xl}", padding: "{spacing.panel-padding}" }
  button-secondary: { backgroundColor: "{colors.tint}", textColor: "{colors.fg}", typography: "{typography.control}", rounded: "{rounded.lg}", padding: 0.5rem 0.875rem }
  button-secondary-hover: { backgroundColor: "{colors.tint-strong}" }
  button-primary: { backgroundColor: "linear-gradient(135deg, #f94462, #b163ff)", textColor: "{colors.on-accent}", typography: "{typography.control}", rounded: "{rounded.lg}", padding: 0.5rem 0.875rem }
  nav-current: { backgroundColor: "{colors.place}", textColor: "#ffffff", rounded: "{rounded.xl}" }
---

# Auralune Design System

How Auralune looks, for agents and people who build its interface. [`AGENTS.md`](AGENTS.md) says how to build the project; this file says how the result should look.

- **The code wins.** The values above are copied from [`src/styles/theme.css`](src/styles/theme.css). If they differ, follow the code and correct this file.
- **Use names, not values.** Write `bg-surface` or `text-fg-muted`, never a hex or `rgba()` colour: the listener can switch themes while the app runs.
- **Use the ready-made components** in `src/components/ui/`. The [`tailwind-v4` skill](skills/frontend/tailwind-v4/SKILL.md) has the class names and the [component catalogue](skills/frontend/tailwind-v4/references/primitives.md) every variant.

## Overview

Auralune is a desktop music player for people who care about sound. It should feel like good audio equipment in a dark room: calm panels, precise readouts and one warm light where the music is.

- **Dark only.** Near-black backgrounds tinted with the accent, never neutral grey. A wallpaper may show through the panels.
- **Dense but ordered.** Small type, tight rows and many controls, held together by identical headings, gaps and edges on every page.
- **Colour has a job.** Most of the interface is neutral. A colour tells the listener something, or it isn't there.
- **The music gets the light.** The pink-to-purple gradient and glow belong to Play and the Now Playing stage. Everything else is flat.
- **Quiet motion.** Short, and only to explain a change.

## Colors

### Roles

| Colour | Token | Its one job |
|---|---|---|
| Gradient, pink to purple at 135° | `bg-accent-gradient` | Play, and at most one main action per screen or dialog |
| Purple | `accent-purple` | Where you are: selected page, tab, filter or option; keyboard focus |
| Pink | `accent-pink` | The music: artist, progress, favourite, the playing row |
| Cyan | `accent-cyan` | The signal: format, engine, active sound processing |
| Green | `accent-green` | Bit-perfect, success |
| Amber | `accent-amber` | Marks and warnings: bookmarks, ratings, missing items |
| Red | `accent-red` | Destructive actions, errors |

Actions have no colour of their own: use a `secondary` button. Never colour neighbouring buttons just to tell them apart. Numbers, dates and section icons stay neutral. A chart uses one colour for what it measures, and several only to separate categories.

### Surfaces, from back to front

| Token | Use |
|---|---|
| `bg-deep` | Window background |
| `bg-surface` | Page panels |
| `bg-card` | Cards inside a panel |
| `bg-black/30` | Recessed wells: readouts, tab bars, grouped settings |
| `bg-ink` | Header and player bar |
| `bg-field` | Text fields and drop-downs |
| `bg-modal` | Dialogs, menus, drawers |
| `bg-tint`, `hover:bg-tint-strong` | Neutral buttons and chips |
| `bg-place text-white` | The current page |

### Text, lines and tints

- **Text:** `text-fg` for titles and values, `text-fg-secondary` for descriptions, `text-fg-muted` for details. `text-on-accent` on the gradient.
- **Lines:** `border-line` for panels and dividers, `border-line-accent` for dialogs, menus and the player bar.
- **Tints:** an info box is 15% fill with a 35% border, a badge is 20% fill. Take them from `src/components/ui/tones.ts`.

### Themes

There are seven built-in themes, and listeners can import their own. Themes replace the surface, accent and text tokens, so "purple" can be blue or pink and text on the gradient can be dark. Design by role, and check a new screen in Cyber-Kitsune and in Tokyo Midnight or Sakura Blossom.

## Typography

**Outfit** (`font-sans`) for everything, **JetBrains Mono** (`font-mono`) for technical readouts, file paths and code.

| Role | Classes | Size |
|---|---|---|
| Album, artist or playlist name | `text-2xl font-extrabold`, larger on wide pages | 24 px |
| Page and dialog title | `text-lg font-bold` | 18 px |
| Section title | `text-md font-bold` | 15 px |
| Body, buttons, tabs, menus | `text-ui`, controls `font-semibold` | 13 px |
| Details, second lines, small buttons | `text-xs` | 12 px |
| Badges | `text-xxs font-semibold` | 11 px |
| Group label | `label-caps` | 12 px, capitals |

- Use only the steps from `text-2xs` to `text-9xl` in `theme.css`. `text-xxs` (11 px) is larger than `text-2xs` (10 px).
- The listener can change the font size, so leave room around text and never give it a fixed height.
- Numbers that change or stand in a column take `tabular-nums`.
- Put facts on one line, separated by " · ": `12 tracks · 43m 43s · FLAC`.
- `label-caps` names a form field or a group of settings. Never put it above a title as decoration.

## Layout

- **Scale:** everything is a multiple of 0.25 rem, in half steps. Use `px` only for 1–2 px lines.
- **Page:** every main tab is a `ViewPage`, a column of panels 1.25 rem apart. Its first panel starts with a `PageHeader`: icon, title, one line of facts, and the actions on the right. Settings and Now Playing keep their own layout.
- **Edges:** the header, the panels and the Now Playing stage share the same left and right edge on every tab. Don't add side padding around a page.
- **Panel:** 1.25 rem of padding, 0.75–1 rem between its parts. Don't put a bordered panel inside another.
- **Lists come first.** Keep what stands above a list low, so songs are visible without scrolling. Search and sorting go in the heading row, and a playlist's title shares a panel with its songs.
- **Track tables** reach the edges of their panel. Rows are 44 px high, or 32 px when compact. The column header and the footer stay in view.
- **Player bar:** fixed at the bottom, 5.375 rem high, or 4 rem when compact. Use `bottom-above-dock-*` and `pb-above-dock-*` to clear it.

## Elevation & Depth

Depth comes from surface tone first, then a hairline, then a soft black shadow.

| Level | Treatment | Use |
|---|---|---|
| Well | `bg-black/30` | Readouts and tab bars, set into a panel |
| Card | `bg-card`, no border | Items inside a panel |
| Panel | `bg-surface border-line shadow-panel` | Page sections |
| Player bar | `bg-ink/95 border-line-accent shadow-dock` | The bar at the bottom |
| Overlay | `bg-modal border-line-accent shadow-modal` | Dialogs and menus |

Glow (`shadow-halo-*`) is light, not depth. It belongs to the play button and the Now Playing stage only. Dialogs dim the page behind them with 75% black and no blur.

## Shapes

| Radius | Use |
|---|---|
| `rounded-md` | Badges, tiny controls |
| `rounded-lg` | Buttons, fields, chips, menu items |
| `rounded-xl` | Cards, menus, notifications, tab bars |
| `rounded-2xl` | Panels, dialogs, the header |
| `rounded-full` | Play and skip buttons, switches, dots, artist pictures |

Album and playlist covers are square with rounded corners, and artist pictures are round. Don't turn buttons or chips into pills.

## Icons

Auralune has its own icon set, **Kitsune**: about 200 icons in `src/components/icons/`, imported from `src/components/ui/icons.ts`. The lines are calm and even, and end in a point somewhere, like an ear, a fang or a tail.

- **Grid:** 24 × 24, with the drawing between 2 and 22. Put straight lines and the outer edge of circles on multiples of 1.5 (3, 4.5, 6 … 12 … 21), and straight edges of solid parts halfway between them (3.75, 5.25 …). At 16 px each then fills whole pixels; anywhere else it blurs on a normal screen.
- **Size:** 16, 20 or 24 px. Never smaller than 16 in a control or beside text; only tiny badges and the star rating use 14. Check a new icon at 16 px on a screen without scaling.
- **Line:** 1.75 wide, round ends, pointed corners. One colour, taken from the text around it.
- **Accent:** each icon has at most one or two solid parts: a tapered blade, a curved arrowhead or a diamond. Use a diamond where others use a dot.
- **Ear:** boxes such as a folder, a screen or a picture have round corners, and the top right one rises to a small point.
- **Filled:** `fill="currentColor"` means a state is on, such as a favourite, a bookmark or a star. Play and Pause are filled on their buttons.
- **New icon:** look in the set first. Otherwise draw it with `createIcon` in the file of its group. Don't mix in icons from other sets.

## Motion

| Token | Time | Use |
|---|---|---|
| `duration-fast` | 150 ms | Colour, opacity, menus |
| `duration-base` | 200 ms | Dialogs, tabs, switches |
| `duration-slow` | 300 ms | Overlays that cover a screen |
| `duration-ambient` | 700 ms | Lighting of the Now Playing stage |

- Everything eases out: fast start, soft landing.
- Animate only opacity, position, scale and colour. Animated shadows, filters and sizes stutter in WebKitGTK, the engine that draws the app on Linux.
- Hover changes colour only. Nothing lifts, grows or glows. A press shrinks a free-standing button to 97%; list rows, tabs and menu items stay still.
- Anything that moves needs `motion-safe:`. A plain fade does not.
- Use the existing pieces: the gliding tab marker, the notification pile, the check mark that draws itself, and the fade of a removed row in a short list.

## Voice & Content Strategy

- Short and plain. A button names its action: "Delete playlist", "Overwrite files", never "Yes", "OK" or "Confirm".
- Say what is unusual, not what is normal. No "Ready", "Active" or "Online" labels.
- An error says what happened and, where possible, offers the button that fixes it.
- Every text exists in all 11 languages. Leave room: German is often much longer than English.
- No emoji or symbols such as ✓, ● or ⚠ in texts. Use an icon from `src/components/ui/icons.ts`.

## Components

Import them from `src/components/ui`. If a look is missing, add a variant there instead of restyling one place.

### Buttons
- **`primary`**: the gradient. At most one per screen or dialog, besides Play.
- **`secondary`**: a neutral tint without a border. The normal choice.
- **`danger`**: red tint. Only for what deletes, resets or overwrites.
- **`ghost`**: no fill. For minor actions.
- **`tinted`**: reports a state that is switched on. It isn't a way to add colour.
- **States:** hover is a stronger fill, focus a 2 px purple ring, disabled 45% opacity. While its action runs, pass `busy`: the spinner replaces the label and the width stays the same.
- **Icon-only** buttons use `IconButton` and always have a `label`.

### Choices
- **Tabs:** `SegmentedControl`, with a gliding marker on a dark well. Use `underline` for the tabs of a panel, such as Queue and Lyrics.
- **Filters and options:** `Chip`, or `OptionCard` when a choice needs an explanation. Selected means purple.
- **On or off:** `ToggleSwitch`. `Checkbox` is only for picking items from a list.

### Fields and sliders
- `TextField`, `TextArea` and `Select`, with a `FieldLabel` above. Show a refused value with `error`, at the field itself.
- Sliders fill with flat purple. Song progress and volume alone use pink to purple (`range-brand`).

### Panels, cards and rows
- `Card variant="panel"` for a page section; `card` or `inset` inside it, without borders.
- A row or card with one action is clickable as a whole (`CardOpenButton`).
- The playing song has a pink wash and a pink title.
- A cover that is missing or won't load shows a neutral tile with an icon (`CoverImage`).

### Dialogs, menus and notifications
- **A dialog never opens over another dialog.** Show the next step in its place with a way back, or use a `Popover`.
- The footer has Cancel directly left of the main button. Leave the footer out if Close would be its only button.
- Ask before anything destructive: `ConfirmDialog` on a page, `ConfirmButton` inside a dialog.
- Notifications collect in a pile at the bottom right, which opens under the pointer.

### Loading and empty states
- Pages load with a skeleton shaped like the real page, dialogs with `LoadingBlock`.
- `EmptyState` has an icon, one clear sentence and, where there is a next step, a button for it.

### Now Playing stage
The one place that may look like hardware: display glass (`bg-glass`), a brushed faceplate (`bg-metal`), lit lamps (`text-lit-*`), a seven-segment clock and the blurred cover as light. Don't use any of it elsewhere.

## Do's and Don'ts

**Do**
- Start from an existing page and its components.
- Give every page the same heading, gaps and edges.
- Keep keyboard use complete: visible focus, Escape closes, focus returns to where it was.
- Check new screens at 1080×760, in German and with reduced motion.

**Don't**
- Don't use the gradient or glow for decoration.
- Don't write hex colours, `rgba()` or pixel sizes in components.
- Don't use emoji, text symbols or another icon library as icons.
- Don't put a small label above a title, or a badge on something normal.
- Don't stack dialogs, or nest bordered panels.
- Don't use the browser's own `alert()`, `<select>` or unstyled sliders.
- Don't add light surfaces, neutral greys, or blur behind panels and dialogs.

## Responsive Behavior

Auralune is a desktop app: the window opens at 1080×760 and can shrink to 880×560.

- **Narrow:** heading actions wrap below the title, the top bar drops labels before it hides anything, and track tables hide less important columns.
- **Low** (under 40 rem, `short:`): covers and titles shrink so the list keeps its room.
- **Wide:** content stays centred, at the width chosen in Settings.
- The listener can also scale the interface, which window breakpoints don't notice. Size to the container (`@container`) instead.

## Agent Prompt Guide

**Before you write a screen**
1. Open the page most like it: Library for lists, Radio for cards, Equalizer & DSP for controls.
2. Pick components from the [catalogue](skills/frontend/tailwind-v4/references/primitives.md).
3. Decide what the one main action is. Everything else is `secondary`.
4. Plan the loading, empty, error and busy states together with the normal one.

**Prompts that work**
- "Add a page as a `ViewPage`. First a `Card variant="panel"` with a `PageHeader` (icon, title, facts joined by ' · ', actions on the right), then one panel per section with a `SectionHeader`."
- "Add a dialog with `ModalShell size="md"`, `ModalHeader`, `ModalBody` and `ModalFooter`. Put Cancel (`secondary`) directly left of one `primary` button that names the action and is `busy` while it runs."
- "Add a setting as a compact `SettingRow` inside a `SettingsGroup`, with a `ToggleSwitch` on the right and the description under the title."

**Before you finish**
- Is there only one gradient button, and does every colour match its role?
- Does the page line up with the header and the other tabs?
- Does it work with the keyboard, in German, and in a second theme?
- Do `npm run lint`, `npm run typecheck` and `npm test` pass?
