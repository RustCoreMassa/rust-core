// RC-Meme v1 — the token of a RustCore Fair Launch (docs/FAIR_LAUNCH.md). The Fair Launch
// contract keeps this bytecode from its deployment and deploys it for every launch.
//
// RC-Token v2 cut down for a memecoin, on @massalabs/sc-standards 1.3.0 (its storage keys,
// transfers and allowances): a fixed supply, all of it given at deployment to the Fair Launch
// contract that deploys it (the "locker"); no owner, no mint, no burn, no code change. Every
// address a call names must be valid (RC-Token v2, audit of 2026-11-05, #6).
//
// Until the locker opens transfers — when the launch moves to Dusa — the token goes only to
// wallets (AU… addresses) and to the locker. No smart contract, so no Dusa pool, can receive it:
// nobody can put the token into the pool the Fair Launch created for it, or trade it there, so
// the pool stays at the price the Fair Launch set (audit of 2026-12-12, FL-1).
//
// Storage writes are paid from this contract's balance, as for any MRC20: callers send MAS with
// calls that create entries (a new holder's balance, a new allowance).
import {
  Args,
  boolToByte,
  bytesToString,
  bytesToU256,
  stringToBytes,
  u256ToBytes,
} from '@massalabs/as-types';
import {
  Address,
  Context,
  Storage,
  generateEvent,
  isDeployingContract,
} from '@massalabs/massa-as-sdk';
import { u256 } from 'as-bignum/assembly';
import {
  DECIMALS_KEY,
  NAME_KEY,
  SYMBOL_KEY,
  TOTAL_SUPPLY_KEY,
} from '@massalabs/sc-standards/assembly/contracts/MRC20/MRC20';
import { _setBalance } from '@massalabs/sc-standards/assembly/contracts/MRC20/MRC20-internals';
import {
  decreaseAllowance as _standardDecreaseAllowance,
  increaseAllowance as _standardIncreaseAllowance,
  transfer as _standardTransfer,
  transferFrom as _standardTransferFrom,
} from '@massalabs/sc-standards/assembly/contracts/MRC20/MRC20';
import { assertValidAddress } from '../lib/ownable';
import { MAX_NAME_LENGTH, MAX_SYMBOL_LENGTH, assertLength } from '../lib/validation';

export const TEMPLATE_NAME = 'RC-Meme';
export const TEMPLATE_VERSION = '1.0.0';
export const MAX_DECIMALS: u8 = 18;

/** The same keys as RC-Token, so the Launchpad, the app and the API read both alike. */
export const MINTABLE_KEY = stringToBytes('MINTABLE');
export const MAX_SUPPLY_KEY = stringToBytes('MAX_SUPPLY');
export const BURNABLE_KEY = stringToBytes('BURNABLE');
/** The Fair Launch contract while transfers are locked; deleted when it opens them. */
export const LOCKER_KEY = stringToBytes('LOCKER');
export const TRANSFERS_OPENED_EVENT = 'TRANSFERS_OPENED';

/**
 * Args: name (string), symbol (string), decimals (u8), supply (u256), locker (string: the smart
 * contract that gets the whole supply and alone may open transfers).
 */
export function constructor(binaryArgs: StaticArray<u8>): void {
  assert(isDeployingContract(), 'constructor can only run at deploy time');
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('name argument is missing or invalid');
  const symbol = args.nextString().expect('symbol argument is missing or invalid');
  const decimals = args.nextU8().expect('decimals argument is missing or invalid');
  const supply = args.nextU256().expect('supply argument is missing or invalid');
  const locker = args.nextString().expect('locker argument is missing or invalid');

  assertLength(name, 1, MAX_NAME_LENGTH, 'Name');
  assertLength(symbol, 1, MAX_SYMBOL_LENGTH, 'Symbol');
  assert(decimals <= MAX_DECIMALS, 'Decimals must be at most 18');
  assert(supply > u256.Zero, 'The supply must be greater than zero');
  assertValidAddress(locker, 'locker');
  assert(new Address(locker).isSmartContract(), 'The locker must be a smart contract');

  Storage.set(NAME_KEY, stringToBytes(name));
  Storage.set(SYMBOL_KEY, stringToBytes(symbol));
  Storage.set(DECIMALS_KEY, [decimals]);
  Storage.set(TOTAL_SUPPLY_KEY, u256ToBytes(supply));
  Storage.set(MINTABLE_KEY, boolToByte(false));
  Storage.set(MAX_SUPPLY_KEY, u256ToBytes(supply));
  Storage.set(BURNABLE_KEY, boolToByte(false));
  Storage.set(LOCKER_KEY, stringToBytes(locker));
  _setBalance(new Address(locker), supply);
}

