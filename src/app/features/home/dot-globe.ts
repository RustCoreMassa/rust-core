import { LAND_PNG } from './dot-globe-land';

/**
 * An interactive globe of dots in plain WebGL, no library: the land as dots, ember orbits and
 * routes between cities, the RustCore R with its cube at the core. Drag it, or turn it with the
 * arrow keys; it spins slowly by itself and rests while it's off screen. Colours come from the
 * root's CSS variables (--globe-red, --globe-orange, --globe-amber, --globe-line,
 * --globe-line-head).
 *
 *   const globe = new DotGlobe(rootElement); // the root holds the <canvas>
 *   globe.destroy();                         // when the page goes
 */
export interface DotGlobeOptions {
  /** The canvas's size relative to the globe (the SCSS's 144 %). */
  readonly canvasScale: number;
  /** Degrees between dots: smaller is denser. */
  readonly step: number;
  /** Dot size in px, for a 600 px globe. */
  readonly dotSize: number;
  /** The spin by itself, radians a second (0 = still). */
  readonly autoSpeed: number;
  /** How fast it slows down after a drag. */
  readonly friction: number;
  /** Longitude in front at the start. */
  readonly startLon: number;
  /** Tilt at the start, degrees. */
  readonly startLat: number;
  /** Up/down tilt limit, degrees. */
  readonly maxTilt: number;
  /** The R at the core. */
  readonly logo: boolean;
  /** The letter's height, in globe radii. */
  readonly logoSize: number;
  /** How far the letter sways left and right, degrees. */
  readonly logoSway: number;
  /** Lines around the globe (0–6). */
  readonly orbits: number;
  /** Lines between cities at once. */
  readonly routes: number;
  /** px. */
  readonly lineWidth: number;
  /** [latitude, longitude]. */
  readonly cities: readonly (readonly [number, number])[];
}

const DEFAULTS: DotGlobeOptions = {
  canvasScale: 1.44,
  step: 1.15,
  dotSize: 2.3,
  autoSpeed: 0.12,
  friction: 2.2,
  startLon: 20,
  startLat: 18,
  maxTilt: 80,
  logo: true,
  logoSize: 0.86,
  logoSway: 26,
  orbits: 5,
  routes: 4,
  lineWidth: 1.5,
  cities: [
    [40.7, -74],
    [37.8, -122.4],
    [-23.5, -46.6],
    [51.5, -0.1],
    [44.4, 26.1],
    [6.5, 3.4],
    [25.2, 55.3],
    [1.35, 103.8],
    [35.7, 139.7],
    [-33.9, 151.2],
    [-33.9, 18.4],
    [28.6, 77.2],
  ],
};

type Vec3 = [number, number, number];
/** 3×3, by columns. */
type Mat3 = number[];

const RAD = Math.PI / 180;
/** The camera's distance, in globe radii. */
const CAMERA = 4;
const LAND_DOT = 0;
const RIM_DOT = 1;
const CITY = 3;
const LOGO_EDGE = 4;
const LOGO_FILL = 5;
const CUBE_EDGE = 6;
const CUBE_FILL = 7;

/** The RustCore logo: the outline of the R, in the original drawing's units. */
const LOGO = {
  center: [520, 495.5] as const,
  height: 527,
  depth: 62,
  shapes: [
    // the cut corner at the top left
    [
      [
        [380, 232],
        [434, 232],
        [288, 379],
        [288, 325],
      ],
    ],
    // the letter's body and the window in it
    [
      [
        [473, 232],
        [644, 232],
        [737, 325],
        [737, 465],
        [644, 558],
        [396, 558],
        [396, 759],
        [288, 759],
        [288, 418],
      ],
      [
        [396, 325],
        [613, 325],
        [644, 356],
        [644, 434],
        [613, 465],
        [396, 465],
      ],
    ],
    // the leg
    [
      [
        [489, 581],
        [613, 581],
        [752, 759],
        [628, 759],
      ],
    ],
  ] as readonly (readonly (readonly (readonly [number, number])[])[])[],
  cube: { center: [520, 395] as const, size: 71 },
};

