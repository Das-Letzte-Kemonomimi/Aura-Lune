/**
 * The icon size of each control, so call sites never pass `size` to an icon inside a `Button`,
 * `IconButton`, `Chip`, `PageHeader` or `SectionHeader`. The rules apply to direct `<svg>` children only; an icon
 * that must differ (a transport glyph, a rating star) says so with its own `size-*` class.
 * The icons are drawn for 16 px, so no control shows them smaller. Every class is written out in full so
 * Tailwind can find it.
 */
const px16 = "[&>svg:not([class*='size-'])]:size-4";
const px20 = "[&>svg:not([class*='size-'])]:size-5";
const px24 = "[&>svg:not([class*='size-'])]:size-6";

export const iconSize = {
  button: { xs: px16, sm: px16, md: px16, lg: px20 },
  iconButton: { xs: px16, sm: px16, toolbar: px16, md: px20, lg: px20, xl: px24 },
  chip: { xs: px16, sm: px16, md: px16 },
  pageHeader: px20,
  sectionHeader: '[&>svg]:size-5',
  menuItem: '[&>svg]:size-4',
  emptyState: '[&>svg]:size-6',
} as const;
