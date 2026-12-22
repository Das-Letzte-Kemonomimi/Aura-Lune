# Aura-Lune UI Primitives Reference

Import primitives from `src/components/ui` (`components/ui`). Each primitive accepts `className` merged last for layout spacing/sizing, never to re-style a variant at a call site — if a variant is missing, add it to the primitive itself. Extract a new primitive only after a pattern repeats 5+ times with the same look (or use an `@layer components` class at 3+ uses).

| Need | Primitive | Variants & Usage Notes |
|---|---|---|
| Dialog | `ModalShell` + `ModalHeader` / `ModalBody` / `ModalFooter` | `size`: `sm` (28rem) · `md` (35rem) · `lg` (42.5rem) · `xl` (51.25rem) · `2xl` (60rem) · `3xl` (67.5rem) · `full` (96vw × 90vh workspaces); `layer`, `placement` (`center` · `top`). Header: `icon`, `tone`, `title`, `subtitle`, `onClose` + `closeLabel`, `actions`. Owns radius, border, background, shadow, and `overflow-hidden`: pass only height or padding via `className`. Render nested dialogs next to the parent shell, not inside it. |
| Side drawer | `Drawer` + `ModalHeader` | Right-edge panel without a backdrop (queue). `onClose`, `labelledBy`; shares the dialog Escape stack. |
| Confirmation | `ConfirmDialog` | For anything destructive. Dialog footers: Cancel and close-only buttons are `secondary` (the default); a close-only button reads `loc.common.close`. |
| Action | `Button` | `variant`: `primary` · `secondary` · `tinted` · `danger` · `ghost`; `tone` (for `tinted`); `size`: `xs` · `sm` · `md` · `lg`; `type="button"` by default. `secondary` (borderless `bg-tint`) is the normal action; `primary` at most once per screen besides Play; `tinted` only reports a state that is on. |
| Icon-only action | `IconButton` | `variant`: `ghost` · `secondary` · `primary` (round gradient play button whose glow scales with size) · `danger` · `overlay` (round dark over artwork) · `transport` (round skip buttons beside play); `size`: `xs` (6) · `sm` (7) · `toolbar` (8, `rounded-xl`) · `md` (9) · `lg` (10) · `xl` (14) · `2xl` (16); **required** `label` (sets `aria-label` + tooltip). Never rebuild a round play button with `Button` + `rounded-full p-0`. |
| On/off option | `Chip` | `pressed` (sets `aria-pressed`), `tone` (default `purple`), `size`: `xs` · `sm` · `md` (level with `Button`) · `lg`. |
| Large choice | `OptionCard` | `pressed`, `tone` (default `purple`), `orientation`: `column` · `row` (compact list row); card-sized `Chip` (UI scale, icon style). |
| Tab / segmented bar | `SegmentedControl` | `items`, `value`, `onChange`, `label`, `tone` (default `purple`), `size`, `fullWidth`; keyboard arrows, `Home`, `End`. |
| Surface | `Card` | `variant`: `panel` (page section, bordered) · `card` · `inset` (both borderless, inside a panel); `padding`: `none` · `xs` (`px-3.5 py-2.5` tiles) · `row` (`px-4 py-3` toolbars, rows) · `sm` · `md` · `lg`; `interactive`, `highlight` (tone while active). |
| Section / setting | `SectionHeader`, `SettingRow` | `icon`, `title`, `description`, `actions` / `control`; `compact` (flat `px-4 py-3` inside `SettingsGroup`), `htmlFor` (turns title into `<label>`). Sub-controls go in `children` and mount only when relevant. |
| Grouped settings | `SettingsGroup` | `label` (uppercase eyebrow), `description`, `actions`; inset list whose children (`SettingRow compact`, `views/settings/ToggleRow`) are hairline-divided with no border of their own. |
| Control cluster | `ToolGroup` | `label`, `size`: `md` · `sm`, `role`; dark borderless `rounded-2xl` container for nav items and toolbar buttons. |
| Side navigation | `SettingsNav` | `groups` (`id`, `label`, `items` with `icon`/`badge`), `value`, `onChange`, `orientation`: `vertical` · `horizontal` · `responsive`; `tablist` with a solid `bg-place` active item; `responsive` becomes a side rail at `@3xl` inside `@container`. |
| Form fields | `TextField`, `TextArea`, `Select`, `FieldLabel` | `size`: `sm` · `md`; `mono`, `icon`; `endAction` (an `IconButton size="xs"` inside the right edge, e.g. clear). `Select` is the app's own drop-down (`value`, `options`, `onChange(value)`), never a native `<select>`. |
| Long choice list | `SearchableSelect` | Like `Select` with a search field (case-insensitive substring) for long lists such as fonts: `value`, `options`, `onChange(value)`, `searchLabel`, `emptyText`, `aria-label`. `ArrowDown`/`ArrowUp` move into the list, `Enter` in the field picks the first match, `Escape` closes. |
| Readout / status | `Badge`, `StatusDot` | `tone` (+ `neutral`), `size`: `xs` · `sm` · `md`, `shape`: `rounded` · `pill`, `mono`; `StatusDot` supports `pulse`. |
| Key / shortcut | `Kbd` | `size`: `sm` (shortcut lists) · `xs` (inline hints). |
| Slider | `SliderRow`, `NudgeButtons`, `RangeSlider`, `VerticalFader` | `SliderRow`: `label`, `value`, `min`/`max`/`step`, `format`, `tone`, `nudges`. `RangeSlider`: bare horizontal slider for hand-laid label/readout (`aria-label` required); `fillColor` (one colour for fill and thumb). `VerticalFader` (EQ bands, mixer channels): `label`, `value`, `min`/`max`/`step`, `origin` (fill starts there), `resetValue`, `color`, `valueText`; give it a height with `className`. Never style a vertical `<input type="range">`: WebKitGTK cannot drive it. Never use a raw range input with `accent-color`: base.css removes the native appearance. |
| Checkbox | `Checkbox` | Native checkbox in the theme accent. With `label`: a selectable option row; without: bare (`aria-label` required). Use `ToggleSwitch` for on/off settings. |
| Icon sizes | `iconSize` | Controls size their direct `<svg>` children (`Button` 12/14/16/18, `IconButton` 12/14/16/18/20/24/28, `Chip` 12/14/16/18, `PageHeader` 20). Do not pass `size` to those icons; override with a `size-*` class on the icon. |
| Notifications | `Toaster` | Floating bottom-right stack on the toast layer: `toasts`, `onDismiss`, `closeLabel`, `aboveDock`; `children` stack other floating notices. Rendered once, in `App`. |
| Menu | `Popover` + `MenuItem`, `MenuDivider` | `align`: `start` · `end`; `side`: `bottom` · `top`; `fixed` (triggers inside clipped tables/cards); `role`: `menu` · `dialog`. `anchor` + `trigger={null}` makes it a context menu at a pointer rectangle (`isOwnTrigger` for outside toggle buttons). Focuses first item, arrow keys/`Home`/`End`, Escape restores focus; `MenuItem` supports `selected` (`menuitemradio`) and `danger`. |
| Loading / empty | `Spinner`, `ProgressBar`, `EmptyState`, `EqBars` | `size`, `tone` (`Spinner` `current` inherits text colour), `label`. |
| Heading icon | `IconTile` | `tone`, `size`: `sm` · `md` · `lg`, `outlined` (already embedded in `SectionHeader`, `PageHeader`, `ModalHeader`). |
| Info box | `Callout` | `tone` (+ `danger`, announced as alert), `icon`; defaults to `text-ui text-fg`. |
| Switch | `common/ToggleSwitch` | The only switch; visual styling comes from `peer-checked:`. |
| Page heading | `PageHeader` | `title`, `description`, `icon`, `tone`, `actions` (the `h2` of a view or settings tab). |
| Main tab wrapper | `ViewPage` | The column every main tab renders in (`gap-5`, bottom room, fade-in). Settings and Now Playing keep their own layout. |
| Detail page header | `DetailHero` | Album, artist, playlist, collection and category pages: `onBack` + `backLabel`, `title`, `coverUrl` + `fallbackIcon`, `coverShape` (`round` for artists), `coverOverlay`, `backdrop`, `eyebrow`, `subtitle`, `meta`, `actions` (play, shuffle, queue, then an overflow menu). |
| Track row | `trackCardRow`, `trackTableRow`, `trackListRow`, `trackRowHeight` | Surface, hover and current-track highlight of every track row (`trackListRow`: borderless, used by streaming results). Row actions are `IconButton size="sm"` (`TrackAction` in library tables). |
| Album tile | `components/library/AlbumCard`, `albumGridClass`, `playlistGridClass` | Artwork, title, subtitle, optional play button; the whole card opens it. `variant`: `album` · `playlist` (stacked covers) · `artist` (round). The library grid uses `AlbumTiles` for its stats and menu. |
| Whole-card click | `CardOpenButton` | Invisible button covering a `relative` card or row (`label` names it). Other controls go above it with `relative z-2`. Never stretch a button with `after:inset-0`: its hover motion shrinks the click area back to the text. `data-stationary` on a row turns off button lift and glow inside it. |
| Switchable feature | `ToggleCard` | `title`, `icon`, `tone` (default `purple`; the icon stays neutral while off), `checked`, `onChange`, `badges`; dependent controls passed as `children`. |
| Settings tab | `views/settings/SettingsPage` | `title`, `description`, `icon`, `actions`, `SettingsGroup` children; at most one `primary` button per page. |

## Primitive Token Scales

- **Radius**: `rounded-md` (small controls, badges) · `rounded-lg` (buttons, fields, chips) · `rounded-xl` (cards, popovers) · `rounded-2xl` (modals, panels) · `rounded-full` (round icons, dots).
- **Control size**: `sm` (`px-2.5 py-1 text-xs`) · `md` (`px-3.5 py-2 text-ui`) · `lg` (`px-5 py-2.5 text-sm`), weight `font-semibold`.
- **Surface alpha**: neutral control `bg-tint`, hover `bg-tint-strong` · row hover `bg-white/8` · inset `bg-black/30`; borders `border-line` / `border-line-accent`.
- **Spacing**: modal sections `px-6 py-4` · cards `p-4` / `p-5` · section gaps `gap-4` / `gap-6`.
- **Tints (`ui/tones.ts`)**: info box and tinted button `bg-X/15 border-X/35 text-accent-X`; pressed chip `bg-X/20 border-X text-accent-X`, except purple `bg-X/35 text-fg`; badge `bg-X/20 text-accent-X`. Always use `accent-*` tokens rather than raw palette names (`pink-500`, `sky-400`).
