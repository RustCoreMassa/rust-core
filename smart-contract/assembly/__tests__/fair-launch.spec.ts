import { Args, bytesToU64, stringToBytes, u16ToBytes, u64ToBytes } from '@massalabs/as-types';
import {
  Address,
  Storage,
  balanceOf as masBalanceOf,
  changeCallStack,
  mockAdminContext,
  mockBalance,
  mockOriginOperationId,
  mockScCall,
  mockTimestamp,
  mockTransferredCoins,
  resetStorage,
  setDeployContext,
  sha256,
} from '@massalabs/massa-as-sdk';
import {
  acceptAdmin,
  admin,
  buy,
  config,
  constructor,
  count,
  createLaunch,
  CREATE_PAIR_COINS,
  EXIT_DELAY_MS,
  fees,
  firstId,
  getLaunch,
  getLaunches,
  getLaunchesBy,
  getTrades,
  graduate,
  GRADUATION_RESERVE,
  launchOfToken,
  pendingAdmin,
  previous,
  quoteBuyOf,
  quoteSellOf,
  sell,
  setConfig,
  setHidden,
  TOKEN_TRANSFER_DEPOSIT,
  tokenTemplate,
  transferAdmin,
  withdrawFees,
} from '../contracts/fair-launch';
import { symbolKey } from '../lib/launchpad/keys';
import { ProjectInfo } from '../lib/launchpad/records';
import {
  CURVE_TOKENS,
  POOL_TOKENS,
  binForPrice,
  feeOf,
  quoteBuy,
  quoteSell,
  virtualMasFor,
} from '../lib/fairlaunch/curve';
import {
  FairConfig,
  Launch,
  STATE_COMPLETE,
  STATE_GRADUATED,
  STATE_TRADING,
  Trade,
} from '../lib/fairlaunch/records';

const FAIR = 'AS12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1eT';
const LAUNCHPAD = 'AS12rFvAEoLamej3EM4FugHpXrsEyhDmpMkJPsUyCikH8AeGfPGTg';
const ROUTER = 'AS1xed5qTFcsWR2Ce7VLaAEHde8bJiTrX8JHM35qkHjmnqH1GFU8';
const FACTORY = 'AS12w3vcEYn8VBX1utw1fSmFNbYv9vMvy5n8tqCJjoGz3vaQYEhfp';
const WMAS = 'AS12FW5Rs5YN2zdpEnqwj4iHUUPt9R4Eqjq2qtpJFNKW3mn33RuLU';
const PAIR = 'AS1ExternalExternalExternalExternalExternalExtern1';
const OTHER_PAIR = 'AS127Lxdux4HCUkZL89SrRYR5kq2u8t64Jt3aYj786t6fBF1cZGcu';
const ADMIN = 'AU12UBnqTHDQALpocVBnkPNy7y5CndUJQTLutaVDDFgMJcq5kQiKq';
const ALICE = 'AU12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1e8';
const BOB = 'AUDeadBeefDeadBeefDeadBeefDeadBeefDeadBeefDeadBOObs';
/** The Fair Launch contract before this one (its launches keep their ids and symbols). */
const PREVIOUS = 'AS1PreviousPreviousPreviousPreviousPreviousPrevi1';

const MAS: u64 = 1_000_000_000;
const CREATION_FEE: u64 = 2 * MAS;
const TRADE_FEE_BPS: u16 = 100; // 1 %
const GRADUATION_FEE_BPS: u16 = 200; // 2 %
const TARGET: u64 = 1_000 * MAS;
const DEPOSIT: u64 = MAS / 10;
const AUTO_GAS: u64 = 1_000_000_000;
/** What the vm-mock answers for any deferred call quote. */
const MOCK_QUOTE: u64 = 123_456_789;
const TOKEN_CODE: StaticArray<u8> = [0, 97, 115, 109, 7];

function testConfig(
  paused: bool = false,
  autoGas: u64 = AUTO_GAS,
  steps: u32[] = [20, 50],
  minCurveMs: u64 = 0,
): FairConfig {
  return new FairConfig(
    CREATION_FEE,
    TRADE_FEE_BPS,
    GRADUATION_FEE_BPS,
    TARGET,
    DEPOSIT,
    LAUNCHPAD,
    ROUTER,
    FACTORY,
    WMAS,
    steps,
    autoGas,
    paused,
    minCurveMs,
  );
}

function callAs(user: string): void {
  changeCallStack(user + ' , ' + FAIR);
}

/** `user` calls with `sent` MAS; the contract holds funds of its own (the vm-mock doesn't credit it). */
function pay(user: string, sent: u64): void {
  mockBalance(FAIR, 100_000 * MAS);
  mockBalance(user, 10_000 * MAS);
  callAs(user);
  mockTransferredCoins(sent);
}

