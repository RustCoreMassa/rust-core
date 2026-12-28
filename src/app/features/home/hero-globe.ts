import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import type { DotGlobe } from './dot-globe';

/**
 * The home hero's globe: the land in ember dots, orbits and routes between cities, the RustCore R
 * turning at its core, over the hero's ember and blue light. Drag it or turn it with the arrow
 * keys. Its code (WebGL, the land map) is loaded after the page shows, in a chunk of its own;
 * without WebGL only the light stays.
 */
@Component({
  selector: 'app-hero-globe',
  template: `
    <div class="backdrop" aria-hidden="true"></div>
    <div class="glow" aria-hidden="true"></div>
    <canvas
      tabindex="0"
      role="img"
      aria-label="A globe of ember dots with the RustCore R at its core. Drag it, or use the arrow keys, to turn it."
      [class.off]="!drawing()"
    ></canvas>
  `,
  styleUrl: './hero-globe.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeroGlobe {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** False when the browser can't draw it (no WebGL): the canvas leaves the tab order. */
  protected readonly drawing = signal(true);

  constructor() {
    let globe: DotGlobe | null = null;
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
      gone = true;
      globe?.destroy();
    });
    afterNextRender(() => {
      import('./dot-globe')
        .then(({ DotGlobe }) => {
          if (gone) return;
          globe = new DotGlobe(this.host.nativeElement);
          this.drawing.set(globe.drawing);
        })
        .catch((err) => {
          console.warn('[globe] not loaded:', err);
          this.drawing.set(false);
        });
    });
  }
}
