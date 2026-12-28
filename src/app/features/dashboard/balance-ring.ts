import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { RingSlice, formatShare } from '../../core/launchpad/portfolio';
import { formatUsd } from '../../core/utils/display-amount';

const SIZE = 200;
const C = SIZE / 2;
const R = 92;
const CIRCUMFERENCE = 2 * Math.PI * R;
/** Space between two segments, in viewBox units (~2 px on screen). */
const GAP = 2;
/** The shortest a segment is drawn, so a tiny share still shows. */
const MIN_ARC = 0.8;

interface Arc {
  slice: RingSlice;
  dash: string;
  offset: number;
}

/**
 * The balance ring: one segment per token with a value, in the list's order from the top,
 * clockwise; the total in the middle. Hovering a segment (or setting `active` from the list)
 * shows that token's value and share in the middle and dims the rest. The list beside it is the
 * text version; the ring carries a summary for screen readers.
 */
@Component({
  selector: 'app-balance-ring',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ring">
      <svg
        [attr.viewBox]="viewBox"
        role="img"
        [attr.aria-label]="summary()"
        (mouseleave)="active.set(null)"
      >
        <circle class="track" [attr.cx]="c" [attr.cy]="c" [attr.r]="r" />
        <g [attr.transform]="rotate">
          @for (a of arcs(); track a.slice.key) {
            <circle
              class="arc"
              [attr.cx]="c"
              [attr.cy]="c"
              [attr.r]="r"
              [attr.stroke]="a.slice.color"
              [attr.stroke-dasharray]="a.dash"
              [attr.stroke-dashoffset]="a.offset"
              [class.on]="active() === a.slice.key"
              [class.dim]="active() !== null && active() !== a.slice.key"
            />
          }
          @for (a of arcs(); track a.slice.key) {
            <circle
              class="hit"
              [attr.cx]="c"
              [attr.cy]="c"
              [attr.r]="r"
              [attr.stroke-dasharray]="a.dash"
              [attr.stroke-dashoffset]="a.offset"
              (mouseenter)="active.set(a.slice.key)"
            />
          }
        </g>
      </svg>
      <div class="center" aria-hidden="true">
        @if (loading()) {
          <span class="skeleton total-skeleton"></span>
          <span class="caption">Total balance</span>
        } @else if (activeSlice(); as s) {
          <span class="caption name">{{ s.label }}</span>
          <strong class="value" [style.font-size.px]="fontSize(sliceValue(s))">{{
            sliceValue(s)
          }}</strong>
          <span class="caption" [style.color]="s.color">{{ share(s.tenths) }}</span>
        } @else {
          <strong class="value" [style.font-size.px]="fontSize(totalText())">{{
            totalText()
          }}</strong>
          <span class="caption">Total balance</span>
        }
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .ring {
      position: relative;
      width: 100%;
      max-width: 280px;
      margin: 0 auto;
      aspect-ratio: 1;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    circle {
      fill: none;
    }
    .track {
      stroke: rgba(255, 255, 255, 0.07);
      stroke-width: 6;
    }
    .arc {
      stroke-width: 6;
      transition:
        stroke-width 0.2s var(--ease-out),
        opacity 0.2s var(--ease-out);
    }
    .arc.on {
      stroke-width: 10;
    }
    .arc.dim {
      opacity: 0.3;
    }
    .hit {
      stroke: transparent;
      stroke-width: 26;
      pointer-events: stroke;
      cursor: default;
    }
    .center {
      position: absolute;
      inset: 18%;
      display: grid;
      place-content: center;
      justify-items: center;
      gap: 4px;
      text-align: center;
      pointer-events: none;
    }
    .value {
      font: 700 34px/1.1 var(--font-display);
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.01em;
      white-space: nowrap;
    }
    .caption {
      color: var(--gray-500);
      font-size: 14px;
      font-variant-numeric: tabular-nums;
    }
    .name {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--white);
      font-weight: 600;
    }
    .total-skeleton {
      width: 130px;
      height: 38px;
    }
    @media (prefers-reduced-motion: reduce) {
      .arc {
        transition: none;
      }
    }
  `,
})
export class BalanceRing {
  readonly slices = input.required<readonly RingSlice[]>();
  /** The total in USD; null when nothing has a price. */
  readonly total = input<number | null>(null);
  /** Balances or prices still being read. */
  readonly loading = input(false);
  /** The highlighted segment's key, shared with the list. */
  readonly active = model<string | null>(null);

  protected readonly viewBox = `0 0 ${SIZE} ${SIZE}`;
  protected readonly c = C;
  protected readonly r = R;
  /** Segments start at the top. */
  protected readonly rotate = `rotate(-90 ${C} ${C})`;
  protected readonly share = formatShare;

  protected readonly arcs = computed<Arc[]>(() => {
    const slices = this.slices();
    if (slices.length === 1) return [{ slice: slices[0], dash: `${CIRCUMFERENCE} 0`, offset: 0 }];
    let start = 0;
    return slices.map((slice) => {
      const length = slice.fraction * CIRCUMFERENCE;
      const drawn = Math.max(length - GAP, MIN_ARC);
      const arc = {
        slice,
        dash: `${drawn} ${CIRCUMFERENCE - drawn}`,
        offset: -(start + Math.min(GAP, length) / 2),
      };
      start += length;
      return arc;
    });
  });

  protected readonly activeSlice = computed(
    () => this.slices().find((s) => s.key === this.active()) ?? null,
  );
  protected readonly totalText = computed(() => {
    const total = this.total();
    return total === null ? '—' : formatUsd(total);
  });
  protected readonly summary = computed(() => {
    const parts = this.slices().map((s) => `${s.label} ${formatShare(s.tenths)}`);
    return parts.length
      ? `Balance by value, ${this.totalText()} in all: ${parts.join(', ')}`
      : `Total balance ${this.totalText()}`;
  });

  /** A segment's value; "≤" when it's capped at the MAS behind its price. */
  protected sliceValue(slice: RingSlice): string {
    return (slice.capped ? '≤ ' : '') + formatUsd(slice.usd);
  }

  /** Smaller type for longer amounts, so they stay inside the ring. */
  protected fontSize(text: string): number {
    return text.length <= 8 ? 34 : text.length <= 11 ? 28 : 22;
  }
}