function done(): void {
  mockTransferredCoins(0);
}

function deployArgs(
  cfg: FairConfig,
  first: u64 = 1,
  prev: string = '',
  code: StaticArray<u8> = TOKEN_CODE,
): StaticArray<u8> {
  return new Args().add(cfg).add(code).add(first).add(prev).serialize();
}

function deploy(cfg: FairConfig = testConfig(), first: u64 = 1, prev: string = ''): void {
  resetStorage();
  setDeployContext(ADMIN);
  constructor(deployArgs(cfg, first, prev));
  mockAdminContext(false);
}

function info(): ProjectInfo {
  return new ProjectInfo('To the moon, fairly', 'ipfs://bafyLogo', '', '', '', '', '');
}

function launchArgs(symbol: string, devBuy: u64 = 0, minTokens: u64 = 0): StaticArray<u8> {
  return new Args().add('Fair Crab').add(symbol).add(info()).add(devBuy).add(minTokens).serialize();
}

/** The Launchpad's answer to getHolderDiscount: `bps` off the creation fee. */
function discountAnswer(bps: u16 = 0): StaticArray<u8> {
  return u16ToBytes(bps);
}

/** What creating a launch costs in the vm-mock (no storage costs there). */
const LAUNCH_COST: u64 = CREATION_FEE + DEPOSIT + CREATE_PAIR_COINS;

/** The calls a launch makes before its dev buy, as the vm-mock answers them. */
function launchCalls(discountBps: u16 = 0): void {
  mockScCall(discountAnswer(discountBps)); // the Launchpad's getHolderDiscount
  mockScCall([]); // the token's constructor
  mockScCall([]); // Dusa's createLBPair
  mockScCall(pairList([20], [PAIR])); // getAllLBPairs: the new pool
}

/** Alice launches `symbol` (with an optional dev buy); returns the launch. */
function aliceLaunches(symbol: string = 'CRAB', devBuy: u64 = 0, discountBps: u16 = 0): Launch {
  pay(ALICE, LAUNCH_COST + devBuy + devBuy / 50 + MAS);
  launchCalls(discountBps);
  if (devBuy > 0) mockScCall([]); // transfer of the dev buy
  createLaunch(launchArgs(symbol, devBuy));
  done();
  return launch(bytesToU64(count([])));
}

function launch(id: u64): Launch {
  return new Args(getLaunch(new Args().add(id).serialize())).nextSerializable<Launch>().unwrap();
}

function buyAs(user: string, id: u64, mas: u64, minTokens: u64 = 0): void {
  pay(user, mas + mas / 50 + MAS);
  mockScCall([]); // token transfer
  buy(new Args().add(id).add(mas).add(minTokens).serialize());
  done();
}

function sellAs(user: string, id: u64, tokens: u64, minMas: u64 = 0): void {
  pay(user, MAS);
  mockScCall([]); // transferFrom
  sell(new Args().add(id).add(tokens).add(minMas).serialize());
  done();
}

function history(id: u64, from: u64 = 0, limit: u32 = 100): Trade[] {
  return new Args(getTrades(new Args().add(id).add(from).add(limit).serialize()))
    .nextSerializableObjectArray<Trade>()
    .unwrap();
}

function accrued(): u64 {
  return new Args(fees([])).nextU64().unwrap();
}

/** Factory.getAllLBPairs answer: one (binStep, pair) entry per item. */
function pairList(steps: u32[], pairs: string[]): StaticArray<u8> {
  const args = new Args();
  for (let i = 0; i < steps.length; i++) args.add(steps[i]).add(pairs[i]).add(false).add(false);
  return args.serialize();
}

/** Bob buys out the curve of launch `id` (a buy much larger than needed). */
function sellOut(id: u64): void {
  buyAs(BOB, id, 2 * TARGET);
}

/** The bin a launch's pool is created at (TARGET, GRADUATION_FEE_BPS), as the contract plans it. */
function plannedBin(step: u32 = 20): u32 {
  const poolMas = TARGET - feeOf(TARGET, GRADUATION_FEE_BPS) - GRADUATION_RESERVE;
  return binForPrice(poolMas, POOL_TOKENS, step);
}

/** `user` graduates launch `id`; Dusa answers that its pool's active bin is `activeId`. */
function graduateAs(user: string, id: u64 = 1, activeId: u32 = plannedBin()): void {
  pay(user, 0);
  mockScCall(new Args().add(activeId).serialize()); // getPairInformation: activeId first
  mockScCall([]); // openTransfers on the token
  mockScCall([]); // increaseAllowance
  mockScCall([]); // addLiquidityMAS
  graduate(new Args().add(id).serialize());
  done();
}

