import { TestBed } from '@angular/core/testing';
import { IndexerApi } from '../indexer/indexer-api';
import { LaunchpadReader, PAGE_SIZE } from './launchpad-reader';
import { KIND_COLLECTION, KIND_TOKEN, Project, ProjectKind } from './records';
import { MAX_CHAIN_PROJECTS, Registry } from './registry';

const SYNCED = new Date('2026-12-11T12:00:00Z');
const CREATOR = 'AU126s93ZxbT4QUJcZYqsAxyMc3wv8nkHJYKYCtgQyEnZ8VGRM99P';
const DOWN = new TypeError('Failed to fetch');

function project(id: number, kind: ProjectKind = KIND_COLLECTION): Project {
  return { id: BigInt(id), kind, address: `AS1p${id}` } as Project;
}

/**
 * `chain`: 'fails' makes every chain read throw; `failAt` makes only the page at that offset
 * throw. `api`: 'down' (not ready) or 'fails' (requests throw); `fromApi` is what /projects/{a}
 * answers.
 */
function setup(
  options: {
    chain?: 'fails';
    failAt?: number;
    api?: 'down' | 'fails';
    fromApi?: Project | null;
    chainTotal?: number;
  } = {},
) {
  const chainFails = options.chain === 'fails';
  const api = {
    ready: vi.fn(async () =>
      options.api === 'down' ? null : { syncedAt: SYNCED, intervalSeconds: 60, version: '1.8.0' },
    ),
    forget: vi.fn(),
    project: vi.fn(async () => {
      if (options.api === 'fails') throw new TypeError('API down');
      return options.fromApi === undefined ? project(7) : options.fromApi;
    }),
    projects: vi.fn(
      async (
        _kind: ProjectKind,
        _creator?: string,
        onPage?: (projects: readonly Project[]) => void,
      ) => {
        if (options.api === 'fails') throw new TypeError('API down');
        const list = [project(30), project(20)];
        onPage?.(list);
        return list;
      },
    ),
    fallback: undefined as unknown,
  };
  // The real fallback logic, over the fake ready / forget.
  api.fallback = IndexerApi.prototype.fallback.bind(api as unknown as IndexerApi);
  const total = options.chainTotal ?? 2;
  const launchpad = {
    projectByAddress: vi.fn(async (address: string) => {
      if (chainFails) throw DOWN;
      return address === 'AS1unknown' ? null : { ...project(9), address };
    }),
    createdBy: vi.fn(async () => {
      if (chainFails) throw DOWN;
      return [1n, 4n];
    }),
    project: vi.fn(async (kind: ProjectKind, id: bigint) => {
      if (chainFails) throw DOWN;
      return project(Number(id), kind);
    }),
    projects: vi.fn(async (_kind: ProjectKind, offset: number, limit: number) => {
      if (chainFails || offset === options.failAt) throw DOWN;
      const ids: number[] = [];
      for (let id = total - offset; id >= 1 && ids.length < limit; id--) ids.push(id);
      return { total, projects: ids.map((id) => project(id)) };
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: IndexerApi, useValue: api },
      { provide: LaunchpadReader, useValue: launchpad },
    ],
  });
  return { registry: TestBed.inject(Registry), api, launchpad };
}

