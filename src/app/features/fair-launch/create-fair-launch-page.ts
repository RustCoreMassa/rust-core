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
import { Router, RouterLink } from '@angular/router';
import { Args, StorageCost } from '@massalabs/massa-web3';
import {
  CREATE_MARGIN,
  CURVE_TOKENS,
  DEFAULT_SLIPPAGE_BPS,
  TOKEN_DECIMALS,
  durationText,
  feeOf,
  quoteBuy,
  withSlippage,
} from '../../core/fairlaunch/curve';
import { poolAtLaunch } from '../../core/fairlaunch/contracts';
import { FairLaunchReader } from '../../core/fairlaunch/fair-launch-reader';
import { FairConfig } from '../../core/fairlaunch/records';
import { CREATE_PAIR_COINS, PAIR_COST } from '../../core/dusa/dusa';
import {
  descriptionError,
  nameError,
  parseSupply,
  symbolError,
  urlError,
} from '../../core/launchpad/launch-rules';
import { EMPTY_INFO, ProjectInfo, hex, writeInfo } from '../../core/launchpad/records';
import { newestMemeTemplate } from '../../core/launchpad/templates';
import { Transactions, eventFields } from '../../core/launchpad/transactions';
import { NetworkStore } from '../../core/network/network-store';
import { sha256 } from '../../core/utils/sha256';
import { formatUnits } from '../../core/utils/token-amount';
import { toUserMessage } from '../../core/utils/user-error';
import { WalletStore } from '../../core/wallet/wallet-store';
import { ConnectWalletDialog } from '../../layout/connect-wallet-dialog/connect-wallet-dialog';
import { MasPipe } from '../../shared/pipes/units-pipe';
import { HolderDiscountNote } from '../../shared/ui/holder-discount-note/holder-discount-note';
import { HolderDiscountStore } from '../../core/launchpad/holder-discount';

type Field = 'name' | 'symbol' | 'description' | 'logoUrl' | 'website' | 'twitter' | 'telegram';

