import { Injectable, computed, inject } from '@angular/core';
import { Args } from '@massalabs/massa-web3';
import { MassaReader, READ_FINAL } from '../massa/massa-reader';
import { FairLaunchContract } from '../network/networks';
import { NetworkStore } from '../network/network-store';
import { contractOf, lastIdOf } from './contracts';
import {
  FairConfig,
  Launch,
  Trade,
  readFairConfig,
  readLaunch,
  readLaunchList,
  readTradeList,
} from './records';

/** Launches one getLaunches call returns at most (the contract's MAX_PAGE). */
export const LAUNCH_PAGE = 50;
/** Trades one getTrades call returns at most (the contract's MAX_TRADES_PAGE). */
export const TRADES_PAGE = 100;

/** The token template a Fair Launch v1.1.0+ deploys (its `tokenTemplate` read). */
export interface MemeTemplate {
  name: string;
  version: number;
  hash: Uint8Array;
}

/**
 * Reads of the Fair Launch contracts on the network selected in the app: the newest takes new
 * launches, the older ones keep trading theirs; a launch is read from the contract holding its id.
 */
@Injectable({ providedIn: 'root' })
export class FairLaunchReader {
  private readonly reader = inject(MassaReader);
  private readonly networks = inject(NetworkStore);

  /** The contracts on the selected network, newest first; empty where none is deployed. */
  readonly contracts = computed(() => this.networks.config().fairLaunches);
  /** The contract new launches go to (the newest); null where none is deployed. */
  readonly current = computed(() => this.contracts()[0] ?? null);
  /** Its address; null where none is deployed. */
  readonly address = computed(() => this.current()?.address ?? null);

  /** The contract holding launch `id`; null when no contract's ids reach that far down. */
  contractOf(id: bigint): FairLaunchContract | null {
    return contractOf(this.contracts(), id);
  }

  async config(address = this.address()): Promise<FairConfig> {
    return readFairConfig(new Args(await this.read(address, 'config')));
  }

  async launch(id: bigint): Promise<Launch> {
    const contract = this.contractOf(id);
    if (!contract) throw new Error('No such launch');
    const bytes = await this.read(contract.address, 'getLaunch', new Args().addU64(id));
    return readLaunch(new Args(bytes));
  }

  /** Every launch of every contract, newest first. */
  async all(): Promise<Launch[]> {
    const lists = await Promise.all(this.contracts().map((c) => this.launchesOf(c)));
    return lists.flat();
  }

  /**
   * A contract's launches, newest first (page by page). Ids from the next contract's first id on
   * belong to that one: an older contract's launches past them are left out.
   */
  async launchesOf(contract: FairLaunchContract): Promise<Launch[]> {
    const last = lastIdOf(this.contracts(), contract);
    const out: Launch[] = [];
    let before = last === null ? 0n : last + 1n;
    for (;;) {
      const page = readLaunchList(
        await this.read(
          contract.address,
          'getLaunches',
          new Args().addU64(before).addU32(BigInt(LAUNCH_PAGE)),
        ),
      ).filter((l) => l.id >= contract.firstId);
      out.push(...page);
      if (page.length < LAUNCH_PAGE) return out;
      before = page[page.length - 1].id;
      if (before <= contract.firstId) return out;
    }
  }

  /** The launch's trades from index `from` (0 = the first) up to `until` (its `trades`). */
  async trades(id: bigint, from: bigint, until: bigint): Promise<Trade[]> {
    const contract = this.contractOf(id);
    if (!contract) throw new Error('No such launch');
    const out: Trade[] = [];
    while (from + BigInt(out.length) < until) {
      const page = readTradeList(
        await this.read(
          contract.address,
          'getTrades',
          new Args()
            .addU64(id)
            .addU64(from + BigInt(out.length))
            .addU32(BigInt(TRADES_PAGE)),
        ),
      );
      out.push(...page);
      if (page.length < TRADES_PAGE) break;
    }
    return out;
  }

  async version(address = this.address()): Promise<string> {
    return new TextDecoder().decode(await this.read(address, 'version'));
  }

  async admin(address = this.address()): Promise<string> {
    return new TextDecoder().decode(await this.read(address, 'admin'));
  }

  /** The address offered the admin role, '' when none. */
  async pendingAdmin(address = this.address()): Promise<string> {
    return new TextDecoder().decode(await this.read(address, 'pendingAdmin'));
  }

  /** Fees collected and not withdrawn, nanoMAS. */
  async fees(address = this.address()): Promise<bigint> {
    return new Args(await this.read(address, 'fees')).nextU64();
  }

  /** The token template a v1.1.0+ contract deploys: name, version and the code's sha256. */
  async tokenTemplate(address = this.address()): Promise<MemeTemplate> {
    const args = new Args(await this.read(address, 'tokenTemplate'));
    return {
      name: args.nextString(),
      version: Number(args.nextU32()),
      hash: args.nextUint8Array(),
    };
  }

  /** The bytecode a v1.1.0+ contract deploys for each launch's token (its `code` entry). */
  async tokenCode(address = this.address()): Promise<Uint8Array> {
    if (!address) throw new Error('Fair Launch is not deployed on this network yet.');
    const [code] = await this.reader
      .provider()
      .readStorage(address, [new TextEncoder().encode('code')], READ_FINAL);
    if (!code?.length) throw new Error("The Fair Launch contract's token code is missing.");
    return code;
  }

  private async read(
    target: string | null,
    func: string,
    parameter = new Args(),
  ): Promise<Uint8Array> {
    if (!target) throw new Error('Fair Launch is not deployed on this network yet.');
    const result = await this.reader.provider().readSC({ target, func, parameter });
    if (result.info.error) throw new Error(result.info.error);
    return result.value;
  }
}
