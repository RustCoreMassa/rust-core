import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IndexerApi } from '../../core/indexer/indexer-api';
import {
  LaunchpadReader,
  TOKENOMICS_VERSION,
  atLeast,
} from '../../core/launchpad/launchpad-reader';
import { Registry } from '../../core/launchpad/registry';
import { KEEP_ONLY_ORIGINAL, OriginalCode } from '../../core/launchpad/original-code';
import { ProjectStore } from '../../core/launchpad/project-store';
import {
  KIND_TOKEN,
  PRESALE_OPEN,
  Presale,
  Project,
  SOURCE_IMPORTED,
  SOURCE_LAUNCHED,
  Tokenomics,
  categoryLabel,
  hex,
} from '../../core/launchpad/records';
import { TokenReader, TokenState } from '../../core/launchpad/token-reader';
import { baseSupply } from '../../core/launchpad/tokenomics';
import { NetworkStore } from '../../core/network/network-store';
import { httpUrl } from '../../core/utils/ipfs';
import { toUserMessage } from '../../core/utils/user-error';
import { WalletStore } from '../../core/wallet/wallet-store';
import { UnitsPipe } from '../../shared/pipes/units-pipe';
import { ProjectBadges } from '../../shared/ui/project-badges/project-badges';
import { ProjectLogo } from '../../shared/ui/project-logo/project-logo';
import { EditInfoDialog } from '../../shared/ui/edit-info-dialog/edit-info-dialog';
import { DusaCard } from './dusa-card';
import { MintDialog } from './mint-dialog';
import { TokenomicsCard } from './tokenomics-card';
import { TokenomicsDialog } from './tokenomics-dialog';
import { ExplorerLink } from '../../shared/ui/explorer-link/explorer-link';
import { explorerAddressUrl } from '../../core/network/explorer';
import { ApiNote } from '../../shared/ui/api-note/api-note';

