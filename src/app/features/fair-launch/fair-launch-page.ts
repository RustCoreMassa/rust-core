import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Args } from '@massalabs/massa-web3';
import { formatPrice, poolUrl } from '../../core/dusa/dusa';
import {
  DEFAULT_SLIPPAGE_BPS,
  GRADUATE_COINS,
  PHASE_LABELS,
  POOL_TOKENS,
  TOKEN_DECIMALS,
  TOTAL_SUPPLY,
  TRADE_MARGIN,
  buyCoins,
  buyLimit,
  feeOf,
  launchPhase,
  quoteBuy,
  quoteSell,
  spotPrice,
  withSlippage,
} from '../../core/fairlaunch/curve';
import { tradePrice } from '../../core/fairlaunch/chart';
import {
  exitOpensAt,
  poolAtLaunch,
  sellCurve,
  tokenSourceLabel,
} from '../../core/fairlaunch/contracts';
import { FairLaunchReader } from '../../core/fairlaunch/fair-launch-reader';
import { IndexerApi } from '../../core/indexer/indexer-api';
import { Launch, Trade } from '../../core/fairlaunch/records';
import { parseSupply } from '../../core/launchpad/launch-rules';
import { ALLOWANCE_COINS } from '../../core/launchpad/presale-cost';
import { hex } from '../../core/launchpad/records';
import { TokenReader } from '../../core/launchpad/token-reader';
import { Transactions } from '../../core/launchpad/transactions';
import { NetworkStore } from '../../core/network/network-store';
import { formatUnits } from '../../core/utils/token-amount';
import { toUserMessage } from '../../core/utils/user-error';
import { WalletStore } from '../../core/wallet/wallet-store';
import { ConnectWalletDialog } from '../../layout/connect-wallet-dialog/connect-wallet-dialog';
import { MasPipe } from '../../shared/pipes/units-pipe';
import { CurveProgress } from '../../shared/ui/curve-progress/curve-progress';
import { ProjectLogo } from '../../shared/ui/project-logo/project-logo';
import { HolderList } from '../../shared/ui/holder-list/holder-list';
import { Holder } from '../../core/launchpad/holders';
import { PriceChart } from './price-chart';
import { TradeList } from './trade-list';
import { ExplorerLink } from '../../shared/ui/explorer-link/explorer-link';
import { ApiNote } from '../../shared/ui/api-note/api-note';

type Side = 'buy' | 'sell';
type Busy = 'buy' | 'approve' | 'sell' | 'graduate' | null;

/** How often an open launch is read again (curve, new trades), while the tab is visible. */
const POLL_MS = 4_000;
/** The holders are read again with new trades, at most this often. */
const HOLDERS_EVERY_MS = 15_000;

