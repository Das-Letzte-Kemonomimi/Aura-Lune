import type { ReactElement, SVGProps } from 'react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'stroke'> {
  /** Width and height in pixels. */
  size?: number | string;
  /** Stroke width on the 24 × 24 grid. */
  stroke?: number;
}

export type Icon = (props: IconProps) => ReactElement;

interface IconShape {
  /** Drawn with the pen. The `fill` of the icon fills it, e.g. for a favourite that is on. */
  line?: string;
  /** Always filled: blades, arrowheads and diamonds. */
  solid?: string;
}

/**
 * Moves the drawing by half a pixel at 16 px. A line on a multiple of 1.5, the centre (12) included, then covers
 * one whole pixel instead of two half ones. `[data-icon]` in `styles/base.css` turns icons around the same centre.
 */
const VIEW_BOX = '-0.75 -0.75 24 24';

/** An icon of the Kitsune set, drawn in the current text colour. It is hidden from screen readers unless it has a label. */
export function createIcon(name: string, { line, solid }: IconShape): Icon {
  return function KitsuneIcon({ size = 24, stroke = 1.75, ...props }) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox={VIEW_BOX}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeLinejoin="miter"
        data-icon={name}
        aria-hidden={props['aria-label'] === undefined ? true : undefined}
        {...props}
      >
        {line !== undefined && <path d={line} />}
        {solid !== undefined && <path d={solid} fill="currentColor" stroke="none" />}
      </svg>
    );
  };
}
