import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { NetworkStore } from '../network/network-store';
import { toUserMessage } from '../utils/user-error';
import { ItemsSource } from './collection-items';
import { Project, ProjectKind } from './records';
import { Registry } from './registry';

export interface ProjectList {
  readonly projects: readonly Project[];
  /** False until the first page arrived — show skeletons, never an empty "nothing here". */
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  /**
   * Where the list came from: the chain, or the RustCore API when the chain didn't answer (then
   * hidden projects are missing). null while loading.
   */
  readonly source: ItemsSource | null;
}

const EMPTY: ProjectList = {
  projects: [],
  loaded: false,
  loading: false,
  error: null,
  source: null,
};

/**
 * Every project of a kind on the selected network, read page by page (newest first) and kept
 * in memory; filters and search run in the browser over this list. Read from the chain, or
 * from the RustCore API when the chain fails (Registry.all; never for /admin). Changing network
 * starts over.
 */
@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly registry = inject(Registry);
  private readonly networks = inject(NetworkStore);
  private readonly lists = [signal<ProjectList>(EMPTY), signal<ProjectList>(EMPTY)];
  /** The load running for each kind, so a second caller can wait for the same list. */
  private readonly running: (Promise<void> | null)[] = [null, null];
  private generation = 0;

  constructor() {
    effect(() => {
      this.networks.network();
      untracked(() => {
        this.generation++;
        for (const list of this.lists) list.set(EMPTY);
      });
    });
  }

  list(kind: ProjectKind) {
    return this.lists[kind].asReadonly();
  }

  /**
   * Loads the list if it isn't loaded (pass `force` to reload). While a load is running, waits
   * for it instead of starting another, so the list is whole when this returns. `chainOnly`
   * (/admin) wants the chain's list: one that didn't come from the chain is dropped and read
   * again from the chain, never from the RustCore API. Errors end up in the list's `error`,
   * never thrown.
   */
  load(kind: ProjectKind, force = false, chainOnly = false): Promise<void> {
    const list = this.lists[kind];
    if (list().loading) {
      const running = this.running[kind] ?? Promise.resolve();
      return chainOnly ? running.then(() => this.load(kind, false, true)) : running;
    }
    const notFromChain = chainOnly && list().loaded && list().source?.kind !== 'chain';
    if (list().loaded && !force && !notFromChain) return Promise.resolve();
    // The API's records never stay on screen while the chain's are read.
    if (notFromChain) list.set(EMPTY);
    const run = this.fetch(kind, chainOnly).finally(() => {
      if (this.running[kind] === run) this.running[kind] = null;
    });
    this.running[kind] = run;
    return run;
  }

  private async fetch(kind: ProjectKind, chainOnly: boolean): Promise<void> {
    const list = this.lists[kind];
    const generation = this.generation;
    list.update((l) => ({ ...l, loading: true, error: null, source: null }));
    try {
      const { projects, source } = await this.registry.all(
        kind,
        (sofar) => {
          if (generation !== this.generation) return;
          list.set({ projects: sofar, loaded: true, loading: true, error: null, source: null });
        },
        chainOnly,
      );
      if (generation !== this.generation) return;
      list.set({ projects, loaded: true, loading: false, error: null, source });
    } catch (err) {
      if (generation !== this.generation) return;
      list.update((l) => ({ ...l, loaded: true, loading: false, error: toUserMessage(err) }));
    }
  }

  /** Drops a record the admin removed from the Launchpad. */
  remove(kind: ProjectKind, id: bigint): void {
    this.lists[kind].update((list) => ({
      ...list,
      projects: list.projects.filter((p) => p.id !== id),
    }));
  }

  /** Puts a fresh record in the list (after a launch or an edit) without reloading it all. */
  upsert(project: Project): void {
    this.lists[project.kind].update((list) => {
      const others = list.projects.filter((p) => p.id !== project.id);
      const projects = [project, ...others].sort((a, b) => (a.id > b.id ? -1 : 1));
      return { ...list, projects };
    });
  }
}