/** One fair launch: its curve, buy and sell, and its move to Dusa. */
@Component({
  selector: 'app-fair-launch-page',
  imports: [
    ApiNote,
    ExplorerLink,
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    MasPipe,
    ProjectLogo,
    CurveProgress,
    ConnectWalletDialog,
    PriceChart,
    TradeList,
    HolderList,
  ],
  templateUrl: './fair-launch-page.html',
  styleUrl: './fair-launch-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FairLaunchPage {
  private readonly fair = inject(FairLaunchReader);
  private readonly api = inject(IndexerApi);
  private readonly tokens = inject(TokenReader);
  private readonly transactions = inject(Transactions);
  protected readonly network = inject(NetworkStore);
  protected readonly wallet = inject(WalletStore);
  private readonly connectDialog = viewChild.required(ConnectWalletDialog);

  /** Route parameter. */
  readonly id = input.required<string>();

  /** The contract holding this launch (ids go on from one contract to the next). */
  protected readonly contract = computed(() => {
    try {
      return this.fair.contractOf(BigInt(this.id()));
    } catch {
      return null;
    }
  });
  /** undefined = loading, null = not found. */
  protected readonly launch = signal<Launch | null | undefined>(undefined);
  /** When the page shows the RustCore API's copy (the chain didn't answer): its sync time. */
  protected readonly fromApi = signal<{ syncedAt: Date | null } | null>(null);
  /** The wallet's balance of the token, smallest units; null when unknown. */
  protected readonly balance = signal<bigint | null>(null);
  /** The launch's trade history, oldest first; grows as new trades come in. */
  protected readonly trades = signal<Trade[]>([]);
  /** Which launch `trades` belongs to (contract + id). */
  private tradesOf = '';
  /** The token's holders, largest first; null while read. */
  protected readonly holders = signal<Holder[] | null>(null);
  /** When the holders were last read, and for which launch. */
  private holdersAt = 0;
  private holdersOf = '';
  protected readonly holderLabels = computed(() => {
    const l = this.launch();
    const fair = this.contract()?.address;
    if (!l || !fair) return {};
    const labels: Record<string, string> = {
      [l.creator]: 'Creator',
      [fair]: this.phase() === 'graduated' ? 'Fair Launch' : 'Bonding curve',
    };
    if (l.pair) labels[l.pair] = 'Dusa pool';
    return labels;
  });
  protected readonly side = signal<Side>('buy');
  protected readonly amount = signal('');
  protected readonly busy = signal<Busy>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly labels = PHASE_LABELS;
  protected readonly decimals = TOKEN_DECIMALS;
  protected readonly totalSupply = TOTAL_SUPPLY;
  protected readonly poolTokens = POOL_TOKENS;

  /** Until when the curve keeps its last unit (minimum time); null once it may sell out. */
  protected readonly waitsUntil = computed(() => {
    const l = this.launch();
    return l && this.phase() === 'trading' && Date.now() < l.sellOutFrom ? l.sellOutFrom : null;
  });
  protected readonly phase = computed(() => {
    const l = this.launch();
    return l ? launchPhase(l) : null;
  });
  /**
   * MAS per token: the curve's now, or once on Dusa (the record's curve is emptied then) the
   * price its last trade left. Null while that trade isn't read yet.
   */
  private readonly priceValue = computed(() => {
    const l = this.launch();
    if (!l) return null;
    if (this.phase() !== 'graduated') return spotPrice(l);
    const last = this.trades().at(-1);
    return last ? tradePrice(l.virtualMas, last) : null;
  });
  protected readonly price = computed(() => {
    const p = this.priceValue();
    return p === null ? '—' : formatPrice(p);
  });
  protected readonly cap = computed(() => {
    const p = this.priceValue();
    return p === null ? '—' : formatPrice(p * Number(TOTAL_SUPPLY / 10n ** 9n));
  });
  protected readonly hash = computed(() => hex(this.launch()?.templateHash ?? new Uint8Array()));
  /** "RC-Meme v1", "RC-Token v2"… by the token's code hash; null for code without a known source. */
  protected readonly tokenSource = computed(() => {
    const l = this.launch();
    return l ? tokenSourceLabel(this.contract(), l) : null;
  });
  /** Until its move to Dusa, a v1.1.0+ launch's token goes to wallets only (RC-Meme). */
  protected readonly locked = computed(
    () => poolAtLaunch(this.contract()) && !!this.phase() && this.phase() !== 'graduated',
  );
  /** When sells reopen on a sold-out curve that hasn't moved to Dusa (v1.1.0+); else null. */
  protected readonly exitAt = computed(() => {
    const l = this.launch();
    return l ? exitOpensAt(this.contract(), l, this.trades()) : null;
  });
  /** Re-checked at each read of the launch (every few seconds while it waits for Dusa). */
  protected readonly exitOpen = computed(() => {
    const at = this.exitAt();
    return at !== null && Date.now() >= at;
  });
  /** The trade the form makes: a sold-out curve with sells reopened takes only sells. */
  protected readonly tradeSide = computed<Side>(() =>
    this.phase() === 'complete' ? 'sell' : this.side(),
  );
  /** Dusa's page of the pool, once the liquidity is in it (v1.1.0+ make it empty at launch). */
  protected readonly poolLink = computed(() => {
    const l = this.launch();
    const dusa = this.network.config().dusa;
    if (!l || !l.pair || this.phase() !== 'graduated' || !dusa?.appUrl) return null;
    return poolUrl(dusa.appUrl, l.token, dusa.wmas, l.binStep);
  });

  /** The typed amount: nanoMAS for a buy, token units for a sell (both 9 decimals). */
  protected readonly amountUnits = computed(() => {
    const text = this.amount().trim();
    return text === '' ? 0n : parseSupply(text, 9);
  });
  protected readonly amountError = computed(() => {
    const units = this.amountUnits();
    if (units === null) return 'Enter a number, like 25.';
    if (this.tradeSide() === 'sell' && units > (this.balance() ?? 0n)) return 'More than you hold.';
    return null;
  });
  /** What the trade gives, before slippage: tokens for a buy, nanoMAS after fee for a sell. */
  protected readonly preview = computed(() => {
    const l = this.launch();
    const units = this.amountUnits();
    if (!l || !units) return null;
    if (this.tradeSide() === 'buy') {
      const q = quoteBuy(l, units, buyLimit(l, Date.now()));
      return { out: q.tokens, spent: q.mas, fee: feeOf(q.mas, l.tradeFeeBps) };
    }
    const gross = quoteSell(sellCurve(l), units);
    const fee = feeOf(gross, l.tradeFeeBps);
    return { out: gross - fee, spent: units, fee };
  });
  protected readonly previewText = computed(() => {
    const p = this.preview();
    if (!p) return null;
    const symbol = this.launch()?.symbol ?? '';
    return this.tradeSide() === 'buy'
      ? `About ${this.whole(p.out)} ${symbol} (fee ${formatUnits(p.fee, 9)} MAS)`
      : `About ${formatUnits(p.out, 9)} MAS after the ${formatUnits(p.fee, 9)} MAS fee`;
  });

  private run = 0;

  constructor() {
    effect(() => {
      const id = this.id();
      this.network.network();
      const deployed = this.fair.contracts().length > 0;
      const holder = this.wallet.address();
      untracked(() => (deployed ? void this.load(id, holder) : this.launch.set(null)));
    });
    // Live: while the curve trades (or waits for its move to Dusa), read it again every few
    // seconds; new trades go onto the chart and the list.
    const timer = setInterval(() => {
      const phase = this.phase();
      if (document.visibilityState !== 'visible' || this.busy()) return;
      if (phase === 'trading' || phase === 'complete')
        void this.load(this.id(), this.wallet.address());
    }, POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected connect(): void {
    this.connectDialog().open();
  }

  protected setSide(side: Side): void {
    this.side.set(side);
    this.amount.set('');
    this.error.set(null);
    this.notice.set(null);
  }

  protected setAmount(event: Event): void {
    this.amount.set((event.target as HTMLInputElement).value);
  }

  protected useAll(): void {
    this.amount.set(formatUnits(this.balance() ?? 0n, 9).replace(/,/g, ''));
  }

  protected whole(units: bigint): string {
    return formatUnits(units, TOKEN_DECIMALS).replace(/\.\d+$/, '');
  }

  protected async trade(): Promise<void> {
    const l = this.launch();
    const target = this.contract()?.address;
    const units = this.amountUnits();
    const preview = this.preview();
    const owner = this.wallet.address();
    if (!l || !target || !units || !preview || this.amountError() || !owner) return;
    this.error.set(null);
    this.notice.set(null);
    try {
      if (this.tradeSide() === 'buy') {
        this.busy.set('buy');
        await this.transactions.send({
          target,
          func: 'buy',
          args: new Args()
            .addU64(l.id)
            .addU64(units)
            .addU64(withSlippage(preview.out, DEFAULT_SLIPPAGE_BPS)),
          coins: buyCoins(units, l.tradeFeeBps),
        });
        this.notice.set('Bought.');
      } else {
        // The curve takes the tokens back with transferFrom: allow it first if needed.
        const allowed = await this.tokens.allowance(l.token, owner, target);
        if (allowed < units) {
          this.busy.set('approve');
          await this.transactions.send({
            target: l.token,
            func: 'increaseAllowance',
            args: new Args().addString(target).addU256(units - allowed),
            coins: ALLOWANCE_COINS,
          });
        }
        this.busy.set('sell');
        await this.transactions.send({
          target,
          func: 'sell',
          args: new Args()
            .addU64(l.id)
            .addU64(units)
            .addU64(withSlippage(preview.out, DEFAULT_SLIPPAGE_BPS)),
          coins: TRADE_MARGIN,
        });
        this.notice.set('Sold.');
      }
      this.amount.set('');
    } catch (err) {
      this.error.set(toUserMessage(err));
    } finally {
      this.busy.set(null);
      await this.load(this.id(), this.wallet.address());
    }
  }

  protected async graduate(): Promise<void> {
    const l = this.launch();
    const target = this.contract()?.address;
    if (!l || !target) return;
    this.busy.set('graduate');
    this.error.set(null);
    try {
      await this.transactions.send({
        target,
        func: 'graduate',
        args: new Args().addU64(l.id),
        coins: GRADUATE_COINS,
      });
    } catch (err) {
      this.error.set(toUserMessage(err));
    } finally {
      this.busy.set(null);
      await this.load(this.id(), this.wallet.address());
    }
  }

  private async loadHolders(token: string, key: string): Promise<void> {
    this.holdersAt = Date.now();
    try {
      const holders = await this.api.or(
        'holders',
        () => this.tokens.holders(token),
        () => this.api.tokenHolders(token),
      );
      if (key === this.holdersOf) this.holders.set(holders);
    } catch {
      // Kept as they were; read again with the next trades.
      this.holdersAt = 0;
    }
  }

  protected retry(): void {
    void this.load(this.id(), this.wallet.address());
  }

  private async load(id: string, holder: string | null): Promise<void> {
    const run = ++this.run;
    let launchId: bigint;
    try {
      launchId = BigInt(id);
    } catch {
      this.launch.set(null);
      return;
    }
    try {
      const key = `${this.fair.contractOf(launchId)?.address ?? ''}:${launchId}`;
      const known = key === this.tradesOf ? this.trades() : [];
      const read = await this.api.orWithSource(
        'fair launch',
        async () => {
          const l = await this.fair.launch(launchId);
          const fresh =
            BigInt(known.length) < l.trades
              ? await this.fair.trades(l.id, BigInt(known.length), l.trades)
              : [];
          const balance = holder ? await this.tokens.balanceOf(l.token, holder) : null;
          return { l, fresh, balance };
        },
        async () => {
          const l = await this.api.fairLaunch(launchId);
          const fresh =
            BigInt(known.length) < l.trades
              ? await this.api.fairTrades(l.id, BigInt(known.length))
              : [];
          const balance = holder ? ((await this.api.ownerTokens(holder)).get(l.token) ?? 0n) : null;
          return { l, fresh, balance };
        },
      );
      if (run !== this.run) return;
      const { l, fresh, balance } = read.value;
      this.fromApi.set(read.fromApi ? { syncedAt: read.syncedAt } : null);
      this.launch.set(l);
      if (key !== this.tradesOf || fresh.length) {
        this.tradesOf = key;
        this.trades.set([...known, ...fresh]);
      }
      this.balance.set(balance);
      // Holders: read with the launch, then again when trades came in (at most every 15 s).
      if (key !== this.holdersOf) {
        this.holdersOf = key;
        this.holders.set(null);
        void this.loadHolders(l.token, key);
      } else if (fresh.length && Date.now() - this.holdersAt > HOLDERS_EVERY_MS) {
        void this.loadHolders(l.token, key);
      }
    } catch (err) {
      if (run !== this.run) return;
      const message = toUserMessage(err);
      if (this.launch() === undefined || /No such launch/.test(String(err))) this.launch.set(null);
      else this.error.set(message);
    }
  }
}