/** One token: the registry record plus live reads from its contract. */
@Component({
  selector: 'app-token-page',
  imports: [
    ApiNote,
    ExplorerLink,
    DusaCard,
    DatePipe,
    RouterLink,
    UnitsPipe,
    ProjectBadges,
    ProjectLogo,
    EditInfoDialog,
    MintDialog,
    TokenomicsCard,
    TokenomicsDialog,
  ],
  templateUrl: './token-page.html',
  styleUrl: './token-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TokenPage {
  private readonly launchpad = inject(LaunchpadReader);
  private readonly api = inject(IndexerApi);
  private readonly registry = inject(Registry);
  private readonly tokens = inject(TokenReader);
  private readonly store = inject(ProjectStore);
  private readonly originalCode = inject(OriginalCode);
  protected readonly networks = inject(NetworkStore);
  protected readonly wallet = inject(WalletStore);

  /** Route parameter. */
  readonly address = input.required<string>();

  /** undefined = loading, null = not in the Launchpad. */
  protected readonly project = signal<Project | null | undefined>(undefined);
  /** The admin removed this contract from the registry (v1.2.0+). */
  protected readonly removed = signal(false);
  protected readonly state = signal<TokenState | null>(null);
  /** When the contract's data is the RustCore API's copy (the chain didn't answer). */
  protected readonly fromApi = signal<{ syncedAt: Date | null } | null>(null);
  /** The token's open presale; undefined while loading. */
  protected readonly presale = signal<Presale | null | undefined>(undefined);
  /** Declared tokenomics; null when none, undefined while loading (or before Launchpad v1.1.0). */
  protected readonly tokenomics = signal<Tokenomics | null | undefined>(undefined);
  protected readonly codeModified = signal<boolean | null>(null);
  /** An imported token whose symbol the Launchpad keeps for another token, or reserved. */
  protected readonly symbolClash = signal<'reserved' | 'taken' | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly downloading = signal(false);
  protected readonly downloadError = signal<string | null>(null);

  protected readonly keepOnlyOriginal = KEEP_ONLY_ORIGINAL;
  protected readonly launched = SOURCE_LAUNCHED;
  protected readonly isOwner = computed(() => {
    const owner = this.state()?.owner;
    return !!owner && owner === this.wallet.address();
  });
  /** Tokens that can still be minted, in smallest units; null when not mintable. */
  protected readonly mintRoom = computed(() => {
    const state = this.state();
    if (!state?.template?.mintable) return null;
    return state.template.maxSupply - state.totalSupply;
  });
  protected readonly banner = computed(() => httpUrl(this.project()?.info.bannerUrl ?? ''));
  protected readonly links = computed(() => {
    const info = this.project()?.info;
    if (!info) return [];
    return [
      { label: 'Website', url: httpUrl(info.website) },
      { label: 'X / Twitter', url: httpUrl(info.twitter) },
      { label: 'Telegram', url: httpUrl(info.telegram) },
      { label: 'Discord', url: httpUrl(info.discord) },
    ].filter((link) => link.url !== '');
  });

  private readonly editDialog = viewChild.required(EditInfoDialog);
  private readonly mintDialog = viewChild.required(MintDialog);
  private readonly tokenomicsDialog = viewChild.required(TokenomicsDialog);
  private loadRun = 0;

  constructor() {
    effect(() => {
      const address = this.address();
      this.networks.network();
      if (this.launchpad.address()) untracked(() => void this.load(address));
      else this.project.set(null);
    });
  }

  protected category(project: Project): string {
    return categoryLabel(KIND_TOKEN, project.category);
  }

  protected explorerUrl(address: string): string | null {
    return explorerAddressUrl(this.networks.config().explorerUrl, address);
  }

  protected edit(): void {
    const project = this.project();
    if (project) this.editDialog().open(project);
  }

  protected mint(): void {
    const project = this.project();
    const room = this.mintRoom();
    if (project && room !== null) this.mintDialog().open(project, room);
  }

  protected editTokenomics(): void {
    const project = this.project();
    const state = this.state();
    if (!project || !state) return;
    const mintable = project.source === SOURCE_LAUNCHED && !!state.template?.mintable;
    this.tokenomicsDialog().open(
      project,
      this.tokenomics() ?? null,
      baseSupply(project, state),
      mintable,
    );
  }

  protected onTokenomicsSaved(tokenomics: Tokenomics | null): void {
    this.tokenomics.set(tokenomics);
  }

  protected onSaved(project: Project): void {
    this.project.set(project);
    this.store.upsert(project);
  }

  protected async onMinted(): Promise<void> {
    this.state.set(await this.tokens.state(this.address()));
  }

  protected async download(): Promise<void> {
    const project = this.project();
    if (!project) return;
    this.downloading.set(true);
    this.downloadError.set(null);
    try {
      const blob = await this.originalCode.zip(project);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${project.symbol.toLowerCase()}-original-code.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      this.downloadError.set(toUserMessage(err));
    } finally {
      this.downloading.set(false);
    }
  }

  /** Is an imported token's symbol the one of a token launched here, or a reserved one? */
  private async loadSymbolClash(project: Project, run: number): Promise<void> {
    const status = await this.launchpad
      .symbolStatus(project.symbol.toUpperCase())
      .catch(() => 'free' as const);
    if (run === this.loadRun) this.symbolClash.set(status === 'free' ? null : status);
  }

  protected retry(): void {
    void this.load(this.address());
  }

  private async load(address: string): Promise<void> {
    const run = ++this.loadRun;
    this.project.set(undefined);
    this.removed.set(false);
    this.state.set(null);
    this.presale.set(undefined);
    this.tokenomics.set(undefined);
    this.codeModified.set(null);
    this.fromApi.set(null);
    this.symbolClash.set(null);
    this.error.set(null);
    try {
      const project = await this.registry.byAddress(address);
      if (run !== this.loadRun) return;
      this.project.set(project && project.kind === KIND_TOKEN ? project : null);
      if (!project || project.kind !== KIND_TOKEN) {
        const removed = !project && (await this.launchpad.isRemoved(address).catch(() => false));
        if (run === this.loadRun) this.removed.set(removed);
        return;
      }
      if (project.source === SOURCE_IMPORTED) void this.loadSymbolClash(project, run);
      const read = await this.api.orWithSource(
        'token',
        async () => ({
          ...(await this.tokens.state(address)),
          codeHash: await this.tokens.codeHash(address),
        }),
        () => this.api.token(address),
      );
      if (run !== this.loadRun) return;
      const { codeHash, ...state } = read.value;
      this.state.set(state);
      this.fromApi.set(read.fromApi ? { syncedAt: read.syncedAt } : null);
      this.codeModified.set(codeHash !== hex(project.codeHash));
      const tokenomics = await this.api
        .or<Tokenomics | null | undefined>(
          'tokenomics',
          async () =>
            (await this.launchpad.supportsTokenomics())
              ? await this.launchpad.tokenomics(project.id)
              : undefined,
          async () =>
            atLeast((await this.api.ready())?.version ?? '', TOKENOMICS_VERSION)
              ? await this.api.tokenomics(address)
              : undefined,
        )
        .catch(() => undefined);
      if (run !== this.loadRun) return;
      this.tokenomics.set(tokenomics);
      const presale = await this.api
        .or(
          'presale',
          () => this.launchpad.presaleOf(address),
          async () =>
            (await this.api.presales()).find(
              (p) => p.token === address && p.status === PRESALE_OPEN,
            ) ?? null,
        )
        .catch(() => null);
      if (run === this.loadRun) this.presale.set(presale);
    } catch (err) {
      if (run === this.loadRun) this.error.set(toUserMessage(err));
    }
  }
}
