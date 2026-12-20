import { Args, byteToBool, bytesToString, bytesToU256, u256ToBytes } from '@massalabs/as-types';
import {
  changeCallStack,
  mockAdminContext,
  resetStorage,
  setDeployContext,
} from '@massalabs/massa-as-sdk';
import { u256 } from 'as-bignum/assembly';
import {
  allowance,
  balanceOf,
  constructor,
  decimals,
  decreaseAllowance,
  increaseAllowance,
  isOwner,
  locker,
  name,
  openTransfers,
  ownerAddress,
  symbol,
  templateInfo,
  totalSupply,
  transfer,
  transferFrom,
  transfersOpen,
} from '../contracts/rc-meme';

// The token's own address, as the vm-mock runs it.
const CONTRACT = 'AS12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1eT';
/** The Fair Launch contract that deploys the token (the locker). */
const FAIR = 'AS12rFvAEoLamej3EM4FugHpXrsEyhDmpMkJPsUyCikH8AeGfPGTg';
/** Any other smart contract: a Dusa pool, a router… */
const PAIR = 'AS1ExternalExternalExternalExternalExternalExtern1';
const ALICE = 'AU12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1e8';
const BOB = 'AUDeadBeefDeadBeefDeadBeefDeadBeefDeadBeefDeadBOObs';

const SUPPLY = u256.fromU64(1_000_000);

function memeArgs(
  lockerValue: string = FAIR,
  supply: u256 = SUPPLY,
  decimalsValue: u8 = 9,
  symbolValue: string = 'CRAB',
): StaticArray<u8> {
  return new Args()
    .add('Fair Crab')
    .add(symbolValue)
    .add(decimalsValue)
    .add(supply)
    .add(lockerValue)
    .serialize();
}

/** Deploys the token the way the Fair Launch does: the Fair Launch is the caller. */
function deploy(args: StaticArray<u8> = memeArgs()): void {
  resetStorage();
  setDeployContext(FAIR);
  constructor(args);
  mockAdminContext(false);
}

function callAs(user: string): void {
  changeCallStack(user + ' , ' + CONTRACT);
}

function balance(address: string): u256 {
  return bytesToU256(balanceOf(new Args().add(address).serialize()));
}

function amountArgs(to: string, amount: u64): StaticArray<u8> {
  return new Args().add(to).add(u256.fromU64(amount)).serialize();
}

function fromArgs(owner: string, to: string, amount: u64): StaticArray<u8> {
  return new Args().add(owner).add(to).add(u256.fromU64(amount)).serialize();
}

function allowed(owner: string, spender: string): u256 {
  return bytesToU256(allowance(new Args().add(owner).add(spender).serialize()));
}

function isOpen(): bool {
  return byteToBool(transfersOpen([]));
}

/** The Fair Launch sells Alice `amount` tokens (its buy). */
function aliceBuys(amount: u64): void {
  callAs(FAIR);
  transfer(amountArgs(ALICE, amount));
}

describe('RC-Meme constructor', () => {
  test('gives the whole supply to the locker, sets no owner and locks transfers', () => {
    deploy();
    expect(bytesToString(name([]))).toBe('Fair Crab');
    expect(bytesToString(symbol([]))).toBe('CRAB');
    expect(decimals([])).toStrictEqual([9]);
    expect(totalSupply([])).toStrictEqual(u256ToBytes(SUPPLY));
    expect(balance(FAIR)).toBe(SUPPLY);
    expect(bytesToString(ownerAddress([]))).toBe('');
    expect(byteToBool(isOwner(new Args().add(FAIR).serialize()))).toBe(false);
    expect(isOpen()).toBe(false);
    expect(bytesToString(locker([]))).toBe(FAIR);
  });

  test('describes itself in RC-Token’s format', () => {
    deploy();
    const info = new Args(templateInfo([]));
    expect(info.nextString().unwrap()).toBe('RC-Meme');
    expect(info.nextString().unwrap()).toBe('1.0.0');
    expect(info.nextBool().unwrap()).toBe(false); // mintable
    expect(info.nextU256().unwrap()).toBe(SUPPLY); // max supply
    expect(info.nextBool().unwrap()).toBe(false); // burnable
    expect(info.nextBool().unwrap()).toBe(false); // mutable
  });

  test('runs only at deploy time', () => {
    deploy();
    expect(() => {
      constructor(memeArgs());
    }).toThrow();
  });

  throws('a wallet as the locker', () => {
    deploy(memeArgs(ALICE));
  });

  throws('an invalid locker', () => {
    deploy(memeArgs('not-an-address'));
  });

  throws('a supply of zero', () => {
    deploy(memeArgs(FAIR, u256.Zero));
  });

  throws('more than 18 decimals', () => {
    deploy(memeArgs(FAIR, SUPPLY, 19));
  });

  throws('an empty symbol', () => {
    deploy(memeArgs(FAIR, SUPPLY, 9, ''));
  });
});

