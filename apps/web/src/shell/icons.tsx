/** Icons Lucide does not have: the brand mark and layout thumbnails (drawing tools and chart types are in `toolIcons.tsx`). */

import type { Layout } from '../workspace/layouts.ts';

interface IconProps {
  className?: string;
}

/** The app's logo, "Alpha": one line that draws a C and crosses itself into an X. `apps/desktop/scripts/icons.py` reads this path for the small app icons. */
export function BrandMark({ className = 'size-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M23.5 2.725 L14.852 17.704 A7.142 7.142 0 0 1 8.667 21.275 A8.167 9.275 0 0 1 0.5 12 A8.167 9.275 0 0 1 8.667 2.725 A7.142 7.142 0 0 1 14.852 6.296 L15.066 6.667 L12.817 10.562 L11.478 8.244 A3.246 3.246 0 0 0 8.667 6.621 A4.272 5.379 0 0 0 4.395 12 A4.272 5.379 0 0 0 8.667 17.379 A3.246 3.246 0 0 0 11.478 15.756 L19.002 2.725 Z M18.975 13.438 L23.5 21.275 L19.002 21.275 L16.726 17.333 Z" />
    </svg>
  );
}

/** A thumbnail of a pane layout: its cells on its grid. */
export function LayoutIcon({ layout, className = 'size-[18px]' }: IconProps & { layout: Layout }) {
  const gap = 1.5;
  const size = 18;
  const cw = (size - gap * (layout.cols - 1)) / layout.cols;
  const ch = (size - gap * (layout.rows - 1)) / layout.rows;
  return (
    <svg viewBox="-3 -3 24 24" aria-hidden="true" className={className}>
      {layout.cells.map((cell, i) => (
        <rect
          key={i}
          x={cell.col * (cw + gap)}
          y={cell.row * (ch + gap)}
          width={cell.colSpan * cw + (cell.colSpan - 1) * gap}
          height={cell.rowSpan * ch + (cell.rowSpan - 1) * gap}
          rx="1"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
        />
      ))}
    </svg>
  );
}