/** Launch `id`'s sell quote: mas after fee, fee. */
function sellQuote(id: u64, tokens: u64): u64[] {
  const quote = new Args(quoteSellOf(new Args().add(id).add(tokens).serialize()));
  return [quote.nextU64().unwrap(), quote.nextU64().unwrap()];
}

describe('Deployment', () => {
  test('the deployer is the admin and the config is stored', () => {
    deploy();
    expect(Storage.get(stringToBytes('admin'))).toStrictEqual(stringToBytes(ADMIN));
    expect(admin([])).toStrictEqual(stringToBytes(ADMIN));
    const cfg = new Args(config([])).nextSerializable<FairConfig>().unwrap();
    expect(cfg.targetMas).toBe(TARGET);
    expect(cfg.binSteps).toStrictEqual([20, 50]);
    expect(bytesToU64(count([]))).toBe(0);
    expect(new Args(firstId([])).nextU64().unwrap()).toBe(1);
    expect(previous([]).length).toBe(0);
  });

  test('keeps RC-Meme’s bytecode and tells its hash', () => {
    deploy();
    expect(Storage.get(stringToBytes('code'))).toStrictEqual(TOKEN_CODE);
    const template = new Args(tokenTemplate([]));
    expect(template.nextString().unwrap()).toBe('RC-Meme');
    expect(template.nextU32().unwrap()).toBe(1);
    expect(template.nextBytes().unwrap()).toStrictEqual(sha256(TOKEN_CODE));
  });

  throws('no token code', () => {
    resetStorage();
    setDeployContext(ADMIN);
    constructor(deployArgs(testConfig(), 1, '', []));
  });

  throws('a first launch id of 0', () => {
    deploy(testConfig(), 0);
  });

  throws('an invalid previous contract', () => {
    deploy(testConfig(), 1, 'nope');
  });

  throws('a trade fee above 2 %', () => {
    const cfg = testConfig();
    cfg.tradeFeeBps = 201;
    deploy(cfg);
  });

  throws('a graduation fee above 5 %', () => {
    const cfg = testConfig();
    cfg.graduationFeeBps = 501;
    deploy(cfg);
  });

  throws('a target below 100 MAS', () => {
    const cfg = testConfig();
    cfg.targetMas = 99 * MAS;
    deploy(cfg);
  });

  throws('no bin step', () => {
    deploy(testConfig(false, AUTO_GAS, []));
  });

  throws('an invalid Dusa router', () => {
    const cfg = testConfig();
    cfg.dusaRouter = 'nope';
    deploy(cfg);
  });
});