/** The orbits: tilt, direction, radius, speed, trail length, starting phase. */
const ORBITS = [
  { tilt: 14, node: 20, r: 1.12, speed: 0.55, len: 3.6, phase: 0.4 },
  { tilt: 58, node: 130, r: 1.2, speed: -0.42, len: 3.9, phase: 2.2 },
  { tilt: -28, node: 75, r: 1.08, speed: 0.48, len: 2.8, phase: 4.1 },
  { tilt: -66, node: 10, r: 1.16, speed: 0.38, len: 3.2, phase: 5.3 },
  { tilt: 36, node: 215, r: 1.24, speed: -0.5, len: 3.0, phase: 1.3 },
  { tilt: 82, node: 300, r: 1.1, speed: 0.44, len: 2.6, phase: 3.2 },
];

const DOT_VS = `
  attribute vec3 aPos;
  attribute float aKind;
  uniform mat3 uRot, uLogoRot, uCubeRot;
  uniform vec3 uCubePos;
  uniform float uFade, uScale, uDot, uDpr, uTime, uHover, uIntro;
  uniform vec2 uPointer;
  uniform vec3 uRed, uOrange, uAmber;
  varying vec4 vColor;
  varying float vKind, vSize, vPulse;

  void main() {
    bool core = aKind > 3.5;
    vec3 p = uRot * aPos;
    if (aKind > 5.5) p = uLogoRot * (uCubePos + uCubeRot * aPos);
    else if (core) p = uLogoRot * aPos;
    float z = p.z;

    // the dots near the pointer rise off the globe
    float near = 0.0;
    if (!core && z > 0.0) {
      near = uHover * smoothstep(0.34, 0.0, distance(p.xy, uPointer));
      p *= 1.0 + near * 0.07;
    }

    float persp = ${CAMERA.toFixed(1)} / (${CAMERA.toFixed(1)} - p.z);
    vec2 s = p.xy * persp;
    gl_Position = vec4(s * uScale, 0.0, 1.0);

    // red at the top, orange in the middle, amber at the bottom
    float h = s.y * 0.85 + s.x * 0.3;
    vec3 c = mix(uAmber, uOrange, smoothstep(-0.95, -0.05, h));
    c = mix(c, uRed, smoothstep(0.05, 0.85, h));

    float size = uDot * persp;
    float a;
    vPulse = 0.0;

    if (aKind < 0.5) {                       // land
      a = z > 0.0 ? mix(0.75, 1.0, z) : 0.13;
      c = mix(c, uRed, near);
      size *= z > 0.0 ? mix(0.72, 1.0, z) + near * 0.7 : 0.7;
      // the map fades behind the logo, so the letter reads
      a *= mix(1.0, uFade, smoothstep(0.62, 0.36, length(s)));
    } else if (aKind < 1.5) {                // the sphere's outline
      float light = smoothstep(-0.7, 1.0, dot(normalize(s + 0.0001), vec2(0.86, 0.5)));
      a = z > -0.05 ? smoothstep(0.42, 0.0, z) * mix(0.1, 0.75, light) + near * 0.3 : 0.0;
      size *= 0.6;
    } else if (aKind < 3.5) {                // cities
      a = smoothstep(-0.02, 0.18, z);
      c = uRed;
      vPulse = fract(uTime * 0.45 + aPos.x * 7.3 + aPos.y * 3.1);
      size = 20.0 * uDpr * persp;
    } else if (aKind < 5.5) {                // the R
      bool front = aPos.z > 0.0;
      bool edge = aKind < 4.5;
      c = mix(uOrange, uRed, smoothstep(-0.25, 0.2, s.y));
      a = edge ? (front ? 1.0 : 0.4) : (front ? 0.85 : 0.3);
      size *= edge ? 0.8 : 0.72;
    } else {                                 // the cube in the letter's window
      bool edge = aKind < 6.5;
      float face = z - (uLogoRot * uCubePos).z;
      c = mix(uOrange, uAmber, smoothstep(0.0, 0.05, aPos.y));
      a = smoothstep(-0.05, 0.03, face) * (edge ? 0.95 : 0.8) + 0.08;
      size *= edge ? 0.8 : 0.7;
    }

    // at the start, the globe draws itself from the top down
    a *= smoothstep(0.0, 0.35, uIntro * 1.4 - (1.0 - s.y) * 0.5);

    vKind = aKind;
    vSize = size + 1.0;
    gl_PointSize = vSize;
    vColor = vec4(c, a);
  }`;