/** Launches a token on the Fair Launch curve in one transaction. */
@Component({
  selector: 'app-create-fair-launch-page',
  imports: [RouterLink, MasPipe, ConnectWalletDialog, HolderDiscountNote],
  templateUrl: './create-fair-launch-page.html',
  styleUrl: './create-fair-launch-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateFairLaunchPage {
  protected readonly fair = inject(FairLaunchReader);
  protected readonly network = inject(NetworkStore);
  protected readonly wallet = inject(WalletStore);
  private readonly transactions = inject(Transactions);
  private readonly router = inject(Router);
  private readonly connectDialog = viewChild.required(ConnectWalletDialog);
  private readonly discount = inject(HolderDiscountStore);

  protected readonly config = signal<FairConfig | null>(null);
  /** What creating the launch's Dusa pool costs, about (the Factory refunds what it doesn't use). */
  protected readonly poolCost = PAIR_COST;
  /** Storage of the new token contract (RC-Meme, the code the Fair Launch holds), nanoMAS. */
  protected readonly contractStorage = signal<bigint | null>(null);
  protected readonly contractCost = computed(() => {
    const storage = this.contractStorage();
    const c = this.config();
    return storage === null || !c ? null : storage + c.deployDeposit;
  });
  protected readonly form = signal<Record<Field, string>>({
    name: '',
    symbol: '',
    description: '',
    logoUrl: '',
    website: '',
    twitter: '',
    telegram: '',
  });
  /** MAS the creator buys at once (optional). */
  protected readonly devBuy = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const f = this.form();
    return {
      name: nameError(f.name),
      symbol: symbolError(f.symbol),
      description: descriptionError(f.description),
      logoUrl: urlError(f.logoUrl),
      website: urlError(f.website),
      twitter: urlError(f.twitter),
      telegram: urlError(f.telegram),
    } as Record<Field, string | null>;
  });
  protected readonly devBuyNano = computed(() =>
    this.devBuy().trim() === '' ? 0n : parseSupply(this.devBuy(), 9),
  );
  protected readonly devBuyError = computed(() =>
    this.devBuyNano() === null ? 'Enter an amount of MAS, like 25.' : null,
  );
  protected readonly invalid = computed(
    () => Object.values(this.errors()).some((e) => e !== null) || !!this.devBuyError(),
  );

  /** The least time the curve trades before it may move to Dusa; null when there is none. */
  protected readonly minCurveText = computed(() => {
    const c = this.config();
    return c?.minCurveMs ? durationText(Number(c.minCurveMs)) : null;
  });

  /** What the dev buy gets on a fresh curve. */
  protected readonly devTokens = computed(() => {
    const c = this.config();
    const mas = this.devBuyNano();
    if (!c || !mas) return 0n;
    // Before its minimum time a curve keeps its last unit, a dev buy included.
    const limit = c.minCurveMs > 0n ? CURVE_TOKENS - 1n : CURVE_TOKENS;
    return quoteBuy({ virtualMas: c.targetMas / 3n, masIn: 0n, sold: 0n }, mas, limit).tokens;
  });
  protected readonly devTokensText = computed(() =>
    formatUnits(this.devTokens(), TOKEN_DECIMALS).replace(/\.\d+$/, ''),
  );

  /** The launch fee, less the Launchpad's holder discount (the contract asks it the same). */
  protected readonly launchFee = computed(() => {
    const c = this.config();
    return c ? c.creationFee - feeOf(c.creationFee, this.discount.bps()) : null;
  });

  /**
   * Fee + the token contract's storage and deposit + the Dusa pool + dev buy and its fee, before
   * the record: about what the launch costs.
   */
  protected readonly cost = computed(() => {
    const c = this.config();
    const fee = this.launchFee();
    const storage = this.contractStorage();
    if (!c || fee === null || storage === null) return null;
    const dev = this.devBuyNano() ?? 0n;
    return fee + c.deployDeposit + storage + PAIR_COST + dev + feeOf(dev, c.tradeFeeBps);
  });

  constructor() {
    effect(() => {
      this.network.network();
      const current = this.fair.current();
      untracked(() => {
        this.config.set(null);
        this.contractStorage.set(null);
        this.error.set(null);
        if (!current) return;
        // Older contracts make the Dusa pool only at the move to Dusa, which a pool created
        // before then can block for good (audit 2026-12-12, FL-1): no new launches there.
        if (!poolAtLaunch(current))
          this.error.set('New launches are paused until the new Fair Launch contract is live.');
        else void this.loadCosts();
      });
    });
  }

  private async loadCosts(): Promise<void> {
    try {
      const [config, code] = await Promise.all([this.fair.config(), this.fair.tokenCode()]);
      // Every launch deploys the token code the contract holds: the newest RC-Meme the app has
      // the source of, or nothing.
      if (hex(await sha256(code)) !== newestMemeTemplate().hash)
        throw new Error(
          'Launches are paused: this Fair Launch deploys a token the app does not know.',
        );
      this.config.set(config);
      this.contractStorage.set(StorageCost.smartContractDeploy(code.length));
    } catch (err) {
      this.error.set(toUserMessage(err));
    }
  }

  protected set(field: Field, event: Event): void {
    let value = (event.target as HTMLInputElement).value;
    if (field === 'symbol') value = value.toUpperCase();
    else if (field === 'name') value = value.replace(/^\s+/, '');
    this.form.update((f) => ({ ...f, [field]: value }));
  }

  protected setDevBuy(event: Event): void {
    this.devBuy.set((event.target as HTMLInputElement).value);
  }

  protected connect(): void {
    this.connectDialog().open();
  }

  protected async launch(): Promise<void> {
    const target = this.fair.address();
    const cost = this.cost();
    const dev = this.devBuyNano();
    if (!target || cost === null || dev === null || this.invalid()) return;
    const f = this.form();
    const info: ProjectInfo = {
      ...EMPTY_INFO,
      description: f.description,
      logoUrl: f.logoUrl,
      website: f.website,
      twitter: f.twitter,
      telegram: f.telegram,
    };
    const args = writeInfo(new Args().addString(f.name.trim()).addString(f.symbol), info)
      .addU64(dev)
      .addU64(withSlippage(this.devTokens(), DEFAULT_SLIPPAGE_BPS));
    this.busy.set(true);
    this.error.set(null);
    try {
      // The pool is sent the Factory's full allowance; what it doesn't use comes back.
      const result = await this.transactions.send({
        target,
        func: 'createLaunch',
        args,
        coins: cost - PAIR_COST + CREATE_PAIR_COINS + CREATE_MARGIN,
      });
      const [id] = eventFields(result.events, 'LAUNCH_CREATED') ?? [];
      await this.router.navigate(id ? ['/launch', id] : ['/launch']);
    } catch (err) {
      this.error.set(toUserMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
