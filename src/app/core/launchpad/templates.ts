import { KIND_COLLECTION, ProjectKind, hex } from './records';

/**
 * sha256 of every template version this app has the source of (public/templates/<tpl>/v<N>/,
 * rebuilt byte-identical), by source version. A Launchpad numbers its templates in upload order,
 * so its version numbers may differ from these: the hash is what links a template to its source.
 * A new template version = a new snapshot folder + its hash here + setTemplate.
 */
export const KNOWN_TEMPLATES: Record<ProjectKind, Record<number, string>> = {
  0: {
    // v1: took any address, the empty one too, which two allowances could then share (audit of
    // 2026-11-05, #6) — no new launches.
    1: 'c7fdc5f3a86abebc7b9c21baf2d2f7626013b58fb24e15467cfd120b6c726878',
    2: '8ba205be5ded089ac1eb9f33062bb0034b0e3b0e83189c2ef0d15209a6efec34',
  },
  1: {
    // v1: anyone could take NFTs right after their mint (audit of 2026-10-11) — no new launches.
    1: '3b82684ba328e7757d49074c5ead45fab4a50ce7a096496b8ed54e7490128238',
    2: 'cf863abe54010fba9b94f4b9ff01962b026fc5204df7f6f82bb10897cc1d58ee',
  },
};

/**
 * sha256 of every RC-Meme version this app has the source of (public/templates/rc-meme/v<N>/),
 * by source version: the token a Fair Launch v1.1.0+ deploys for each launch. The contract holds
 * its own copy of the code (`tokenTemplate`), so a new version comes with a new Fair Launch.
 */
export const KNOWN_MEME_TEMPLATES: Record<number, string> = {
  1: '55aa64dda89a53f68389b91cad8d33de5c5351cd107b09f5f63988c75b758c9f',
};

/** The RC-Meme source version whose build has this hash; null if none. */
export function memeTemplateSource(hash: Uint8Array | string): number | null {
  const wanted = typeof hash === 'string' ? hash : hex(hash);
  const version = Object.keys(KNOWN_MEME_TEMPLATES).find(
    (v) => KNOWN_MEME_TEMPLATES[Number(v)] === wanted,
  );
  return version === undefined ? null : Number(version);
}

/** The newest RC-Meme the app knows: the only one it launches memecoins with. */
export function newestMemeTemplate(): { version: number; hash: string } {
  const version = Math.max(...Object.keys(KNOWN_MEME_TEMPLATES).map(Number));
  return { version, hash: KNOWN_MEME_TEMPLATES[version] };
}

/** Template versions with a known flaw that puts users at risk, by kind. */
export const FLAWED_TEMPLATES: Record<ProjectKind, number[]> = { 0: [], 1: [1] };

/**
 * May the app offer the public mint of a collection whose current code has this hash? Only
 * when it's a known, sound RustCore template: other code may keep the MAS sent ('unknown'),
 * RC-Collection v1 lets anyone take NFTs right after their mint ('flawed').
 */
export function publicMintSafety(hash: string): 'ok' | 'unknown' | 'flawed' {
  const version = templateSource(KIND_COLLECTION, hash);
  if (version === null) return 'unknown';
  return FLAWED_TEMPLATES[KIND_COLLECTION].includes(version) ? 'flawed' : 'ok';
}

export class UnknownTemplateError extends Error {
  constructor() {
    // Under 140 characters, so toUserMessage shows it as is.
    super('Launches are paused: the Launchpad uses a template this app does not know yet.');
  }
}

/** The newest template of a kind: the only one new launches may use. */
export function newestTemplate(kind: ProjectKind): { version: number; hash: string } {
  const versions = Object.keys(KNOWN_TEMPLATES[kind]).map(Number);
  const version = Math.max(...versions);
  return { version, hash: KNOWN_TEMPLATES[kind][version] };
}

/** The source version (public/templates/<tpl>/v<N>/) whose build has this hash; null if none. */
export function templateSource(kind: ProjectKind, hash: Uint8Array | string): number | null {
  const wanted = typeof hash === 'string' ? hash : hex(hash);
  const known = KNOWN_TEMPLATES[kind];
  const version = Object.keys(known).find((v) => known[Number(v)] === wanted);
  return version === undefined ? null : Number(version);
}

/**
 * Throws unless the Launchpad's current template of this kind is the newest one the app knows:
 * an older one may have a known flaw, an unknown one has no public source.
 */
export function assertKnownTemplate(kind: ProjectKind, hash: Uint8Array): void {
  if (newestTemplate(kind).hash !== hex(hash)) throw new UnknownTemplateError();
}
