/**
 * The Recap share card: the facts it shows (shared by the summary slide and the exported image)
 * and the Canvas 2D drawing that turns them into a 1080×1920 PNG.
 */
import type { Translations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { derivePersonas } from '../../../views/stats/recapModel';
import { personaTitle } from '../../../views/stats/sections/personaLabels';
import type { StatsFormat } from '../../../views/stats/statsFormat';
import type { SlidePalette } from './stage/themes';

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1920;
const LIST_LENGTH = 5;

export interface ShareCard {
  title: string;
  cover: string | null;
  artists: string[];
  tracks: string[];
  minutes: string;
  genre: string | null;
  persona: string | null;
  labels: { artists: string; tracks: string; minutes: string; genre: string; persona: string; brand: string };
}

export function buildShareCard(recap: Recap, loc: Translations, format: StatsFormat, title: string): ShareCard {
  const persona = derivePersonas(recap)[0];
  const { tops } = recap;
  return {
    title,
    cover: tops.artists[0]?.cover_path ?? tops.tracks[0]?.cover_path ?? tops.albums[0]?.cover_path ?? null,
    artists: tops.artists.slice(0, LIST_LENGTH).map((artist) => artist.name),
    tracks: tops.tracks.slice(0, LIST_LENGTH).map((track) => track.name),
    minutes: format.number(Math.round(recap.totals.listened_ms / 60_000)),
    genre: tops.genres[0]?.name ?? null,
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

/** Resolves a theme colour (`var(--accent-pink)`) to the value a canvas understands. */
function resolveColour(value: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(value.trim());
  if (!match) return value;
  return getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim() || '#b163ff';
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

/** Shortens `text` with an ellipsis until it fits `maxWidth`. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function drawCard(ctx: CanvasRenderingContext2D, card: ShareCard, palette: SlidePalette, cover: HTMLImageElement | null) {
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;
  const font = (weight: number, size: number) => `${weight} ${size}px "Outfit Variable", Outfit, sans-serif`;

  // Backdrop: dark base, two colour glows, a soft vignette.
  ctx.fillStyle = '#0b0714';
  ctx.fillRect(0, 0, W, H);
  const glow = (x: number, y: number, r: number, colour: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'transparent');
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  };
  glow(W * 0.1, H * 0.08, W * 0.95, resolveColour(palette.from));
  glow(W * 0.95, H * 0.9, W * 1.05, resolveColour(palette.to));
  glow(W * 0.6, H * 0.45, W * 0.5, resolveColour(palette.blob));
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.font = font(700, 34);
  ctx.fillText(card.labels.brand.toUpperCase(), W / 2, 120);
  ctx.font = font(900, 96);
  ctx.fillText(fitText(ctx, card.title, W - 160), W / 2, 230);

  // The cover, or a gradient tile when there is none (or it could not be loaded cleanly).
  const size = 560;
  const x = (W - size) / 2;
  const y = 300;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 48);
  ctx.clip();
  if (cover) {
    ctx.drawImage(cover, x, y, size, size);
  } else {
    const tile = ctx.createLinearGradient(x, y, x + size, y + size);
    tile.addColorStop(0, resolveColour(palette.from));
    tile.addColorStop(1, resolveColour(palette.to));
    ctx.fillStyle = tile;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();

  // Two columns of ranks.
  const column = (label: string, items: string[], left: number) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = font(700, 32);
    ctx.fillText(label.toUpperCase(), left, 980);
    ctx.fillStyle = '#ffffff';
    items.forEach((item, i) => {
      ctx.font = font(900, 44);
      ctx.fillText(`${i + 1}`, left, 1050 + i * 68);
      ctx.font = font(700, 42);
      ctx.fillText(fitText(ctx, item, 400), left + 50, 1050 + i * 68);
    });
  };
  column(card.labels.artists, card.artists, 90);
  column(card.labels.tracks, card.tracks, W / 2 + 30);

  // Facts row.
  const facts: Array<[string, string]> = [[card.labels.minutes, card.minutes]];
  if (card.genre) facts.push([card.labels.genre, card.genre]);
  facts.forEach(([label, value], i) => {
    const left = i === 0 ? 90 : W / 2 + 30;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = font(700, 32);
    ctx.fillText(label.toUpperCase(), left, 1460);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(900, 72);
    ctx.fillText(fitText(ctx, value, 440), left, 1545);
  });
  if (card.persona) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = font(700, 32);
    ctx.fillText(card.labels.persona.toUpperCase(), W / 2, 1670);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(900, 64);
    ctx.fillText(fitText(ctx, card.persona, W - 180), W / 2, 1745);
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = font(700, 30);
  ctx.fillText('auralune', W / 2, H - 70);
}

/**
 * Draws the card and returns it as a `data:image/png;base64,…` URL. A cover that would taint the
 * canvas (no CORS answer) is dropped and the card is drawn again with a gradient tile instead.
 */
export async function renderShareCardPng(card: ShareCard, palette: SlidePalette): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');
  const cover = card.cover ? await loadImage(card.cover) : null;
  drawCard(ctx, card, palette, cover);
  try {
    return canvas.toDataURL('image/png');
  } catch (e: unknown) {
    if (!(e instanceof DOMException) || e.name !== 'SecurityError' || !cover) throw e;
    drawCard(ctx, card, palette, null);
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