describe('Registry', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));

  describe('byAddress', () => {
    it('reads the chain first, without asking the API', async () => {
      const { registry, api } = setup();
      expect((await registry.byAddress('AS1x'))?.address).toBe('AS1x');
      expect(await registry.byAddress('AS1unknown')).toBeNull();
      expect(api.ready).not.toHaveBeenCalled();
      expect(api.project).not.toHaveBeenCalled();
    });

    it('asks the API when the chain fails', async () => {
      const { registry, api } = setup({ chain: 'fails' });
      expect((await registry.byAddress('AS1p7'))?.id).toBe(7n);
      expect(api.project).toHaveBeenCalledWith('AS1p7');
    });

    it('keeps the chain’s error when the API is down, fails, or doesn’t serve the project', async () => {
      for (const options of [{ api: 'down' }, { api: 'fails' }, { fromApi: null }] as const) {
        const { registry, api } = setup({ chain: 'fails', ...options });
        await expect(registry.byAddress('AS1hidden')).rejects.toBe(DOWN);
        if ('api' in options && options.api === 'fails') expect(api.forget).toHaveBeenCalled();
        if ('api' in options && options.api === 'down') expect(api.project).not.toHaveBeenCalled();
        TestBed.resetTestingModule();
      }
    });
  });

  it('byId: the chain, else the API by the address it was given', async () => {
    expect((await setup().registry.byId(KIND_COLLECTION, 3n, 'AS1p3')).id).toBe(3n);
    TestBed.resetTestingModule();
    const { registry, api } = setup({ chain: 'fails' });
    expect((await registry.byId(KIND_COLLECTION, 7n, 'AS1p7')).id).toBe(7n);
    expect(api.project).toHaveBeenCalledWith('AS1p7');
  });

  describe('createdBy', () => {
    it('reads the creator’s ids and records from the chain, newest first', async () => {
      const { registry, launchpad, api } = setup();
      const projects = await registry.createdBy(CREATOR, KIND_TOKEN);
      expect(projects.map((p) => [p.id, p.kind])).toEqual([
        [4n, KIND_TOKEN],
        [1n, KIND_TOKEN],
      ]);
      expect(launchpad.createdBy).toHaveBeenCalledWith(CREATOR, KIND_TOKEN);
      expect(api.projects).not.toHaveBeenCalled();
    });

    it('asks the API, filtered by creator, when the chain fails', async () => {
      const { registry, api } = setup({ chain: 'fails' });
      expect((await registry.createdBy(CREATOR, KIND_TOKEN)).map((p) => p.id)).toEqual([30n, 20n]);
      expect(api.projects).toHaveBeenCalledWith(KIND_TOKEN, CREATOR);
    });

    it('throws the chain’s error when the API can’t answer either', async () => {
      await expect(
        setup({ chain: 'fails', api: 'down' }).registry.createdBy(CREATOR, KIND_TOKEN),
      ).rejects.toBe(DOWN);
    });
  });

  describe('all', () => {
    it('reads every page of the chain, newest first, and says so', async () => {
      const { registry, api } = setup({ chainTotal: PAGE_SIZE + 3 });
      const pages: number[] = [];
      const read = await registry.all(KIND_COLLECTION, (p) => pages.push(p.length));
      expect(read.source).toEqual({ kind: 'chain' });
      expect(read.projects).toHaveLength(PAGE_SIZE + 3);
      expect(read.projects[0].id).toBe(BigInt(PAGE_SIZE + 3));
      expect(pages).toEqual([PAGE_SIZE, PAGE_SIZE + 3]);
      expect(api.projects).not.toHaveBeenCalled();
    });

    it('stops at the safety cap', async () => {
      const { registry, launchpad } = setup({ chainTotal: MAX_CHAIN_PROJECTS + 500 });
      const read = await registry.all(KIND_COLLECTION);
      expect(read.projects).toHaveLength(MAX_CHAIN_PROJECTS);
      expect(launchpad.projects).toHaveBeenCalledTimes(MAX_CHAIN_PROJECTS / PAGE_SIZE);
    });

    it('takes the whole list from the API when a chain page fails, pages included', async () => {
      const { registry, api } = setup({ chainTotal: PAGE_SIZE + 3, failAt: PAGE_SIZE });
      const pages: bigint[][] = [];
      const read = await registry.all(KIND_COLLECTION, (p) => pages.push(p.map((x) => x.id)));
      expect(read.source).toEqual({ kind: 'api', syncedAt: SYNCED });
      expect(read.projects.map((p) => p.id)).toEqual([30n, 20n]);
      // The chain's first page, then the API's list in its place.
      expect(pages.at(-1)).toEqual([30n, 20n]);
      expect(api.projects).toHaveBeenCalledWith(KIND_COLLECTION, undefined, expect.any(Function));
    });

    it('never asks the API with chainOnly, nor when it’s down', async () => {
      const chainOnly = setup({ chain: 'fails' });
      await expect(chainOnly.registry.all(KIND_COLLECTION, undefined, true)).rejects.toBe(DOWN);
      expect(chainOnly.api.ready).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
      const down = setup({ chain: 'fails', api: 'down' });
      await expect(down.registry.all(KIND_COLLECTION)).rejects.toBe(DOWN);
      expect(down.api.projects).not.toHaveBeenCalled();
    });
  });
});
