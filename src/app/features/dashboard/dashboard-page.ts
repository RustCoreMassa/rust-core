import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Args } from '@massalabs/massa-web3';
import { IndexedListing, IndexerApi } from '../../core/indexer/indexer-api';
import { ItemsSource } from '../../core/launchpad/collection-items';
import { CollectionReader } from '../../core/launchpad/collection-reader';
import { LaunchpadReader } from '../../core/launchpad/launchpad-reader';
import { Registry } from '../../core/launchpad/registry';
import { listingCanRevive } from '../../core/launchpad/listing-state';
import { ProjectStore } from '../../core/launchpad/project-store';
import {
  KIND_COLLECTION,
  KIND_TOKEN,
  Listing,
  Presale,
  Project,
  ProjectKind,
  SOURCE_IMPORTED,
  categoryLabel,
} from '../../core/launchpad/records';
import { PHASE_LABELS, presalePhase } from '../../core/launchpad/presale-state';
import { TokenReader } from '../../core/launchpad/token-reader';
import { Transactions } from '../../core/launchpad/transactions';
import { MasPipe } from '../../shared/pipes/units-pipe';
import { NetworkStore } from '../../core/network/network-store';
import { toUserMessage } from '../../core/utils/user-error';
import { WalletStore } from '../../core/wallet/wallet-store';
import { ConnectWalletDialog } from '../../layout/connect-wallet-dialog/connect-wallet-dialog';
import { ProjectBadges } from '../../shared/ui/project-badges/project-badges';
import { ProjectLogo } from '../../shared/ui/project-logo/project-logo';
import { CollectionCard } from './collection-card';
import { ImportDialog } from './import-dialog';
import { OwnedNftCard } from './owned-nft-card';

type Tab = 'tokens' | 'collections' | 'nfts' | 'listings' | 'presales';

interface MyProject {
  project: Project;
  /** null while the current owner is being read. */
  stillOwner: boolean | null;
}

interface MyPresale {
  presale: Presale;
  token: Project | null;
  /** The wallet's pending contribution, nanoMAS (0 for presales it only created). */
  contribution: bigint;
}

interface MyListing {
  listing: Listing;
  /** null when the collection was removed from the Launchpad. */
  project: Project | null;
  /** Why it can't be bought now (buyProblem); '' = active. */
  problem: string;
}

interface MyNfts {
  project: Project;
  ids: bigint[];
}

/** NFT cards shown at first, and added by each "Show more". */
const NFT_STEP = 24;