describe('Creating a launch', () => {
  test('deploys the token, records the launch and charges the fee', () => {
    deploy();
    const l = aliceLaunches();
    expect(l.id).toBe(1);
    expect(l.creator).toBe(ALICE);
    expect(l.symbol).toBe('CRAB');
    expect(l.templateVersion).toBe(1);
    expect(l.templateHash).toStrictEqual(sha256(TOKEN_CODE));
    expect(l.pair).toBe(PAIR); // created with the launch…
    expect(l.binStep).toBe(20); // …at the config's first bin step
    expect(l.virtualMas).toBe(virtualMasFor(TARGET));
    expect(l.tradeFeeBps).toBe(TRADE_FEE_BPS);
    expect(l.state).toBe(STATE_TRADING);
    expect(l.sold).toBe(0);
    expect(l.info.description).toBe('To the moon, fairly');
    expect(accrued()).toBe(CREATION_FEE);
    const byToken = new Args(launchOfToken(new Args().add(l.token).serialize())).nextU64().unwrap();
    expect(byToken).toBe(1);
    const mine = new Args(getLaunchesBy(new Args().add(ALICE).serialize()))
      .nextFixedSizeArray<u64>()
      .unwrap();
    expect(mine).toStrictEqual([1]);
  });

  test('a holder of the Launchpad’s discount collection pays less to create', () => {
    deploy();
    aliceLaunches('CRAB', 0, 3_000); // the Launchpad answers 30 %
    expect(accrued()).toBe(CREATION_FEE - (CREATION_FEE * 3) / 10);
  });

  test('a dev buy fills the curve at once', () => {
    deploy();
    const l = aliceLaunches('CRAB', 10 * MAS);
    expect(l.masIn).toBe(10 * MAS);
    expect(l.sold).toBe(quoteBuy(virtualMasFor(TARGET), 0, 0, 10 * MAS).tokens);
    expect(accrued()).toBe(CREATION_FEE + feeOf(10 * MAS, TRADE_FEE_BPS));
  });

  test('pages of launches, newest first', () => {
    deploy();
    aliceLaunches('AAA');
    aliceLaunches('BBB');
    aliceLaunches('CCC');
    const page = new Args(getLaunches(new Args().add(u64(0)).add(u32(2)).serialize()))
      .nextSerializableObjectArray<Launch>()
      .unwrap();
    expect(page.length).toBe(2);
    expect(page[0].symbol).toBe('CCC');
    expect(page[1].symbol).toBe('BBB');
    const next = new Args(getLaunches(new Args().add(u64(2)).add(u32(10)).serialize()))
      .nextSerializableObjectArray<Launch>()
      .unwrap();
    expect(next.length).toBe(1);
    expect(next[0].symbol).toBe('AAA');
  });

  test('ids continue after the previous contract, whose symbols stay taken', () => {
    deploy(testConfig(), 3, PREVIOUS);
    expect(bytesToU64(count([]))).toBe(2);
    expect(
      new Args(getLaunches(new Args().add(u64(0)).add(u32(10)).serialize()))
        .nextSerializableObjectArray<Launch>()
        .unwrap().length,
    ).toBe(0);
    expect(aliceLaunches('AAA').id).toBe(3);
    expect(aliceLaunches('BBB').id).toBe(4);
    expect(new Args(firstId([])).nextU64().unwrap()).toBe(3);
    expect(previous([])).toStrictEqual(stringToBytes(PREVIOUS));
    const page = new Args(getLaunches(new Args().add(u64(0)).add(u32(10)).serialize()))
      .nextSerializableObjectArray<Launch>()
      .unwrap();
    expect(page.length).toBe(2);
    expect(page[0].id).toBe(4);
    expect(page[1].id).toBe(3);
  });

  throws('a symbol taken in the previous Fair Launch', () => {
    deploy(testConfig(), 3, PREVIOUS);
    const key = stringToBytes('s:').concat(stringToBytes('CCM')).concat(stringToBytes(':'));
    Storage.setOf(new Address(PREVIOUS), key, u64ToBytes(2));
    aliceLaunches('CCM');
  });

  throws('without the creation fee', () => {
    deploy();
    pay(ALICE, LAUNCH_COST - 1);
    launchCalls();
    createLaunch(launchArgs('CRAB'));
  });

  test('with exactly the fee, the deposit and the pool', () => {
    deploy();
    pay(ALICE, LAUNCH_COST);
    launchCalls();
    createLaunch(launchArgs('CRAB'));
    done();
    expect(launch(1).symbol).toBe('CRAB');
  });

  throws('a symbol already launched here', () => {
    deploy();
    aliceLaunches('CRAB');
    aliceLaunches('CRAB');
  });

  throws('a symbol taken in the Launchpad', () => {
    deploy();
    Storage.setOf(new Address(LAUNCHPAD), symbolKey('RUST'), new StaticArray<u8>(0));
    aliceLaunches('RUST');
  });

  throws('a reserved symbol', () => {
    deploy();
    aliceLaunches('WMAS');
  });

  throws('an invalid symbol', () => {
    deploy();
    aliceLaunches('crab!');
  });

  throws('while paused', () => {
    deploy(testConfig(true));
    aliceLaunches();
  });

  throws('when Dusa does not create the pool', () => {
    deploy();
    pay(ALICE, LAUNCH_COST + MAS);
    mockScCall(discountAnswer());
    mockScCall([]); // the token's constructor
    mockScCall([]); // createLBPair
    mockScCall(pairList([50], [OTHER_PAIR])); // getAllLBPairs: none at bin step 20
    createLaunch(launchArgs('CRAB'));
  });

  throws('a dev buy below its minimum', () => {
    deploy();
    pay(ALICE, LAUNCH_COST + 100 * MAS);
    launchCalls();
    mockScCall([]);
    createLaunch(launchArgs('CRAB', 10 * MAS, CURVE_TOKENS));
  });
});