const DOT_FS = `
  precision mediump float;
  uniform highp float uDpr;
  varying vec4 vColor;
  varying float vKind, vSize, vPulse;

  void main() {
    float d = length(gl_PointCoord - 0.5) * vSize;
    float a;
    if (vKind > 2.5 && vKind < 3.5) {
      float px = d / uDpr;
      float ring = 1.0 - smoothstep(0.5, 1.2, abs(px - 3.4));
      float wave = (1.0 - smoothstep(0.4, 1.4, abs(px - mix(3.4, 9.0, vPulse)))) * (1.0 - vPulse) * 0.6;
      a = max(ring, wave);
    } else {
      a = 1.0 - smoothstep(vSize * 0.5 - 1.0, vSize * 0.5, d);
    }
    a *= vColor.a;
    gl_FragColor = vec4(vColor.rgb * a, a);
  }`;

const LINE_VS = `
  attribute vec2 aPos;
  attribute vec3 aData; // side (-1..1), alpha, 1 = the line's head
  varying vec3 vData;
  void main() { vData = aData; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const LINE_FS = `
  precision mediump float;
  uniform vec3 uLine, uHead;
  uniform float uHalf;
  varying vec3 vData;
  void main() {
    float edge = 1.0 - smoothstep(uHalf - 1.0, uHalf, abs(vData.x) * uHalf);
    float a = edge * vData.y;
    gl_FragColor = vec4(mix(uLine, uHead, vData.z) * a, a);
  }`;

const HEAD_VS = `
  attribute vec2 aPos;
  attribute vec2 aData; // size, alpha
  varying vec2 vData;
  void main() { vData = aData; gl_PointSize = aData.x; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const HEAD_FS = `
  precision mediump float;
  uniform vec3 uHead;
  varying vec2 vData;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float px = 2.0 / vData.x;
    float disc = 1.0 - smoothstep(0.36 - px, 0.36, d);
    float glow = pow(max(0.0, 1.0 - d), 2.0) * 0.45;
    float a = max(disc, glow) * vData.y;
    gl_FragColor = vec4(uHead * a, a);
  }`;

// ---- helpers ----
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function fromLatLon(lat: number, lon: number, r = 1): Vec3 {
  const c = Math.cos(lat * RAD) * r;
  return [c * Math.sin(lon * RAD), Math.sin(lat * RAD) * r, c * Math.cos(lon * RAD)];
}

/** By columns: first the turn around the axis, then the tilt. */
function rotation(yaw: number, pitch: number): Mat3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [cy, sy * sp, -sy * cp, 0, cp, sp, sy, -cy * sp, cy * cp];
}

const apply = (m: Mat3, p: Vec3): Vec3 => [
  m[0] * p[0] + m[3] * p[1] + m[6] * p[2],
  m[1] * p[0] + m[4] * p[1] + m[7] * p[2],
  m[2] * p[0] + m[5] * p[1] + m[8] * p[2],
];

type IsLand = (lat: number, lon: number) => boolean;
type Push = (x: number, y: number, z: number, kind: number) => void;

function readLand(): Promise<IsLand> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return reject(new Error('No 2D canvas'));
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      resolve((lat, lon) => {
        const x = Math.floor(((lon + 540) % 360) * 2) % c.width;
        const y = clamp(Math.floor((90 - lat) * 2), 0, c.height - 1);
        return data[(y * c.width + x) * 4] > 127;
      });
    };
    img.onerror = () => reject(new Error('The land map did not load'));
    img.src = LAND_PNG;
  });
}

/**
 * The R in relief, in dots: a dense outline front and back, the front face filled, sparse
 * sides; then the cube around its own centre. Returns the cube's position.
 */
