import { growRowHeight } from '../../../utils/typography';

/** Heights (px) of a group heading at the default font size, with and without an album cover. */
const HEADING_HEIGHT_PX = { cover: 70, text: 62 } as const;

/** Height (px) of a group heading at the current font size. Counts three lines for its two, to leave room for their line height. */
export const trackGroupRowHeightPx = (withCover: boolean, fontDelta: number): number =>
  growRowHeight(withCover ? HEADING_HEIGHT_PX.cover : HEADING_HEIGHT_PX.text, fontDelta, 3);
