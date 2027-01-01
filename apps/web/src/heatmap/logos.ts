/**
 * Round coin icons for the canvas, from the app's own sheet. It arrives after the map is drawn;
 * `onReady` says when. CoinGecko's pictures are not used: only its paid plans give that right.
 */

import sheetUrl from '../coins/coins.webp';
import { pairIcon, SHEET_COLUMNS } from '../coins/pair.ts';

/** Drawn size of a cut logo; the largest tiles need no more. */
const CUT_PX = 176;

function cut(source: CanvasImageSource, x: number, y: number, side: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  const size = Math.min(CUT_PX, Math.max(32, Math.round(side)));
  out.width = size;
  out.height = size;
  const ctx = out.getContext('2d');
  if (ctx !== null) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, x, y, side, side, 0, 0, size, size);
  }
  return out;
}

export class Logos {
  private readonly cuts = new Map<number, HTMLCanvasElement>();
  private sheet: HTMLImageElement | null = null;
  private readonly listeners = new Set<() => void>();

  onReady(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private ready(): void {
    for (const listener of this.listeners) listener();
  }

  /** The icon of `symbol@venue`, or `null` when there is none (yet). */
  get(instrument: string): HTMLCanvasElement | null {
    const at = pairIcon(instrument).base;
    if (at === null) return null;
    const known = this.cuts.get(at);
    if (known !== undefined) return known;
    if (this.sheet === null) {
      this.sheet = new Image();
      this.sheet.onload = () => this.ready();
      this.sheet.src = sheetUrl;
    }
    if (!this.sheet.complete || this.sheet.naturalWidth === 0) return null;
    const side = this.sheet.naturalWidth / SHEET_COLUMNS;
    const made = cut(this.sheet, (at % SHEET_COLUMNS) * side, Math.floor(at / SHEET_COLUMNS) * side, side);
    this.cuts.set(at, made);
    return made;
  }
}

/** One store for the page: the map, its card and its table show the same pictures. */
export const logos = new Logos();