describe('Trading on the curve', () => {
  test('a buy moves the curve and pays the fee', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 50 * MAS);
    const l = launch(1);
    expect(l.masIn).toBe(50 * MAS);
    expect(l.sold).toBe(quoteBuy(l.virtualMas, 0, 0, 50 * MAS).tokens);
    expect(accrued()).toBe(CREATION_FEE + feeOf(50 * MAS, TRADE_FEE_BPS));
  });

  test('the quotes match what a buy and a sell do', () => {
    deploy();
    aliceLaunches();
    const quote = new Args(
      quoteBuyOf(
        new Args()
          .add(u64(1))
          .add(20 * MAS)
          .serialize(),
      ),
    );
    const tokens = quote.nextU64().unwrap();
    expect(quote.nextU64().unwrap()).toBe(20 * MAS);
    expect(quote.nextU64().unwrap()).toBe(feeOf(20 * MAS, TRADE_FEE_BPS));
    buyAs(BOB, 1, 20 * MAS);
    expect(launch(1).sold).toBe(tokens);
    const sq = new Args(quoteSellOf(new Args().add(u64(1)).add(tokens).serialize()));
    const net = sq.nextU64().unwrap();
    const fee = sq.nextU64().unwrap();
    expect(net + fee <= 20 * MAS).toBe(true);
    expect(net + fee > 20 * MAS - 10).toBe(true);
  });

  test('a sell pays the seller and moves the curve back', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 100 * MAS);
    const bought = launch(1).sold;
    const feesBefore = accrued();
    sellAs(BOB, 1, bought / 2);
    const l = launch(1);
    expect(l.sold).toBe(bought - bought / 2);
    const gross = 100 * MAS - l.masIn;
    expect(accrued()).toBe(feesBefore + feeOf(gross, TRADE_FEE_BPS));
    // Bob had 10 000 MAS mocked before the sell; he receives the net MAS (the vm-mock's own
    // coin bookkeeping moves the 0.01 MAS token deposit around, hence the margin).
    const net = gross - feeOf(gross, TRADE_FEE_BPS);
    const received = masBalanceOf(BOB) - 10_000 * MAS;
    expect(received >= net - TOKEN_TRANSFER_DEPOSIT && received <= net + MAS).toBe(true);
  });

  throws('a buy below its minimum tokens', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, MAS, CURVE_TOKENS);
  });

  throws('a buy without enough MAS sent', () => {
    deploy();
    aliceLaunches();
    pay(BOB, 10 * MAS);
    mockScCall([]);
    buy(
      new Args()
        .add(u64(1))
        .add(10 * MAS)
        .add(u64(0))
        .serialize(),
    );
  });

  throws('a buy while paused', () => {
    deploy();
    aliceLaunches();
    callAs(ADMIN);
    setConfig(new Args().add(testConfig(true)).serialize());
    buyAs(BOB, 1, MAS);
  });

  test('sells keep working while paused', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 10 * MAS);
    callAs(ADMIN);
    setConfig(new Args().add(testConfig(true)).serialize());
    const bought = launch(1).sold;
    sellAs(BOB, 1, bought / 2);
    expect(launch(1).sold).toBe(bought - bought / 2);
  });

  throws('selling more than the curve sold', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, MAS);
    sellAs(BOB, 1, launch(1).sold + 1);
  });

  throws('a sell below its minimum MAS', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 10 * MAS);
    sellAs(BOB, 1, launch(1).sold, 10 * MAS);
  });

  throws('an unknown launch', () => {
    deploy();
    buyAs(BOB, 7, MAS);
  });
});

describe('Trade history', () => {
  test('keeps every trade, oldest first, with the curve after it', () => {
    deploy();
    mockOriginOperationId('O1aliceLaunches');
    aliceLaunches('CRAB', 5 * MAS);
    mockOriginOperationId('O1bobBuys');
    buyAs(BOB, 1, 10 * MAS);
    mockOriginOperationId('O1bobSells');
    sellAs(BOB, 1, 1_000_000 * MAS); // 1 M tokens
    const l = launch(1);
    expect(l.trades).toBe(3);
    const trades = history(1);
    expect(trades.length).toBe(3);
    expect(trades[0].trader).toBe(ALICE);
    expect(trades[0].isBuy).toBe(true);
    expect(trades[0].mas).toBe(5 * MAS);
    expect(trades[0].sold).toBe(trades[0].tokens);
    expect(trades[1].trader).toBe(BOB);
    expect(trades[1].isBuy).toBe(true);
    expect(trades[1].mas).toBe(10 * MAS);
    expect(trades[1].masIn).toBe(15 * MAS);
    expect(trades[1].sold).toBe(trades[0].tokens + trades[1].tokens);
    expect(trades[2].isBuy).toBe(false);
    expect(trades[2].tokens).toBe(1_000_000 * MAS);
    expect(trades[2].sold).toBe(l.sold);
    expect(trades[2].masIn).toBe(l.masIn);
    expect(trades[2].mas).toBe(15 * MAS - l.masIn);
    // Each trade keeps the operation that made it.
    expect(trades[0].opId).toBe('O1aliceLaunches');
    expect(trades[1].opId).toBe('O1bobBuys');
    expect(trades[2].opId).toBe('O1bobSells');
  });

  test('pages the history', () => {
    deploy();
    aliceLaunches('CRAB', 5 * MAS);
    buyAs(BOB, 1, 10 * MAS);
    buyAs(ALICE, 1, MAS);
    const page = history(1, 1, 1);
    expect(page.length).toBe(1);
    expect(page[0].trader).toBe(BOB);
    expect(history(1, 2).length).toBe(1);
    expect(history(1, 3).length).toBe(0);
    expect(history(1, 0, 0).length).toBe(0);
  });

  test('a launch with no dev buy starts with an empty history', () => {
    deploy();
    aliceLaunches();
    expect(launch(1).trades).toBe(0);
    expect(history(1).length).toBe(0);
  });

  test('the sell-out buy is the last trade', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    const trades = history(1);
    expect(trades.length).toBe(1);
    expect(trades[0].sold).toBe(CURVE_TOKENS);
    expect(trades[0].masIn).toBe(launch(1).masIn);
  });

  throws('for a launch that does not exist', () => {
    deploy();
    history(7);
  });
});