function buildLogo(size: number, push: Push): Vec3 {
  const { center, height, depth, shapes, cube } = LOGO;
  const k = size / height;
  const half = (depth / 2) * k;
  const add = (x: number, y: number, z: number, kind: number) =>
    push((x - center[0]) * k, (center[1] - y) * k, z, kind);
  const inside = (
    rings: readonly (readonly (readonly [number, number])[])[],
    x: number,
    y: number,
  ) => {
    let hit = false;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
      }
    return hit;
  };

  for (const rings of shapes) {
    for (const ring of rings)
      ring.forEach(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length];
        const len = Math.hypot(bx - ax, by - ay);
        const line = (gap: number, z: number, kind: number) => {
          const n = Math.round(len / gap);
          for (let s = 0; s < n; s++)
            add(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n, z, kind);
        };
        line(3.2, half, LOGO_EDGE);
        line(4.5, -half, LOGO_EDGE);
        for (const t of [-0.5, 0, 0.5]) line(9, half * t - 1e-4, LOGO_FILL);
        // the edge at the corner
        for (let s = 1; s < 14; s++) add(ax, ay, half * (1 - (2 * s) / 14), LOGO_EDGE);
      });
    let row = 0;
    for (let y = 236; y < 759; y += 7.6, row++) {
      for (let x = 288 + (row % 2) * 4.4; x < 756; x += 8.8)
        if (inside(rings, x, y)) add(x, y, half, LOGO_FILL);
    }
  }

  const h = (cube.size / 2) * k;
  for (let a = 0; a < 3; a++)
    for (const side of [-1, 1]) {
      const n = 8;
      for (let i = 0; i <= n * 3; i++)
        for (let j = 0; j <= n * 3; j++) {
          const rim = i % (n * 3) === 0 || j % (n * 3) === 0;
          if (!rim && (i % 3 || j % 3)) continue;
          const p: Vec3 = [0, 0, 0];
          p[a] = side * h;
          p[(a + 1) % 3] = ((2 * i) / (n * 3) - 1) * h;
          p[(a + 2) % 3] = ((2 * j) / (n * 3) - 1) * h;
          push(p[0], p[1], p[2], rim ? CUBE_EDGE : CUBE_FILL);
        }
    }
  return [(cube.center[0] - center[0]) * k, (center[1] - cube.center[1]) * k, 0];
}

interface Program {
  readonly p: WebGLProgram;
  readonly u: Record<string, WebGLUniformLocation | null>;
  readonly a: Record<string, number>;
}

interface Orbit {
  readonly r: number;
  readonly speed: number;
  readonly len: number;
  readonly phase: number;
  /** Two perpendicular axes in the orbit's plane. */
  readonly u: Vec3;
  readonly v: Vec3;
}

interface Route {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly angle: number;
  age: number;
  readonly life: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  alpha: number;
  mix: number;
}

interface Lines {
  readonly back: number[];
  readonly front: number[];
  readonly heads: number[];
}

interface Colors {
  readonly red: number[];
  readonly orange: number[];
  readonly amber: number[];
  readonly line: number[];
  readonly head: number[];
}

export class DotGlobe {
  private readonly canvas: HTMLCanvasElement;
  private readonly opt: DotGlobeOptions;
  private readonly reduced: boolean;
  private readonly gl: WebGLRenderingContext | null;
  private readonly off = new AbortController();

  private yaw: number;
  private pitch: number;
  private readonly auto: number;
  private vYaw: number;
  private vPitch = 0;
  /** How far the logo leans while the globe is dragged. */
  private readonly lean = { x: 0, y: 0 };
  private readonly pointer = { x: 0, y: 0, tx: 0, ty: 0, hover: 0, inside: false };
  private drag: { id: number; x: number; y: number; t: number } | null = null;
  private time = 0;
  private intro: number;
  private last = 0;
  private raf = 0;
  private visible = true;

  private orbits: Orbit[] = [];
  private routes: Route[] = [];
  private dots = new Float32Array();
  private cubePos: Vec3 = [0, 0, 0];
  private dotProg: Program | null = null;
  private lineProg: Program | null = null;
  private headProg: Program | null = null;
  private dotBuf: WebGLBuffer | null = null;
  private lineBuf: WebGLBuffer | null = null;
  private headBuf: WebGLBuffer | null = null;
  private colors: Colors | null = null;
  private dpr = 1;
  private radius = 0;
  private scale = 1;
  private resizeObserver?: ResizeObserver;
  private viewObserver?: IntersectionObserver;

  constructor(
    private readonly root: HTMLElement,
    options: Partial<DotGlobeOptions> = {},
  ) {
    this.canvas = root.querySelector('canvas')!;
    this.opt = { ...DEFAULTS, ...options };
    this.reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.yaw = -this.opt.startLon * RAD;
    this.pitch = this.opt.startLat * RAD;
    this.auto = this.reduced ? 0 : this.opt.autoSpeed;
    this.vYaw = this.auto;
    this.intro = this.reduced ? 1 : 0;

    this.gl = this.canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!this.gl) {
      console.warn('[globe] WebGL is not available');
      return;
    }

