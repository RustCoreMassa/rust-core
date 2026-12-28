import { Injectable, inject } from '@angular/core';
import { IndexerApi } from '../indexer/indexer-api';
import { ItemsSource } from './collection-items';
import { LaunchpadReader, PAGE_SIZE } from './launchpad-reader';
import { Project, ProjectKind } from './records';

/** Safety cap for a list read from the chain. */
export const MAX_CHAIN_PROJECTS = 2_000;

/** A list of projects and where it came from. */
export interface ProjectsRead {
  readonly projects: Project[];
  readonly source: ItemsSource;
}

/**
 * The Launchpad's registry, read from the chain first. Only when a chain read fails does it ask
 * the RustCore API (if it's up for this network): a cache of the chain's final state, up to about
 * two minutes behind, that never serves hidden projects. When the API can't answer either, the
 * chain's error is the one thrown.
 */
@Injectable({ providedIn: 'root' })
export class Registry {
  private readonly api = inject(IndexerApi);
  private readonly launchpad = inject(LaunchpadReader);

  /** One project by its contract address; null when it isn't in the registry. */
  async byAddress(address: string): Promise<Project | null> {
    try {
      return await this.launchpad.projectByAddress(address);
    } catch (err) {
      // The API not serving it proves nothing (hidden, or launched a moment ago): keep the error.
      const { value } = await this.api.fallback('project', err, () => this.api.project(address));
      if (value) return value;
      throw err;
    }
  }

  /** One project by its registry id; `address` lets the API find it if the chain can't. */
  async byId(kind: ProjectKind, id: bigint, address: string): Promise<Project> {
    try {
      return await this.launchpad.project(kind, id);
    } catch (err) {
      const { value } = await this.api.fallback('project', err, () => this.api.project(address));
      if (value) return value;
      throw err;
    }
  }

  /** What `creator` launched or imported, newest first. */
  async createdBy(creator: string, kind: ProjectKind): Promise<Project[]> {
    try {
      const ids = await this.launchpad.createdBy(creator, kind);
      const projects: Project[] = [];
      // One at a time: the public RPC rejects bursts.
      for (const id of [...ids].reverse()) projects.push(await this.launchpad.project(kind, id));
      return projects;
    } catch (err) {
      const read = () => this.api.projects(kind, creator);
      return (await this.api.fallback('projects by creator', err, read)).value;
    }
  }

  /**
   * Every project of a kind, newest first, hidden ones included when read from the chain.
   * `onPage` gets the list so far after each page (from the API's first page on, if it takes
   * over). `chainOnly` never asks the API.
   */
  async all(
    kind: ProjectKind,
    onPage?: (projects: readonly Project[]) => void,
    chainOnly = false,
  ): Promise<ProjectsRead> {
    try {
      const projects: Project[] = [];
      let total = Infinity;
      // Pages are counted in ids, not records: ids removed by the admin (v1.2.0+) leave gaps,
      // so a page can hold fewer records than its size. Pages load one at a time: the public
      // RPC rejects bursts.
      for (let offset = 0; offset < Math.min(total, MAX_CHAIN_PROJECTS); offset += PAGE_SIZE) {
        const page = await this.launchpad.projects(kind, offset, PAGE_SIZE);
        total = page.total;
        projects.push(...page.projects);
        onPage?.([...projects]);
      }
      return { projects, source: { kind: 'chain' } };
    } catch (err) {
      if (chainOnly) throw err;
      const read = () => this.api.projects(kind, undefined, onPage);
      const { value, syncedAt } = await this.api.fallback('projects', err, read);
      return { projects: value, source: { kind: 'api', syncedAt } };
    }
  }
}
