/**
 * The icon size of each control, so call sites never pass `size` to an icon inside a `Button`,
 * `IconButton`, `Chip`, `PageHeader` or `SectionHeader`. The rules apply to direct `<svg>` children only; an icon
 * that must differ (a transport glyph, a rating star) says so with its own `size-*` class.
 * Every class is written out in full so Tailwind can find it.
 */
const px12 = "[&>svg:not([class*='size-'])]:size-3";
const px14 = "[&>svg:not([class*='size-'])]:size-3.5";
const px16 = "[&>svg:not([class*='size-'])]:size-4";
const px18 = "[&>svg:not([class*='size-'])]:size-4.5";
const px20 = "[&>svg:not([class*='size-'])]:size-5";
const px24 = "[&>svg:not([class*='size-'])]:size-6";
const px28 = "[&>svg:not([class*='size-'])]:size-7";

export const iconSize = {
  button: { xs: px12, sm: px14, md: px16, lg: px18 },
  iconButton: { xs: px12, sm: px14, toolbar: px16, md: px18, lg: px20, xl: px24, '2xl': px28 },
  chip: { xs: px12, sm: px14, md: px16, lg: px18 },
  pageHeader: px20,
  sectionHeader: "[&>svg]:size-4.5",
} as const;
