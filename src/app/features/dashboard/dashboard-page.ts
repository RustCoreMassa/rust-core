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
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Args } from '@massalabs/massa-web3';
import { environment } from '../../../environments/environment';
import { DusaPrices } from '../../core/dusa/dusa-prices';
import { FairLaunchReader } from '../../core/fairlaunch/fair-launch-reader';
import { IndexedListing, IndexerApi } from '../../core/indexer/indexer-api';
import { ItemsSource } from '../../core/launchpad/collection-items';
import { CollectionReader } from '../../core/launchpad/collection-reader';
import { demoHoldings } from '../../core/launchpad/demo-balance';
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
import { formatShare, holdingKey, portfolio } from '../../core/launchpad/portfolio';
import { PHASE_LABELS, presalePhase, walletPresales } from '../../core/launchpad/presale-state';
import {
  HeldToken,
  TokenBalances,
  TokenPrice,
  balanceCandidates,
  heldTokens,
  masHolding,
  poolTokenPrice,
  ValuedToken,
  valueTokens,
} from '../../core/launchpad/token-balances';
import { TokenReader } from '../../core/launchpad/token-reader';
import { Transactions } from '../../core/launchpad/transactions';
import { MasPipe } from '../../shared/pipes/units-pipe';
import { formatBalance, formatUsd } from '../../core/utils/display-amount';
import { NetworkStore } from '../../core/network/network-store';
import { toUserMessage } from '../../core/utils/user-error';
import { WalletStore } from '../../core/wallet/wallet-store';
import { ConnectWalletDialog } from '../../layout/connect-wallet-dialog/connect-wallet-dialog';
import { ProjectBadges } from '../../shared/ui/project-badges/project-badges';
import { ProjectLogo } from '../../shared/ui/project-logo/project-logo';
import { BalanceRing } from './balance-ring';
import { CollectionCard } from './collection-card';
import { ImportDialog } from './import-dialog';
import { OwnedNftCard } from './owned-nft-card';

type Tab = 'balance' | 'nfts' | 'tokens' | 'collections' | 'listings' | 'presales';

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

