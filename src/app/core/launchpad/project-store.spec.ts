import { TestBed } from '@angular/core/testing';
import { ENABLED_NETWORKS, NetworkStore } from '../network/network-store';
import { LOCAL_STORE, memoryStore } from '../platform/storage';
import { ItemsSource } from './collection-items';
import { ProjectStore } from './project-store';
import { KIND_COLLECTION, Project, ProjectKind } from './records';
import { ProjectsRead, Registry } from './registry';

const API: ItemsSource = { kind: 'api', syncedAt: null };
const CHAIN: ItemsSource = { kind: 'chain' };

function project(id: number): Project {
  return { id: BigInt(id), kind: KIND_COLLECTION, address: `AS1p${id}` } as Project;
}

/** Each `all` call waits until the test settles it. */
function setup() {
  const calls: {
    onPage?: (projects: readonly Project[]) => void;
    resolve: (read: ProjectsRead) => void;
    reject: (err: unknown) => void;
  }[] = [];
  const registry = {
    all: vi.fn(
      (_kind: ProjectKind, onPage?: (projects: readonly Project[]) => void) =>
        new Promise<ProjectsRead>((resolve, reject) => calls.push({ onPage, resolve, reject })),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: Registry, useValue: registry },
      { provide: LOCAL_STORE, useValue: memoryStore() },
      { provide: ENABLED_NETWORKS, useValue: ['mainnet', 'buildnet'] },
    ],
  });
  const store = TestBed.inject(ProjectStore);
  TestBed.tick();
  return { store, registry, calls };
}

const ids = (store: ProjectStore) =>
  store
    .list(KIND_COLLECTION)()
    .projects.map((p) => p.id);

describe('ProjectStore', () => {
  it('loads once, and says where the list came from', async () => {
    const { store, registry, calls } = setup();
    const first = store.load(KIND_COLLECTION);
    calls[0].resolve({ projects: [project(2), project(1)], source: CHAIN });
    await first;
    await store.load(KIND_COLLECTION); // already loaded
    expect(registry.all).toHaveBeenCalledTimes(1);
    expect(ids(store)).toEqual([2n, 1n]);
    expect(store.list(KIND_COLLECTION)()).toMatchObject({
      loaded: true,
      loading: false,
      error: null,
      source: CHAIN,
    });
  });

  it('makes a second caller wait for the whole list, not the pages so far', async () => {
    const { store, registry, calls } = setup();
    void store.load(KIND_COLLECTION);
    calls[0].onPage?.([project(3)]);
    expect(store.list(KIND_COLLECTION)()).toMatchObject({ loaded: true, loading: true });
    let waited = false;
    const second = store.load(KIND_COLLECTION).then(() => (waited = true));
    await Promise.resolve();
    expect(waited).toBe(false);
    calls[0].resolve({ projects: [project(3), project(2), project(1)], source: CHAIN });
    await second;
    expect(ids(store)).toEqual([3n, 2n, 1n]);
    expect(registry.all).toHaveBeenCalledTimes(1);
  });

  it('keeps a list the API gave, marked as such, until a forced reload', async () => {
    const { store, calls } = setup();
    const fromApi = store.load(KIND_COLLECTION);
    calls[0].resolve({ projects: [project(1)], source: API });
    await fromApi;
    expect(store.list(KIND_COLLECTION)().source).toEqual(API);
    const reload = store.load(KIND_COLLECTION, true);
    expect(store.list(KIND_COLLECTION)().source).toBeNull();
    calls[1].resolve({ projects: [project(2), project(1)], source: CHAIN });
    await reload;
    expect(store.list(KIND_COLLECTION)().source).toEqual(CHAIN);
  });

  it('turns a failure into the list’s error', async () => {
    const { store, calls } = setup();
    const load = store.load(KIND_COLLECTION);
    calls[0].reject(new TypeError('Failed to fetch'));
    await load;
    expect(store.list(KIND_COLLECTION)()).toMatchObject({ loaded: true, loading: false });
    expect(store.list(KIND_COLLECTION)().error).toBeTruthy();
  });

  it('drops a list read for the network the user left', async () => {
    const { store, calls } = setup();
    const load = store.load(KIND_COLLECTION);
    TestBed.inject(NetworkStore).select('buildnet');
    TestBed.tick();
    calls[0].resolve({ projects: [project(1)], source: CHAIN });
    await load;
    expect(store.list(KIND_COLLECTION)()).toMatchObject({ loaded: false, projects: [] });
  });
});
