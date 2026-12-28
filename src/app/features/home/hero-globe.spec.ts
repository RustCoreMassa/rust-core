import { TestBed } from '@angular/core/testing';
import { DotGlobe } from './dot-globe';
import { HeroGlobe } from './hero-globe';

describe('DotGlobe', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('stays still without WebGL, and can still be destroyed', () => {
    const root = document.createElement('div');
    const canvas = document.createElement('canvas');
    root.append(canvas);
    const getContext = vi.spyOn(canvas, 'getContext').mockReturnValue(null);

    const globe = new DotGlobe(root);

    expect(getContext).toHaveBeenCalledWith('webgl', expect.anything());
    expect(globe.drawing).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[globe] WebGL is not available');
    expect(() => globe.destroy()).not.toThrow();
  });
});

describe('HeroGlobe', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('takes the canvas out of sight and of the tab order when the browser cannot draw it', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const fixture = TestBed.createComponent(HeroGlobe);
    const canvas: HTMLCanvasElement = fixture.nativeElement.querySelector('canvas');
    expect(canvas.classList.contains('off')).toBe(false);

    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(canvas.classList.contains('off')).toBe(true);
    });
  });

  it('starts no globe once the page is gone', async () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    const fixture = TestBed.createComponent(HeroGlobe);
    TestBed.tick(); // rendered: the globe's chunk is on its way
    fixture.destroy();
    await import('./dot-globe');
    await new Promise((r) => setTimeout(r));

    expect(getContext).not.toHaveBeenCalledWith('webgl', expect.anything());
  });
});