    this.initOrbits();
    this.bindEvents();
    readLand()
      .then((isLand) => {
        if (this.off.signal.aborted) return;
        this.buildDots(isLand);
        this.initGL();
        this.resize();
        this.play();
      })
      .catch((err) => console.warn('[globe]', err));
  }

  /** True when the browser could draw it (WebGL). */
  get drawing(): boolean {
    return this.gl !== null;
  }

  destroy(): void {
    this.off.abort();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resizeObserver?.disconnect();
    this.viewObserver?.disconnect();
    // Browsers keep only a few WebGL contexts: give this one back now, not at garbage collection.
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // ---- geometry ----
  private buildDots(isLand: IsLand): void {
    const data: number[] = [];
    const push: Push = (x, y, z, kind) => data.push(x, y, z, kind);

    const { step } = this.opt;
    for (let lat = -90 + step / 2; lat < 90; lat += step) {
      const n = Math.max(1, Math.round((360 / step) * Math.cos(lat * RAD)));
      for (let i = 0; i < n; i++) {
        const lon = (i / n) * 360 - 180;
        const [x, y, z] = fromLatLon(lat, lon);
        push(x, y, z, isLand(lat, lon) ? LAND_DOT : RIM_DOT);
      }
    }

    for (const [lat, lon] of this.opt.cities) {
      const [x, y, z] = fromLatLon(lat, lon, 1.004);
      push(x, y, z, CITY);
    }

    // the logo goes last, so it's drawn over the map
    this.cubePos = this.opt.logo ? buildLogo(this.opt.logoSize, push) : [0, 0, 0];
    this.dots = new Float32Array(data);
  }

  private initOrbits(): void {
    this.orbits = ORBITS.slice(0, this.opt.orbits).map((o) => {
      const t = o.tilt * RAD;
      const n = o.node * RAD;
      return {
        ...o,
        u: [Math.cos(n), 0, -Math.sin(n)],
        v: [Math.sin(n) * Math.cos(t), Math.sin(t), Math.cos(n) * Math.cos(t)],
      };
    });
    const count = this.opt.cities.length > 1 ? this.opt.routes : 0;
    this.routes = Array.from({ length: count }, (_, i) => this.newRoute(-i * 1.4));
  }

  /** Two cities neither too close nor at the antipodes. */
  private newRoute(age = 0): Route {
    const { cities } = this.opt;
    const pick = () => {
      const [lat, lon] = cities[Math.floor(Math.random() * cities.length)];
      return fromLatLon(lat, lon);
    };
    let a: Vec3;
    let b: Vec3;
    let angle: number;
    let tries = 0;
    do {
      a = pick();
      b = pick();
      angle = Math.acos(clamp(dot3(a, b), -1, 1));
    } while ((angle < 0.45 || angle > 2.4) && ++tries < 40);
    return { a, b, angle: Math.max(angle, 0.001), age, life: 3.6 + angle };
  }

  // ---- WebGL ----
  private program(vs: string, fs: string): Program {
    const gl = this.gl!;
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(p) ?? 'program');
    const u: Record<string, WebGLUniformLocation | null> = {};
    const a: Record<string, number> = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i)!;
      u[name] = gl.getUniformLocation(p, name);
    }
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) {
      const { name } = gl.getActiveAttrib(p, i)!;
      a[name] = gl.getAttribLocation(p, name);
    }
    return { p, u, a };
  }

  private initGL(): void {
    const gl = this.gl!;
    this.dotProg = this.program(DOT_VS, DOT_FS);
    this.lineProg = this.program(LINE_VS, LINE_FS);
    this.headProg = this.program(HEAD_VS, HEAD_FS);

    this.dotBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.dots, gl.STATIC_DRAW);
    this.lineBuf = gl.createBuffer();
    this.headBuf = gl.createBuffer();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.refreshColors();
  }

  /** Reads the colours again from the root's CSS variables (after a theme change). */
  refreshColors(): void {
    const css = getComputedStyle(this.root);
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const read = (name: string, fallback: string): number[] => {
      if (!ctx) return [1, 0.35, 0.12];
      ctx.fillStyle = fallback;
      ctx.fillStyle = css.getPropertyValue(name).trim() || fallback;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) => v / 255);
    };
    this.colors = {
      red: read('--globe-red', '#ec0a2e'),
      orange: read('--globe-orange', '#ff5a1f'),
      amber: read('--globe-amber', '#ff8a2b'),
      line: read('--globe-line', '#ff5533'),
      head: read('--globe-line-head', '#ff8a2b'),
    };
  }

  private resize(): void {
    const size = this.canvas.clientWidth;
    if (!size) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.canvas.height = Math.round(size * this.dpr);
    // the globe's radius, in CSS px
    this.radius = size / this.opt.canvasScale / 2;
    // perspective enlarges the outline a little: made up for, so it fits the root exactly
    this.scale = Math.sqrt(1 - 1 / (CAMERA * CAMERA)) / this.opt.canvasScale;
  }

  // ---- interaction ----
  private bindEvents(): void {
    const { canvas, pointer } = this;
    const signal = this.off.signal;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
    ) => canvas.addEventListener(type, fn, { signal });

    const track = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.tx = (e.clientX - r.left - r.width / 2) / this.radius;
      pointer.ty = -(e.clientY - r.top - r.height / 2) / this.radius;
      pointer.inside = Math.hypot(pointer.tx, pointer.ty) < 1;
    };

    on('pointerdown', (e) => {
      if (e.button !== 0 || this.drag) return;
      track(e);
      canvas.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
      this.vYaw = this.vPitch = 0;
      this.root.classList.add('is-dragging');
    });

    on('pointermove', (e) => {
      track(e);
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      // distance / radius = angle, so the point held stays under the pointer
      const dx = (e.clientX - d.x) / this.radius;
      const dy = (e.clientY - d.y) / this.radius;
      const dt = Math.max((e.timeStamp - d.t) / 1000, 0.004);
      this.yaw += dx;
      this.tilt(dy);
      this.vYaw += (clamp(dx / dt, -9, 9) - this.vYaw) * 0.35;
      this.vPitch += (clamp(dy / dt, -9, 9) - this.vPitch) * 0.35;
      d.x = e.clientX;
      d.y = e.clientY;
      d.t = e.timeStamp;
    });

    const release = (e: PointerEvent) => {
      if (!this.drag || this.drag.id !== e.pointerId) return;
      // held still before letting go: no inertia
      if (e.timeStamp - this.drag.t > 80) this.vYaw = this.vPitch = 0;
      this.drag = null;
      this.root.classList.remove('is-dragging');
      if (e.pointerType !== 'mouse') pointer.inside = false;
    };
    on('pointerup', release);
    on('pointercancel', release);
    on('lostpointercapture', release);
    on('pointerleave', () => {
      pointer.inside = false;
    });

    on('keydown', (e) => {
      const push = (
        {
          ArrowLeft: [-1.4, 0],
          ArrowRight: [1.4, 0],
          ArrowUp: [0, -1.1],
          ArrowDown: [0, 1.1],
        } as Record<string, [number, number]>
      )[e.key];
      if (!push) return;
      e.preventDefault();
      if (push[0]) this.vYaw = push[0];
      if (push[1]) this.vPitch = push[1];
    });

    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.pause();
      },
      { signal },
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.initGL();
        this.play();
      },
      { signal },
    );

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    }
    // no work while the globe is off screen
    if (typeof IntersectionObserver !== 'undefined') {
      this.viewObserver = new IntersectionObserver(([entry]) => {
        this.visible = entry.isIntersecting;
        if (this.visible) this.play();
        else this.pause();
      });
      this.viewObserver.observe(canvas);
    }
  }

  private tilt(delta: number): void {
    const max = this.opt.maxTilt * RAD;
    this.pitch = clamp(this.pitch + delta, -max, max);
  }

  // ---- animation ----
  private play(): void {
    if (this.raf || !this.dotProg || !this.visible) return;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = clamp((now - this.last) / 1000, 0, 0.05);
      this.last = now;
      this.update(dt);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  private pause(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private update(dt: number): void {
    this.time += this.reduced ? 0 : dt;
    this.intro = Math.min(1, this.intro + dt / 1.8);

    if (!this.drag) {
      const k = 1 - Math.exp(-this.opt.friction * dt);
      // the inertia turns smoothly into the spin by itself
      this.vYaw += (this.auto - this.vYaw) * k;
      this.vPitch += -this.vPitch * k;
      this.yaw += this.vYaw * dt;
      this.tilt(this.vPitch * dt);
    }

    // the logo follows the globe's movement, then faces front again
    const e = 1 - Math.exp(-5 * dt);
    this.lean.x += (clamp((this.vYaw - this.auto) * 0.22, -0.7, 0.7) - this.lean.x) * e;
    this.lean.y += (clamp(this.vPitch * 0.2, -0.5, 0.5) - this.lean.y) * e;

    const p = this.pointer;
    const f = 1 - Math.exp(-12 * dt);
    p.x += (p.tx - p.x) * f;
    p.y += (p.ty - p.y) * f;
    p.hover += ((p.inside ? 1 : 0) - p.hover) * (1 - Math.exp(-6 * dt));

    this.routes.forEach((r, i) => {
      r.age += this.reduced ? 0 : dt;
      if (r.age > r.life) this.routes[i] = this.newRoute(-Math.random() * 1.2);
    });
  }

  private draw(): void {
    const gl = this.gl!;
    const colors = this.colors!;
    const { p, u, a } = this.dotProg!;
    if (!this.radius) return;
    const rot = rotation(this.yaw, this.pitch);
    const sway = this.opt.logoSway * RAD;
    const logo = rotation(Math.sin(this.time * 0.7 - 0.6) * sway + this.lean.x, 0.1 + this.lean.y);
    const cube = rotation(Math.PI / 4 + this.time * 0.8, 0.615);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const lines = this.buildLines(rot);
    this.drawLines(lines.back);

    gl.useProgram(p);
    gl.uniformMatrix3fv(u['uRot'], false, rot);
    gl.uniformMatrix3fv(u['uLogoRot'], false, logo);
    gl.uniformMatrix3fv(u['uCubeRot'], false, cube);
    gl.uniform3fv(u['uCubePos'], this.cubePos);
    gl.uniform1f(u['uFade'], this.opt.logo ? 0.3 : 1);
    gl.uniform1f(u['uScale'], this.scale);
    gl.uniform1f(u['uDot'], Math.max(1.3, this.opt.dotSize * (this.radius / 300)) * this.dpr);
    gl.uniform1f(u['uDpr'], this.dpr);
    gl.uniform1f(u['uTime'], this.time);
    gl.uniform1f(u['uIntro'], this.intro);
    gl.uniform1f(u['uHover'], this.pointer.hover);
    gl.uniform2f(u['uPointer'], this.pointer.x, this.pointer.y);
    gl.uniform3fv(u['uRed'], colors.red);
    gl.uniform3fv(u['uOrange'], colors.orange);
    gl.uniform3fv(u['uAmber'], colors.amber);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf);
    this.attribs(a, [
      ['aPos', 3],
      ['aKind', 1],
    ]);
    gl.drawArrays(gl.POINTS, 0, this.dots.length / 4);

    this.drawLines(lines.front);
    this.drawHeads(lines.heads);
  }

  private attribs(a: Record<string, number>, layout: readonly [string, number][]): void {
    const gl = this.gl!;
    const stride = layout.reduce((s, l) => s + l[1], 0) * 4;
    let offset = 0;
    for (const [name, size] of layout) {
      gl.enableVertexAttribArray(a[name]);
      gl.vertexAttribPointer(a[name], size, gl.FLOAT, false, stride, offset);
      offset += size * 4;
    }
  }

  // ---- lines ----
  // Each line becomes a ribbon of triangles, split into the part behind the globe (faded) and
  // the part in front.
  private buildLines(rot: Mat3): Lines {
    const out: Lines = { back: [], front: [], heads: [] };
    const show = smooth(0.55, 1, this.intro);
    const project = (p: Vec3): Point => {
      const q = apply(rot, p);
      const k = (CAMERA / (CAMERA - q[2])) * this.scale;
      return { x: q[0] * k, y: q[1] * k, z: q[2], r: Math.hypot(q[0], q[1]), alpha: 0, mix: 0 };
    };

    for (const o of this.orbits) {
      const head = o.phase + this.time * o.speed;
      const len = o.len * (0.85 + 0.15 * Math.sin(this.time * 0.5 + o.phase)) * show;
      const dir = Math.sign(o.speed);
      const pts: Point[] = [];
      for (let i = 0; i <= 120; i++) {
        const t = i / 120; // 0 = the tail, 1 = the head
        const ang = head - dir * len * (1 - t);
        const c = Math.cos(ang) * o.r;
        const s = Math.sin(ang) * o.r;
        const pt = project([
          o.u[0] * c + o.v[0] * s,
          o.u[1] * c + o.v[1] * s,
          o.u[2] * c + o.v[2] * s,
        ]);
        pt.alpha = smooth(0, 0.35, t) * show;
        pt.mix = smooth(0.75, 1, t);
        pts.push(pt);
      }
      this.ribbon(pts, out);
      this.head(pts[120], 1, out);
    }

    for (const r of this.routes) {
      if (r.age <= 0) continue;
      const grow = smooth(0, 1.3 + r.angle * 0.4, r.age);
      const shrink = smooth(r.life - 1.3, r.life, r.age);
      if (grow - shrink < 0.002) continue;
      const height = 0.06 + r.angle * 0.13;
      const pts: Point[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = shrink + (grow - shrink) * (i / 64);
        const sa = Math.sin((1 - t) * r.angle) / Math.sin(r.angle);
        const sb = Math.sin(t * r.angle) / Math.sin(r.angle);
        const h = 1.004 + height * Math.sin(Math.PI * t);
        const pt = project([
          (r.a[0] * sa + r.b[0] * sb) * h,
          (r.a[1] * sa + r.b[1] * sb) * h,
          (r.a[2] * sa + r.b[2] * sb) * h,
        ]);
        pt.alpha = 0.9 * show;
        pt.mix = i / 64;
        pts.push(pt);
      }
      this.ribbon(pts, out);
      this.head(pts[64], 0.75, out);
    }
    return out;
  }

  /** 1 = seen, 0 = hidden behind the globe. */
  private visibility(pt: Point): number {
    return pt.z >= 0 ? 1 : smooth(0.97, 1.03, pt.r);
  }

  private ribbon(pts: Point[], out: Lines): void {
    const half = (this.lineHalf() * 2) / this.canvas.width;
    const quad: number[][][] = [];
    pts.forEach((pt, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * half;
      const ny = (dx / l) * half;
      const alpha = pt.alpha * (0.1 + 0.9 * this.visibility(pt));
      quad.push([
        [pt.x + nx, pt.y + ny, 1, alpha, pt.mix],
        [pt.x - nx, pt.y - ny, -1, alpha, pt.mix],
      ]);
      if (!i) return;
      const [p0, p1] = quad[i - 1];
      const [q0, q1] = quad[i];
      (pt.z < 0 ? out.back : out.front).push(...p0, ...p1, ...q0, ...q0, ...p1, ...q1);
    });
  }

  private head(pt: Point, size: number, out: Lines): void {
    const alpha = pt.alpha * this.visibility(pt);
    if (alpha < 0.01) return;
    const px = Math.max(15, this.radius * 0.062) * size * this.dpr * (1 + pt.z * 0.18);
    out.heads.push(pt.x, pt.y, px, alpha);
  }

  private lineHalf(): number {
    // plus room for smooth edges
    return (this.opt.lineWidth * this.dpr) / 2 + 0.75;
  }

  private drawLines(data: number[]): void {
    if (!data.length) return;
    const gl = this.gl!;
    const { p, u, a } = this.lineProg!;
    gl.useProgram(p);
    gl.uniform3fv(u['uLine'], this.colors!.line);
    gl.uniform3fv(u['uHead'], this.colors!.head);
    gl.uniform1f(u['uHalf'], this.lineHalf());
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    this.attribs(a, [
      ['aPos', 2],
      ['aData', 3],
    ]);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 5);
  }

  private drawHeads(data: number[]): void {
    if (!data.length) return;
    const gl = this.gl!;
    const { p, u, a } = this.headProg!;
    gl.useProgram(p);
    gl.uniform3fv(u['uHead'], this.colors!.head);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.headBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    this.attribs(a, [
      ['aPos', 2],
      ['aData', 2],
    ]);
    gl.drawArrays(gl.POINTS, 0, data.length / 4);
  }
}
