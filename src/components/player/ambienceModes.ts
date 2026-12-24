/** Anime ambience effects (falling petals, rain, …), in the order they are listed. */
export const AMBIENCE_MODES = [
  'off',
  // Nature
  'sakura',
  'momiji',
  'feathers',
  'snow',
  'rain',
  'butterflies',
  'bubbles',
  // Light
  'fireflies',
  'embers',
  'lanterns',
  'bokeh',
  'neon_rain',
  'matrix_rain',
  // Sky
  'meteor_shower',
  'aurora',
  'fireworks',
] as const;

export type AmbienceMode = (typeof AMBIENCE_MODES)[number];
