import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { IndexerApi } from '../indexer/indexer-api';
import { WalletStore } from '../wallet/wallet-store';
import { LaunchpadReader } from './launchpad-reader';
import { HolderDiscount } from './records';

/**
 * The holder discount (Launchpad v1.4.0): the program (which collection, how much) and what the
 * connected wallet gets now. Reloaded when the account or the network changes; pages showing a
 * fee call `refresh()` right before, since an NFT can change hands at any time.
 */
@Injectable({ providedIn: 'root' })
export class HolderDiscountStore {
  private readonly launchpad = inject(LaunchpadReader);
  private readonly wallet = inject(WalletStore);
  private readonly api = inject(IndexerApi);

  private readonly _program = signal<HolderDiscount | null>(null);
  private readonly _bps = signal(0);
  /** The Launchpad whose program was read last. */
  private readonly readFor = signal<string | null | undefined>(undefined);
  private run = 0;

  /** Null when there is no discount on this network (or it isn't known yet). */
  readonly program = this._program.asReadonly();
  /** The connected wallet's discount on the platform fees, basis points; 0 when none. */
  readonly bps = this._bps.asReadonly();
  /** False until the program of the current Launchpad was read (null `program` is then final). */
  readonly loaded = computed(() => this.readFor() === this.launchpad.address());

  constructor() {
    effect(() => {
      this.wallet.address();
      this.launchpad.address();
      untracked(() => void this.refresh());
    });
  }

  async refresh(): Promise<void> {
    const run = ++this.run;
    const address = this.wallet.address();
    const launchpad = this.launchpad.address();
    let program: HolderDiscount | null = null;
    let bps = 0;
    try {
      if (this.launchpad.address())
        program = await this.api.or(
          'holder discount',
          () => this.launchpad.holderDiscount(),
          async () => (await this.api.launchpadSettings()).holderDiscount,
        );
      const p = program;
      if (p && address)
        bps = await this.api.or(
          'discount',
          () => this.launchpad.discountFor(address),
          // The contract's rule: one NFT of the program's collection is enough.
          async () =>
            (await this.api.ownerNfts(address)).some((n) => n.collection === p.collection)
              ? p.bps
              : 0,
        );
    } catch {
      // Unknown means no discount shown; the contract decides the real fee anyway.
    }
    if (run !== this.run) return;
    this._program.set(program);
    this._bps.set(bps);
    this.readFor.set(launchpad);
  }
}