const HOUR: u64 = 60 * 60 * 1000;
const T0: u64 = 1_800_000_000_000;

/** A curve that may sell out only an hour after its launch; the clock at T0. */
function deployWithMinimum(): void {
  deploy(testConfig(false, AUTO_GAS, [20, 50], HOUR));
  mockTimestamp(T0);
}

describe('Minimum time on the curve', () => {
  test('the launch keeps when its curve may sell out', () => {
    deployWithMinimum();
    aliceLaunches();
    expect(launch(1).sellOutFrom).toBe(T0 + HOUR);
  });

  test('before it, a buy takes all but the last unit and the curve keeps trading', () => {
    deployWithMinimum();
    aliceLaunches();
    mockTimestamp(T0 + HOUR / 2);
    sellOut(1);
    const l = launch(1);
    expect(l.state).toBe(STATE_TRADING);
    expect(l.sold).toBe(CURVE_TOKENS - 1);
    expect(l.autoFee).toBe(0);
    sellAs(BOB, 1, 1_000_000 * MAS); // sells still work
    expect(launch(1).sold).toBe(CURVE_TOKENS - 1 - 1_000_000 * MAS);
  });

  test('a dev buy cannot take the whole curve at its launch', () => {
    deployWithMinimum();
    aliceLaunches('CRAB', 2 * TARGET);
    expect(launch(1).sold).toBe(CURVE_TOKENS - 1);
    expect(launch(1).state).toBe(STATE_TRADING);
  });

  test('quoteBuyOf shows the same limit', () => {
    deployWithMinimum();
    aliceLaunches();
    const quote = new Args(
      quoteBuyOf(
        new Args()
          .add(u64(1))
          .add(2 * TARGET)
          .serialize(),
      ),
    );
    expect(quote.nextU64().unwrap()).toBe(CURVE_TOKENS - 1);
  });

  test('from it, the next buy sells the curve out and books the graduation', () => {
    deployWithMinimum();
    aliceLaunches();
    mockTimestamp(T0 + HOUR / 2);
    sellOut(1);
    mockTimestamp(T0 + HOUR);
    buyAs(BOB, 1, MAS);
    const l = launch(1);
    expect(l.state).toBe(STATE_COMPLETE);
    expect(l.sold).toBe(CURVE_TOKENS);
    expect(l.autoFee).toBe(MOCK_QUOTE);
  });

  throws('the last unit before it', () => {
    deployWithMinimum();
    aliceLaunches();
    mockTimestamp(T0 + HOUR / 2);
    sellOut(1);
    buyAs(BOB, 1, MAS);
  });

  throws('a minimum above 30 days', () => {
    deploy(testConfig(false, AUTO_GAS, [20, 50], 31 * 24 * HOUR));
  });
});

describe('Selling out', () => {
  test('the last buy completes the curve and books the graduation', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    const l = launch(1);
    expect(l.sold).toBe(CURVE_TOKENS);
    expect(l.state).toBe(STATE_COMPLETE);
    expect(l.autoFee).toBe(MOCK_QUOTE);
    // The buyer paid only for what was left: about the target.
    expect(l.masIn > TARGET - MAS && l.masIn < TARGET + MAS).toBe(true);
  });

  test('no deferred call when auto-graduation is off', () => {
    deploy(testConfig(false, 0));
    aliceLaunches();
    sellOut(1);
    expect(launch(1).state).toBe(STATE_COMPLETE);
    expect(launch(1).autoFee).toBe(0);
  });

  throws('buying after the sell-out', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    buyAs(BOB, 1, MAS);
  });

  throws('selling after the sell-out', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    sellAs(BOB, 1, 1_000_000 * MAS);
  });
});

