export const UI_SCALE_KEY = 'auralune_ui_scale';

/** The stored zoom of the interface; `undefined` when there is none or it is out of range. */
export function parseUiScale(raw: string | null): number | undefined {
  const scale = parseFloat(raw ?? '');
  return scale >= 0.85 && scale <= 1.45 ? scale : undefined;
}