/** The connected wallet's launches, imports and NFTs. */
@Component({
  selector: 'app-dashboard-page',
  imports: [
    DatePipe,
    RouterLink,
    ProjectLogo,
    ProjectBadges,
    ImportDialog,
    ConnectWalletDialog,
    OwnedNftCard,
    CollectionCard,
    MasPipe,
  ],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage {
  protected readonly wallet = inject(WalletStore);
  protected readonly launchpad = inject(LaunchpadReader);
  private readonly registry = inject(Registry);
  protected readonly network = inject(NetworkStore);
  private readonly tokens = inject(TokenReader);
  private readonly collections = inject(CollectionReader);
  private readonly api = inject(IndexerApi);
  private readonly store = inject(ProjectStore);
  private readonly transactions = inject(Transactions);

  protected readonly tab = signal<Tab>('tokens');
  /** Per kind; null while loading. */
  protected readonly mine = signal<[MyProject[] | null, MyProject[] | null]>([null, null]);
  /** null while loading. */
  protected readonly nfts = signal<MyNfts[] | null>(null);
  protected readonly nftsScanned = signal(0);
  /** Every NFT held, one card each: collection by collection, lowest id first. */
  protected readonly ownedNfts = computed(() =>
    (this.nfts() ?? []).flatMap(({ project, ids }) => ids.map((id) => ({ project, id }))),
  );
  protected readonly nftsShown = signal(NFT_STEP);
  protected readonly shownNfts = computed(() => this.ownedNfts().slice(0, this.nftsShown()));
  /** Where the NFT list came from; null while loading. */
  protected readonly nftsSource = signal<ItemsSource | null>(null);
  /** null while loading. */
  protected readonly presales = signal<MyPresale[] | null>(null);
  /** null while loading. */
  protected readonly listings = signal<MyListing[] | null>(null);
  /** The listing being cancelled. */
  protected readonly cancelling = signal<bigint | null>(null);
  protected readonly phaseLabels = PHASE_LABELS;
  protected readonly error = signal<string | null>(null);
  protected readonly imported = SOURCE_IMPORTED;

  protected readonly kind = computed<ProjectKind>(() =>
    this.tab() === 'collections' ? KIND_COLLECTION : KIND_TOKEN,
  );
  protected readonly list = computed(() => this.mine()[this.kind()]);
  protected readonly base = computed(() =>
    this.kind() === KIND_TOKEN ? '/tokens' : '/collections',
  );
  protected readonly noun = computed(() => (this.kind() === KIND_TOKEN ? 'token' : 'collection'));
  protected readonly nftCount = computed(() =>
    (this.nfts() ?? []).reduce((sum, entry) => sum + entry.ids.length, 0),
  );

  private readonly importDialog = viewChild.required(ImportDialog);
  private readonly connectDialog = viewChild.required(ConnectWalletDialog);
  private run = 0;

  constructor() {
    effect(() => {
      const address = this.wallet.address();
      this.network.network();
      const deployed = !!this.launchpad.address();
      untracked(() => {
        this.run++;
        this.mine.set([null, null]);
        this.nfts.set(null);
        this.nftsShown.set(NFT_STEP);
        this.presales.set(null);
        this.listings.set(null);
        if (address && deployed) {
          void this.loadMine(address, KIND_TOKEN, this.run);
          void this.loadMine(address, KIND_COLLECTION, this.run);
        }
      });
    });
    effect(() => {
      const tab = this.tab();
      const address = this.wallet.address();
      if (tab === 'nfts' && address && this.launchpad.address())
        untracked(() => this.nfts() === null && void this.loadNfts(address, this.run));
      if (tab === 'listings' && address && this.launchpad.address())
        untracked(() => this.listings() === null && void this.loadListings(address, this.run));
      if (tab === 'presales' && address && this.launchpad.address())
        untracked(() => this.presales() === null && void this.loadPresales(address, this.run));
    });
  }

  protected moreNfts(): void {
    this.nftsShown.update((n) => n + NFT_STEP);
  }

  protected phase(p: Presale): string {
    return this.phaseLabels[presalePhase(p)];
  }

  protected revivable(item: MyListing): boolean {
    return listingCanRevive(item.problem);
  }

  /** Cancels one of the wallet's listings, then re-reads the list. */
  protected async cancel(item: MyListing): Promise<void> {
    const target = this.launchpad.address();
    const address = this.wallet.address();
    if (!target || !address) return;
    this.cancelling.set(item.listing.id);
    this.error.set(null);
    try {
      await this.transactions.send({
        target,
        func: 'cancel',
        args: new Args().addU64(item.listing.id),
        coins: 0n,
      });
      await this.loadListings(address, this.run);
    } catch (err) {
      this.error.set(toUserMessage(err));
    } finally {
      this.cancelling.set(null);
    }
  }

  protected category(project: Project): string {
    return categoryLabel(project.kind, project.category);
  }

  protected connect(): void {
    this.connectDialog().open();
  }

  protected openImport(): void {
    this.importDialog().open(this.kind());
  }

  protected onImported(project: Project): void {
    this.store.upsert(project);
    this.mine.update((lists) => {
      const next: [MyProject[] | null, MyProject[] | null] = [...lists];
      next[project.kind] = [{ project, stillOwner: true }, ...(lists[project.kind] ?? [])];
      return next;
    });
  }

  private async loadMine(address: string, kind: ProjectKind, run: number): Promise<void> {
    try {
      const projects = await this.registry.createdBy(address, kind);
      const list: MyProject[] = projects.map((project) => ({ project, stillOwner: null }));
      if (run !== this.run) return;
      this.setList(kind, list);
      // Who owns each contract now (ownership may have moved on since the launch).
      for (const [i, item] of list.entries()) {
        const owner = await this.ownerOf(item.project).catch(() => '');
        if (run !== this.run) return;
        this.setList(
          kind,
          (this.mine()[kind] ?? []).map((t, j) =>
            j === i ? { ...t, stillOwner: owner === address } : t,
          ),
        );
      }
    } catch (err) {
      if (run === this.run) this.error.set(toUserMessage(err));
    }
  }

  /** Reads the NFTs from the chain instead of the RustCore API (it's up to ~2 minutes behind). */
  protected readNftsFromChain(): void {
    const address = this.wallet.address();
    if (!address) return;
    this.nfts.set(null);
    void this.loadNfts(address, this.run, true);
  }

  /**
   * NFTs the wallet holds in Launchpad collections: one request to the RustCore API when it's
   * up, else from each collection that keeps the Enumerable owner index.
   */
  private async loadNfts(address: string, run: number, chainOnly = false): Promise<void> {
    try {
      this.nftsSource.set(null);
      await this.store.load(KIND_COLLECTION);
      const collections = this.store.list(KIND_COLLECTION)().projects;
      const status = chainOnly ? null : await this.api.ready();
      if (status) {
        try {
          const held = await this.api.ownerNfts(address);
          if (run !== this.run) return;
          const byCollection = new Map<string, bigint[]>();
          for (const nft of held) {
            byCollection.set(nft.collection, [
              ...(byCollection.get(nft.collection) ?? []),
              nft.tokenId,
            ]);
          }
          this.nfts.set(
            collections
              .filter((project) => byCollection.has(project.address))
              .map((project) => ({
                project,
                ids: byCollection
                  .get(project.address)!
                  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
              })),
          );
          this.nftsSource.set({ kind: 'api', syncedAt: status.syncedAt });
          return;
        } catch (err) {
          this.api.forget();
          console.warn('[api] owner NFTs, reading the chain:', err);
        }
      }
      const found: MyNfts[] = [];
      this.nftsScanned.set(0);
      for (const project of collections) {
        const ids = await this.collections.ownedBy(project.address, address).catch(() => []);
        if (run !== this.run) return;
        if (ids.length) found.push({ project, ids });
        this.nftsScanned.update((n) => n + 1);
      }
      this.nfts.set(found);
      this.nftsSource.set({ kind: 'chain' });
    } catch (err) {
      if (run === this.run) this.error.set(toUserMessage(err));
    }
  }

  /**
   * The wallet's listings, newest first, each with what keeps it from being bought now: from the
   * chain, else from the RustCore API (which doesn't know about approvals).
   */
  private async loadListings(address: string, run: number): Promise<void> {
    try {
      let list: MyListing[];
      try {
        list = await this.chainListings(address);
      } catch (err) {
        const read = () => this.api.sellerListings(address);
        list = await this.apiListings((await this.api.fallback('listings', err, read)).value);
      }
      if (run === this.run) this.listings.set(list);
    } catch (err) {
      if (run === this.run) this.error.set(toUserMessage(err));
    }
  }

  private async chainListings(address: string): Promise<MyListing[]> {
    const ids = await this.launchpad.listingsBySeller(address);
    const list: MyListing[] = [];
    for (const id of ids) {
      const listing = await this.launchpad.listing(id);
      const [project, problem] = await Promise.all([
        this.launchpad.project(KIND_COLLECTION, listing.collectionId).catch(() => null),
        this.launchpad.buyProblem(id, ''),
      ]);
      list.push({ listing, project, problem });
    }
    return list;
  }

  /** The API's listings, with the contract's wording for what it knows keeps one from a sale. */
  private async apiListings(indexed: readonly IndexedListing[]): Promise<MyListing[]> {
    const projects = new Map<string, Promise<Project | null>>();
    const list: MyListing[] = [];
    for (const { listing, sellerHolds, expired } of indexed) {
      if (!projects.has(listing.collection))
        projects.set(
          listing.collection,
          this.api.project(listing.collection).catch(() => null),
        );
      const problem = expired
        ? 'This listing has expired'
        : sellerHolds
          ? ''
          : 'The seller no longer owns this NFT';
      list.push({ listing, project: await projects.get(listing.collection)!, problem });
    }
    return list;
  }

  /** Presales the wallet created, and those where it has a contribution to claim or refund. */
  private async loadPresales(address: string, run: number): Promise<void> {
    try {
      const all = await this.launchpad.allPresales();
      const contributed = new Set(await this.launchpad.contributionsOf(address));
      const list: MyPresale[] = [];
      for (const presale of all) {
        if (presale.creator !== address && !contributed.has(presale.id)) continue;
        const contribution = contributed.has(presale.id)
          ? await this.launchpad.contribution(presale.id, address)
          : 0n;
        const token = await this.registry.byAddress(presale.token).catch(() => null);
        list.push({ presale, token, contribution });
      }
      if (run === this.run) this.presales.set(list);
    } catch (err) {
      if (run === this.run) this.error.set(toUserMessage(err));
    }
  }

  private async ownerOf(project: Project): Promise<string> {
    return project.kind === KIND_TOKEN
      ? (await this.tokens.state(project.address)).owner
      : (await this.collections.state(project.address)).owner;
  }

  private setList(kind: ProjectKind, list: MyProject[]): void {
    this.mine.update((lists) => {
      const next: [MyProject[] | null, MyProject[] | null] = [...lists];
      next[kind] = list;
      return next;
    });
  }
}
