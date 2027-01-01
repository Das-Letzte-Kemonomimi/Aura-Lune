/**
 * The Recap share card: the facts it shows and the one Canvas 2D drawing used both for the
 * preview on the summary slide and for the 1080×1920 PNG, so the two always match.
 */
import type { Translations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { derivePersonas } from '../../../views/stats/recapModel';
import { personaTitle } from '../../../views/stats/sections/personaLabels';
import type { StatsFormat } from '../../../views/stats/statsFormat';
import { artistCovers, storyCovers } from './recapStoryModel';
import { SHARE_CARD_SLEEVE } from './sleeves';

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1920;
const LIST_LENGTH = 5;

export interface ShareCard {
  title: string;
  /** The covers to try, best first: a song without artwork has none. */
  covers: string[];
  artists: string[];
  tracks: string[];
  minutes: string;
  genre: string | null;
  persona: string | null;
  labels: { artists: string; tracks: string; minutes: string; genre: string; persona: string; brand: string };
}

export function buildShareCard(recap: Recap, loc: Translations, format: StatsFormat, title: string): ShareCard {
  const persona = derivePersonas(recap).at(0);
  const { tops } = recap;
  return {
    title,
    covers: [...new Set([...artistCovers(recap), ...storyCovers(recap)])],
    artists: tops.artists.slice(0, LIST_LENGTH).map((artist) => artist.name),
    tracks: tops.tracks.slice(0, LIST_LENGTH).map((track) => track.name),
    minutes: format.number(Math.round(recap.totals.listened_ms / 60_000)),
    genre: tops.genres.at(0)?.name ?? null,
    persona: persona ? personaTitle(loc, persona.key) : null,
    labels: {
      artists: loc.recapModal.cardTopArtists,
      tracks: loc.recapModal.cardTopTracks,
      minutes: loc.recapModal.cardMinutes,
      genre: loc.recapModal.soundGenre,
      persona: loc.recapModal.personaLead,
      brand: loc.recapModal.title,
    },
  };
}

/** The card in words, for screen readers. */
export function shareCardText({ title, artists, tracks, minutes, genre, persona, labels }: ShareCard): string {
  const parts: Array<[string, string | null]> = [
    [labels.artists, artists.join(', ')],
    [labels.tracks, tracks.join(', ')],
    [labels.minutes, minutes],
    [labels.genre, genre],
    [labels.persona, persona],
  ];
  return [title, ...parts.flatMap(([label, value]) => (value ? `${label}: ${value}` : []))].join('. ');
}

/** Facts for the last slide that no other slide tells. */
export function summaryFacts(recap: Recap, loc: Translations, format: StatsFormat): { label: string; value: string }[] {
  const { habits, totals, audiophile } = recap;
  const facts: { label: string; value: string }[] = [];
  if (habits.longest_streak_days > 1) facts.push({ label: loc.stats.kpiStreak, value: format.days(habits.longest_streak_days) });
  if (habits.longest_session) facts.push({ label: loc.stats.longestSession, value: format.time(habits.longest_session.ms) });
  if (totals.has_baseline && totals.new_tracks > 0) facts.push({ label: loc.stats.kpiDiscoveries, value: format.number(totals.new_tracks) });
  if (audiophile.hires_share > 0) facts.push({ label: loc.stats.hiresShare, value: format.percent(audiophile.hires_share) });
  return facts;
}

/** A CSS colour built from theme variables, as the plain value a canvas understands. */
function resolveColour(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    // The media protocol answers with CORS headers, so the canvas stays exportable.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** The first of the covers that loads. */
export async function firstImage(
  covers: readonly string[],
  load: (src: string) => Promise<HTMLImageElement | null> = loadImage,
): Promise<HTMLImageElement | null> {
  for (const src of covers) {
    const image = await load(src);
    if (image) return image;
  }
  return null;
}

/** Shortens `text` with an ellipsis until it fits `maxWidth`. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

const MARGIN = 84;
const INNER = SHARE_CARD_WIDTH - MARGIN * 2;
const GAP = 48;

/** Draws the card in its own 1080×1920 units; the caller scales the context. */
function drawCard(ctx: CanvasRenderingContext2D, card: ShareCard, cover: HTMLImageElement | null) {
  const paper = resolveColour(SHARE_CARD_SLEEVE.paper);
  const ink = resolveColour(SHARE_CARD_SLEEVE.ink);
  const setFont = (weight: number, size: number) => {
    ctx.font = `${weight} ${size}px "Outfit Variable", Outfit, sans-serif`;
  };
  /** The largest size from `size` down to `minSize` in which `value` fits. */
  const fitSize = (value: string, weight: number, size: number, maxWidth: number, minSize: number) => {
    let fitted = size;
    setFont(weight, fitted);
    while (fitted > minSize && ctx.measureText(value).width > maxWidth) {
      fitted = Math.max(minSize, fitted - 4);
      setFont(weight, fitted);
    }
    return fitted;
  };
  const text = (value: string, x: number, y: number, weight: number, size: number, maxWidth: number, minSize = size) => {
    setFont(weight, fitSize(value, weight, size, maxWidth, minSize));
    ctx.fillText(fitText(ctx, value, maxWidth), x, y);
  };

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  text(card.labels.brand, MARGIN, 122, 700, 38, INNER);
  text(card.title, MARGIN, 236, 900, 112, INNER, 64);

  const top = 284;
  if (cover) {
    // Fill the square from the middle of the picture, as `object-cover` does.
    const side = Math.min(cover.naturalWidth, cover.naturalHeight);
    ctx.drawImage(cover, (cover.naturalWidth - side) / 2, (cover.naturalHeight - side) / 2, side, side, MARGIN, top, INNER, INNER);
  } else {
    // No cover: a bare record.
    const disc = (radius: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(SHARE_CARD_WIDTH / 2, top + INNER / 2, radius, 0, Math.PI * 2);
      ctx.fill();
    };
    disc(INNER / 2, ink);
    disc(INNER / 6, paper);
    disc(16, ink);
    ctx.fillStyle = ink;
  }

  const half = (INNER - GAP) / 2;
  // One size for both lists: names shrink together, and only what still does not fit is cut.
  const nameWidth = half - 46;
  const nameSize = Math.min(42, ...[...card.artists, ...card.tracks].map((name) => fitSize(name, 700, 42, nameWidth, 34)));
  const list = (label: string, items: string[], x: number) => {
    if (items.length === 0) return;
    text(label, x, 1274, 500, 34, half);
    items.forEach((item, i) => {
      const y = 1336 + i * 58;
      text(String(i + 1), x, y, 900, nameSize, 40);
      text(item, x + 46, y, 700, nameSize, nameWidth);
    });
  };
  list(card.labels.artists, card.artists, MARGIN);
  list(card.labels.tracks, card.tracks, MARGIN + half + GAP);

  ctx.fillRect(MARGIN, 1640, INNER, 4);
  const facts = [
    [card.labels.minutes, card.minutes],
    [card.labels.genre, card.genre],
    [card.labels.persona, card.persona],
  ].filter((fact): fact is [string, string] => fact[1] !== null);
  const width = (INNER - GAP * (facts.length - 1)) / facts.length;
  // One size for all three, so they read as one row.
  const factSize = Math.min(...facts.map(([, value]) => fitSize(value, 900, 64, width, 34)));
  facts.forEach(([label, value], i) => {
    const x = MARGIN + i * (width + GAP);
    text(label, x, 1708, 500, 32, width, 24);
    text(value, x, 1786, 900, factSize, width);
  });
}

/**
 * Draws the card on `canvas`, `width` pixels wide, and returns the cover it used. `wanted` is asked
 * after the font and the cover have loaded; when it says no, nothing is drawn.
 */
export async function paintShareCard(
  canvas: HTMLCanvasElement,
  card: ShareCard,
  width: number,
  wanted: () => boolean = () => true,
): Promise<HTMLImageElement | null> {
  const [cover] = await Promise.all([firstImage(card.covers), document.fonts.ready]);
  if (!wanted()) return null;
  canvas.width = width;
  canvas.height = Math.round((width * SHARE_CARD_HEIGHT) / SHARE_CARD_WIDTH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(width / SHARE_CARD_WIDTH, width / SHARE_CARD_WIDTH);
  drawCard(ctx, card, cover);
  return cover;
}

/**
 * The card as a `data:image/png;base64,…` URL. A cover that would taint the canvas (no CORS answer)
 * is dropped and the card is drawn again without it.
 */
export async function renderShareCardPng(card: ShareCard): Promise<string> {
  const canvas = document.createElement('canvas');
  if (!canvas.getContext('2d')) throw new Error('Canvas 2D is not available');
  const cover = await paintShareCard(canvas, card, SHARE_CARD_WIDTH);
  try {
    return canvas.toDataURL('image/png');
  } catch (e: unknown) {
    if (!(e instanceof DOMException) || e.name !== 'SecurityError' || !cover) throw e;
    await paintShareCard(canvas, { ...card, covers: [] }, SHARE_CARD_WIDTH);
    return canvas.toDataURL('image/png');
  }
}

/** A file name for the card: "auralune-recap-your-2026.png". */
export function shareCardFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `auralune-recap${slug ? `-${slug}` : ''}.png`;
}