describe('RC-Meme before the launch moves to Dusa (audit 2026-12-12, FL-1)', () => {
  test('the Fair Launch sends tokens to a buyer', () => {
    deploy();
    aliceBuys(250);
    expect(balance(ALICE)).toBe(u256.fromU64(250));
    expect(balance(FAIR)).toBe(u256.fromU64(999_750));
  });

  test('a wallet sends tokens to another wallet', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    transfer(amountArgs(BOB, 100));
    expect(balance(BOB)).toBe(u256.fromU64(100));
  });

  test('a seller’s tokens go back to the Fair Launch with an allowance', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    increaseAllowance(amountArgs(FAIR, 200));
    callAs(FAIR);
    transferFrom(fromArgs(ALICE, FAIR, 200));
    expect(balance(ALICE)).toBe(u256.fromU64(50));
    expect(balance(FAIR)).toBe(u256.fromU64(999_950));
  });

  test('a wallet sends tokens straight back to the Fair Launch', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    transfer(amountArgs(FAIR, 50));
    expect(balance(FAIR)).toBe(u256.fromU64(999_800));
  });

  test('an allowance may name a contract (it can only move tokens to wallets)', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    increaseAllowance(amountArgs(PAIR, 100));
    decreaseAllowance(amountArgs(PAIR, 40));
    expect(allowed(ALICE, PAIR)).toBe(u256.fromU64(60));
    callAs(PAIR);
    transferFrom(fromArgs(ALICE, BOB, 60));
    expect(balance(BOB)).toBe(u256.fromU64(60));
  });

  throws('a wallet sending tokens to a contract', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    transfer(amountArgs(PAIR, 1));
  });

  throws('the Fair Launch itself sending tokens to a contract', () => {
    deploy();
    callAs(FAIR);
    transfer(amountArgs(PAIR, 1));
  });

  throws('transferFrom to a contract', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    increaseAllowance(amountArgs(BOB, 100));
    callAs(BOB);
    transferFrom(fromArgs(ALICE, PAIR, 1));
  });

  throws('a contract with an allowance moving tokens into itself', () => {
    deploy();
    aliceBuys(250);
    callAs(ALICE);
    increaseAllowance(amountArgs(PAIR, 100));
    callAs(PAIR);
    transferFrom(fromArgs(ALICE, PAIR, 1));
  });
});

describe('RC-Meme opening transfers', () => {
  test('the Fair Launch opens them for good: contracts receive the token', () => {
    deploy();
    aliceBuys(250);
    callAs(FAIR);
    openTransfers([]);
    expect(isOpen()).toBe(true);
    expect(locker([])).toStrictEqual([]);
    callAs(ALICE);
    transfer(amountArgs(PAIR, 10));
    expect(balance(PAIR)).toBe(u256.fromU64(10));
    increaseAllowance(amountArgs(BOB, 5));
    callAs(BOB);
    transferFrom(fromArgs(ALICE, PAIR, 5));
    expect(balance(PAIR)).toBe(u256.fromU64(15));
  });

  throws('a wallet opening them', () => {
    deploy();
    callAs(ALICE);
    openTransfers([]);
  });

  throws('another contract opening them', () => {
    deploy();
    callAs(PAIR);
    openTransfers([]);
  });

  throws('opening them twice', () => {
    deploy();
    callAs(FAIR);
    openTransfers([]);
    openTransfers([]);
  });
});

describe('RC-Meme: valid addresses only (as RC-Token v2)', () => {
  throws('a transfer to the empty address', () => {
    deploy();
    callAs(FAIR);
    openTransfers([]);
    transfer(amountArgs('', 1));
  });

  throws('a transfer to something that is not an address', () => {
    deploy();
    callAs(FAIR);
    transfer(amountArgs('not-an-address', 1));
  });

  throws('an allowance to the empty address', () => {
    deploy();
    callAs(ALICE);
    increaseAllowance(amountArgs('', 1_000));
  });

  throws('lowering an allowance of the empty address', () => {
    deploy();
    callAs(ALICE);
    decreaseAllowance(amountArgs('', 1));
  });

  throws('transferFrom from the empty address', () => {
    deploy();
    callAs(FAIR);
    openTransfers([]);
    callAs(ALICE);
    transferFrom(fromArgs('', ALICE, 1));
  });
});