describe('Graduation to Dusa', () => {
  test('opens the token’s transfers, fills the launch’s pool and keeps the graduation fee', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    const feesBefore = accrued();
    const raised = launch(1).masIn;
    graduateAs(BOB);
    const l = launch(1);
    expect(l.state).toBe(STATE_GRADUATED);
    expect(l.pair).toBe(PAIR);
    expect(l.binStep).toBe(20);
    expect(l.masIn).toBe(0);
    expect(accrued()).toBe(feesBefore + feeOf(raised, GRADUATION_FEE_BPS));
  });

  test('its own deferred call graduates it with no coins sent', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    const feesBefore = accrued();
    const raised = launch(1).masIn;
    graduateAs(FAIR); // the deferred call: the contract is its own caller
    expect(launch(1).state).toBe(STATE_GRADUATED);
    // The vm-mock's Dusa refunds nothing, so the reserve is used up: no leftover for the fees.
    // The leftover going to the fees is checked on buildnet (e2e-fair-launch).
    expect(accrued()).toBe(feesBefore + feeOf(raised, GRADUATION_FEE_BPS));
  });

  test('a launch created at another bin step graduates at that one', () => {
    deploy(testConfig(false, AUTO_GAS, [50, 20]));
    pay(ALICE, LAUNCH_COST + MAS);
    mockScCall(discountAnswer());
    mockScCall([]); // the token's constructor
    mockScCall([]); // createLBPair
    mockScCall(pairList([50], [PAIR]));
    createLaunch(launchArgs('CRAB'));
    done();
    expect(launch(1).binStep).toBe(50);
    sellOut(1);
    graduateAs(BOB, 1, plannedBin(50));
    expect(launch(1).state).toBe(STATE_GRADUATED);
  });

  throws('when the pool is no longer at the launch price', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    graduateAs(BOB, 1, plannedBin() + 1);
  });

  throws('when the pool sits below the launch price', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    graduateAs(BOB, 1, plannedBin() - 1);
  });

  throws('before the curve sells out', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 10 * MAS);
    graduateAs(BOB);
  });

  throws('twice', () => {
    deploy();
    aliceLaunches();
    sellOut(1);
    graduateAs(BOB);
    graduateAs(BOB);
  });
});

describe('A sold-out launch that does not move to Dusa', () => {
  test('takes sells again 7 days after its sell-out: the first one reopens the curve', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    const raised = launch(1).masIn;
    mockTimestamp(T0 + EXIT_DELAY_MS);
    const tokens = 1_000_000 * MAS;
    sellAs(BOB, 1, tokens);
    const l = launch(1);
    expect(l.state).toBe(STATE_TRADING);
    expect(l.sold).toBe(CURVE_TOKENS - tokens);
    expect(l.autoFee).toBe(0);
    // The deferred call booked at the sell-out was paid from the curve: it leaves its books too.
    const curve = raised - MOCK_QUOTE;
    expect(l.masIn).toBe(curve - quoteSell(l.virtualMas, curve, CURVE_TOKENS, tokens));
  });

  test('quotes the reopening sell as it pays', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    const tokens = 1_000_000 * MAS;
    mockTimestamp(T0 + EXIT_DELAY_MS - 1);
    expect(sellQuote(1, tokens)).toStrictEqual([0, 0]);
    mockTimestamp(T0 + EXIT_DELAY_MS);
    const quote = sellQuote(1, tokens);
    const gross = quote[0] + quote[1];
    const curve = launch(1).masIn - MOCK_QUOTE;
    expect(gross).toBe(quoteSell(launch(1).virtualMas, curve, CURVE_TOKENS, tokens));
    expect(quote[1]).toBe(feeOf(gross, TRADE_FEE_BPS));
    sellAs(BOB, 1, tokens, quote[0]); // its minimum is exactly the quote
    expect(launch(1).masIn).toBe(curve - gross);
  });

  throws('a sell a moment before the 7 days', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    mockTimestamp(T0 + EXIT_DELAY_MS - 1);
    sellAs(BOB, 1, 1_000_000 * MAS);
  });

  test('reopened, it can sell out again and book a new graduation', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    mockTimestamp(T0 + EXIT_DELAY_MS);
    sellAs(BOB, 1, 1_000_000 * MAS);
    sellOut(1);
    const l = launch(1);
    expect(l.state).toBe(STATE_COMPLETE);
    expect(l.sold).toBe(CURVE_TOKENS);
    expect(l.autoFee).toBe(MOCK_QUOTE);
  });

  test('graduating stays open after the 7 days, until a sell reopens the curve', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    mockTimestamp(T0 + 2 * EXIT_DELAY_MS);
    graduateAs(BOB);
    expect(launch(1).state).toBe(STATE_GRADUATED);
  });

  throws('graduating a reopened curve', () => {
    deploy();
    mockTimestamp(T0);
    aliceLaunches();
    sellOut(1);
    mockTimestamp(T0 + EXIT_DELAY_MS);
    sellAs(BOB, 1, 1_000_000 * MAS);
    graduateAs(BOB);
  });
});