// ==================================================== //
// ====          TRANSFERS AND ALLOWANCES          ==== //
// ==================================================== //

/** Args: recipient (string), amount (u256). While locked: to a wallet or the locker only. */
export function transfer(binaryArgs: StaticArray<u8>): void {
  _validAddresses(binaryArgs, ['recipient']);
  _mayReceive(new Args(binaryArgs).nextString().unwrap());
  _standardTransfer(binaryArgs);
}

/** Args: owner (string), recipient (string), amount (u256). While locked: same rule. */
export function transferFrom(binaryArgs: StaticArray<u8>): void {
  _validAddresses(binaryArgs, ['owner', 'recipient']);
  const args = new Args(binaryArgs);
  args.nextString().unwrap(); // owner
  _mayReceive(args.nextString().unwrap());
  _standardTransferFrom(binaryArgs);
}

/** Args: spender (string), amount (u256). Valid spender only. */
export function increaseAllowance(binaryArgs: StaticArray<u8>): void {
  _validAddresses(binaryArgs, ['spender']);
  _standardIncreaseAllowance(binaryArgs);
}

/** Args: spender (string), amount (u256). Valid spender only. */
export function decreaseAllowance(binaryArgs: StaticArray<u8>): void {
  _validAddresses(binaryArgs, ['spender']);
  _standardDecreaseAllowance(binaryArgs);
}

/** The first arguments, one per name, must be valid addresses. */
function _validAddresses(binaryArgs: StaticArray<u8>, names: string[]): void {
  const args = new Args(binaryArgs);
  for (let i = 0; i < names.length; i++) {
    const address = args.nextString().expect(names[i] + ' argument is missing or invalid');
    assertValidAddress(address, names[i]);
  }
}

/** While transfers are locked, only a wallet or the locker may receive the token. */
function _mayReceive(recipient: string): void {
  if (!Storage.has(LOCKER_KEY)) return;
  assert(
    new Address(recipient).isEoa() || recipient == bytesToString(Storage.get(LOCKER_KEY)),
    'Until its launch moves to Dusa, this token goes to wallets only',
  );
}

// ==================================================== //
// ====                 THE LOCK                   ==== //
// ==================================================== //

/** The locker opens transfers to every address, for good (when the launch moves to Dusa). */
export function openTransfers(_: StaticArray<u8>): void {
  assert(Storage.has(LOCKER_KEY), 'Transfers are already open');
  assert(
    Context.caller().toString() == bytesToString(Storage.get(LOCKER_KEY)),
    'Only the Fair Launch contract can open transfers',
  );
  Storage.del(LOCKER_KEY);
  generateEvent(TRANSFERS_OPENED_EVENT);
}

/** Returns a bool byte: true once anyone may receive the token. */
export function transfersOpen(_: StaticArray<u8>): StaticArray<u8> {
  return boolToByte(!Storage.has(LOCKER_KEY));
}

/** The Fair Launch contract holding the lock, as bytes; empty once transfers are open. */
export function locker(_: StaticArray<u8>): StaticArray<u8> {
  return Storage.has(LOCKER_KEY) ? Storage.get(LOCKER_KEY) : [];
}

/**
 * What the app shows about this contract, in RC-Token's format. Returns Args: template (string),
 * templateVersion (string), mintable (bool), maxSupply (u256), burnable (bool), mutable (bool).
 */
export function templateInfo(_: StaticArray<u8>): StaticArray<u8> {
  return new Args()
    .add(TEMPLATE_NAME)
    .add(TEMPLATE_VERSION)
    .add(false)
    .add(bytesToU256(Storage.get(MAX_SUPPLY_KEY)))
    .add(false)
    .add(false)
    .serialize();
}

export {
  version,
  name,
  symbol,
  decimals,
  totalSupply,
  balanceOf,
  allowance,
} from '@massalabs/sc-standards/assembly/contracts/MRC20/MRC20';
// No owner is ever set: ownerAddress answers '' and isOwner false, as for a renounced RC-Token.
export { ownerAddress, isOwner } from '../lib/ownable';