/** The connected wallet's token balances, NFTs, launches, imports, listings and presales. */
/** A presale with what the wallet still has in it. */
interface PresaleShare {
  presale: Presale;
  contribution: bigint;
}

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
    NgTemplateOutlet,
    BalanceRing,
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
  private readonly tokenBalances = inject(TokenBalances);
  private readonly fairLaunch = inject(FairLaunchReader);
  private readonly prices = inject(DusaPrices);
  private readonly collections = inject(CollectionReader);
  private readonly api = inject(IndexerApi);
  private readonly store = inject(ProjectStore);
  private readonly transactions = inject(Transactions);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);

  protected readonly tab = signal<Tab>('balance');
  /** Development builds: /me?demo fills My Balance with made-up holdings (environment.demoBalance). */
  protected readonly demoAvailable = environment.demoBalance !== null;
  protected readonly demo = computed(() => this.demoAvailable && !!this.query()?.has('demo'));
  /** MAS, then the tokens launched on RustCore that the wallet holds; null while loading. */
  protected readonly held = signal<HeldToken[] | null>(null);
  /** What My Balance couldn't read (shown on that tab only). */
  protected readonly balanceNotice = signal<string | null>(null);
  /** Each token's price and the MAS behind it, by token address, for the tokens priced so far. */
  private readonly tokenPrices = signal<ReadonlyMap<string, TokenPrice>>(new Map());
  /** USD per MAS; null until read, or where Dusa has no dollar pool. */
  private readonly masUsd = signal<number | null>(null);
  /** True while prices are being read. */
  protected readonly pricing = signal(false);
  /** The holdings with their value in USD, in the list's order. */
  protected readonly holdings = computed(() => {
    const held = this.held();
    return held ? valueTokens(held, this.tokenPrices(), this.masUsd()) : null;
  });
  /** The ring: each valued row's share and colour, the total. */
  protected readonly portfolio = computed(() => portfolio(this.holdings() ?? []));
  /** The ring segment highlighted from the ring or the list (a row key, or 'other'). */
  protected readonly active = signal<string | null>(null);
  protected readonly formatBalance = formatBalance;
  protected readonly formatUsd = formatUsd;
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
      const demo = this.demo();
      untracked(() => {
        this.run++;
        this.mine.set([null, null]);
        this.held.set(null);
        this.balanceNotice.set(null);
        this.tokenPrices.set(new Map());
        this.masUsd.set(null);
        this.pricing.set(false);
        this.active.set(null);
        if (demo && environment.demoBalance) {
          const { held, prices } = demoHoldings(environment.demoBalance);
          this.held.set(held);
          this.tokenPrices.set(prices);
          this.masUsd.set(environment.demoBalance.masUsd);
        }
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
      if (tab === 'balance' && address && this.launchpad.address() && !this.demo())
        untracked(() => this.held() === null && void this.loadBalances(address, this.run));
      if (tab === 'nfts' && address && this.launchpad.address())
        untracked(() => this.nfts() === null && void this.loadNfts(address, this.run));
      if (tab === 'listings' && address && this.launchpad.address())
        untracked(() => this.listings() === null && void this.loadListings(address, this.run));
      if (tab === 'presales' && address && this.launchpad.address())
        untracked(() => this.presales() === null && void this.loadPresales(address, this.run));
    });
  }

  /** The colour of a row's value: its ring segment's. */
  /** Why a value shows as "≤": its price comes from too little MAS to pay that much. */
  protected cappedTitle(row: ValuedToken): string {
    return row.cappedBy === 'curve'
      ? 'Its bonding curve holds only this much MAS: selling all of it would bring no more.'
      : 'Its Dusa pool holds only this much MAS: selling all of it would bring no more. Anyone can make a small pool at any price.';
  }

  protected rowColor(row: ValuedToken): string | null {
    return this.portfolio().rows.get(holdingKey(row))?.color ?? null;
  }

  /** A row's share of the total, as text; null without a value. */
  protected rowShare(row: ValuedToken): string | null {
    const share = this.portfolio().rows.get(holdingKey(row));
    return share ? formatShare(share.tenths) : null;
  }

  /** Highlights a row's segment in the ring (a row folded into "Other" highlights that one). */
  protected highlight(row: ValuedToken | null): void {
    this.active.set(row ? (this.portfolio().rows.get(holdingKey(row))?.slice ?? null) : null);
  }

  /** Whether a row is drawn in the highlighted segment. */
  protected lit(row: ValuedToken): boolean {
    const active = this.active();
    return active !== null && this.portfolio().rows.get(holdingKey(row))?.slice === active;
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

  /**
   * The wallet's MAS and its balance in every token launched on RustCore (Launchpad launches and
   * Fair launch memecoins), from the chain; then their prices. If the memecoins can't be read,
   * the rest still shows.
   */
  private async loadBalances(address: string, run: number): Promise<void> {
    try {
      const [launches] = await Promise.all([
        this.fairLaunch.contracts().length
          ? this.api
              .or(
                'fair launches',
                () => this.fairLaunch.all(),
                () => this.api.fairLaunches(),
              )
              .catch((err) => {
                console.warn('[fair launch] launches unread, balances without memecoins:', err);
                if (run === this.run)
                  this.balanceNotice.set("Memecoins couldn't be read: they're missing below.");
                return [];
              })
          : [],
        this.store.load(KIND_TOKEN),
      ]);
      const tokens = this.store.list(KIND_TOKEN)();
      if (tokens.error && run === this.run) this.error.set(tokens.error);
      const candidates = balanceCandidates(tokens.projects, launches);
      const [mas, balances] = await Promise.all([
        // The API doesn't serve MAS balances: without the chain, MAS is left out.
        this.tokenBalances.mas(address).catch((err) => {
          console.warn('[balances] MAS unread:', err);
          if (run === this.run)
            this.balanceNotice.set("Your MAS couldn't be read: it's missing below.");
          return null;
        }),
        this.api.or(
          'balances',
          () => this.tokenBalances.of(candidates, address),
          async () => {
            const held = await this.api.ownerTokens(address);
            return candidates.map((c) => held.get(c.address) ?? 0n);
          },
        ),
      ]);
      if (run !== this.run) return;
      const held = [
        ...(mas === null ? [] : [masHolding(mas)]),
        ...heldTokens(candidates, balances),
      ];
      this.held.set(held);
      await this.loadPrices(held, run);
    } catch (err) {
      if (run === this.run) this.error.set(toUserMessage(err));
    }
  }

  /**
   * MAS in USD and each token in MAS: a memecoin on its curve at the curve's price, any other
   * token from its deepest Dusa pool — one token at a time (the public RPC rejects bursts), each
   * with the MAS behind it (valueTokens caps the value there). A price that can't be read is left
   * out: that token shows no value.
   */
  private async loadPrices(held: readonly HeldToken[], run: number): Promise<void> {
    this.pricing.set(true);
    try {
      const masUsd = await this.prices.masUsd().catch((err) => {
        console.warn('[dusa] MAS price unread:', err);
        return null;
      });
      if (run !== this.run) return;
      this.masUsd.set(masUsd);
      for (const token of held) {
        if (token.kind === 'mas') continue;
        const price =
          token.curvePrice ??
          (await this.prices
            .tokenMas(token.address, token.decimals)
            .then((pool) => pool && poolTokenPrice(pool))
            .catch((err) => {
              console.warn(`[dusa] ${token.symbol} price unread:`, err);
              return null;
            }));
        if (run !== this.run) return;
        if (price !== null) this.tokenPrices.update((m) => new Map(m).set(token.address, price));
      }
    } finally {
      if (run === this.run) this.pricing.set(false);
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
    for (const { listing, sellerHolds, approved, expired } of indexed) {
      if (!projects.has(listing.collection))
        projects.set(
          listing.collection,
          this.api.project(listing.collection).catch(() => null),
        );
      const problem = expired
        ? 'This listing has expired'
        : !sellerHolds
          ? 'The seller no longer owns this NFT'
          : !approved
            ? 'The seller withdrew the approval'
            : '';
      list.push({ listing, project: await projects.get(listing.collection)!, problem });
    }
    return list;
  }

  /** Presales the wallet created, and those where it has a contribution to claim or refund. */
  /** Presales `address` created or still has MAS in, with its contribution, from the chain. */
  private async chainPresales(address: string): Promise<PresaleShare[]> {
    const all = await this.launchpad.allPresales();
    const amounts = new Map<bigint, bigint>();
    for (const id of await this.launchpad.contributionsOf(address))
      amounts.set(id, await this.launchpad.contribution(id, address));
    return walletPresales(all, amounts, address);
  }

  /** The same from the RustCore API, in the same order. */
  private async apiPresales(address: string): Promise<PresaleShare[]> {
    const [all, contributed] = await Promise.all([
      this.api.presales(),
      this.api.contributions(address),
    ]);
    const amounts = new Map(contributed.map((c) => [c.presale.id, c.contribution]));
    return walletPresales(all, amounts, address);
  }

  private async loadPresales(address: string, run: number): Promise<void> {
    try {
      const mine = await this.api.or(
        'presales',
        () => this.chainPresales(address),
        () => this.apiPresales(address),
      );
      const list: MyPresale[] = [];
      for (const { presale, contribution } of mine) {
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