describe('Admin', () => {
  test('withdraws only the fees', () => {
    deploy();
    aliceLaunches();
    buyAs(BOB, 1, 100 * MAS);
    const expected = accrued();
    pay(ADMIN, 0);
    mockBalance(ADMIN, 0);
    withdrawFees([]);
    expect(masBalanceOf(ADMIN)).toBe(expected);
    expect(accrued()).toBe(0);
    expect(launch(1).masIn).toBe(100 * MAS);
  });

  throws('withdrawing fees as someone else', () => {
    deploy();
    aliceLaunches();
    pay(BOB, 0);
    withdrawFees([]);
  });

  throws('changing the config as someone else', () => {
    deploy();
    callAs(BOB);
    setConfig(new Args().add(testConfig(true)).serialize());
  });

  throws('a config naming another Dusa router', () => {
    deploy();
    const cfg = testConfig();
    cfg.dusaRouter = OTHER_PAIR;
    callAs(ADMIN);
    setConfig(new Args().add(cfg).serialize());
  });

  throws('a config naming another Dusa factory', () => {
    deploy();
    const cfg = testConfig();
    cfg.dusaFactory = OTHER_PAIR;
    callAs(ADMIN);
    setConfig(new Args().add(cfg).serialize());
  });

  throws('a config naming another WMAS', () => {
    deploy();
    const cfg = testConfig();
    cfg.wmas = OTHER_PAIR;
    callAs(ADMIN);
    setConfig(new Args().add(cfg).serialize());
  });

  throws('a config naming another Launchpad', () => {
    deploy();
    const cfg = testConfig();
    cfg.launchpad = OTHER_PAIR;
    callAs(ADMIN);
    setConfig(new Args().add(cfg).serialize());
  });

  test('a new config does not reach launches already created', () => {
    deploy();
    aliceLaunches();
    const cfg = testConfig();
    cfg.tradeFeeBps = 200;
    cfg.targetMas = 5_000 * MAS;
    callAs(ADMIN);
    setConfig(new Args().add(cfg).serialize());
    expect(launch(1).tradeFeeBps).toBe(TRADE_FEE_BPS);
    expect(launch(1).targetMas).toBe(TARGET);
  });

  test('hides a launch', () => {
    deploy();
    aliceLaunches();
    callAs(ADMIN);
    setHidden(new Args().add(u64(1)).add(true).serialize());
    expect(launch(1).hidden).toBe(true);
  });

  test('a hidden launch takes no quote for a buy, but sells go on', () => {
    deploy();
    aliceLaunches('CRAB', 10 * MAS);
    buyAs(BOB, 1, 5 * MAS);
    callAs(ADMIN);
    setHidden(new Args().add(u64(1)).add(true).serialize());
    const quote = new Args(quoteBuyOf(new Args().add(u64(1)).add(MAS).serialize()));
    expect(quote.nextU64().unwrap()).toBe(0);
    const soldBefore = launch(1).sold;
    sellAs(BOB, 1, 1_000_000 * MAS);
    expect(launch(1).sold).toBe(soldBefore - 1_000_000 * MAS);
  });

  test('unhidden, it takes buys again', () => {
    deploy();
    aliceLaunches();
    callAs(ADMIN);
    setHidden(new Args().add(u64(1)).add(true).serialize());
    callAs(ADMIN);
    setHidden(new Args().add(u64(1)).add(false).serialize());
    buyAs(BOB, 1, MAS);
    expect(launch(1).sold > 0).toBe(true);
  });

  throws('a buy on a hidden launch', () => {
    deploy();
    aliceLaunches();
    callAs(ADMIN);
    setHidden(new Args().add(u64(1)).add(true).serialize());
    buyAs(BOB, 1, MAS);
  });

  test('shows the pending admin', () => {
    deploy();
    expect(pendingAdmin([]).length).toBe(0);
    callAs(ADMIN);
    transferAdmin(new Args().add(BOB).serialize());
    expect(pendingAdmin([])).toStrictEqual(stringToBytes(BOB));
  });

  test('hands over the admin role in two steps', () => {
    deploy();
    callAs(ADMIN);
    transferAdmin(new Args().add(BOB).serialize());
    callAs(BOB);
    acceptAdmin([]);
    expect(admin([])).toStrictEqual(stringToBytes(BOB));
  });

  throws('accepting the admin role uninvited', () => {
    deploy();
    callAs(ADMIN);
    transferAdmin(new Args().add(BOB).serialize());
    callAs(ALICE);
    acceptAdmin([]);
  });
});

// Bytes for the app's cross-check (src/app/core/fairlaunch/records.spec.ts): a Launch record and
// the config, as the contract writes them. Regenerate them there when a record changes.
describe('Encoding for the app', () => {
  test('logs a launch record and the config', () => {
    deploy();
    mockTimestamp(T0); // one clock for the whole call, as a block has
    mockOriginOperationId('O12xChkLaunchTx1');
    aliceLaunches('XCHK', 5 * MAS);
    log<string>('FAIR_LAUNCH_BYTES ' + getLaunch(new Args().add(u64(1)).serialize()).toString());
    log<string>('FAIR_CONFIG_BYTES ' + config([]).toString());
    log<string>(
      'FAIR_TRADES_BYTES ' +
        getTrades(new Args().add(u64(1)).add(u64(0)).add(u32(10)).serialize()).toString(),
    );
  });
});
