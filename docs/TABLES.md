# RustCore Tables — queryable tables on Massa

RustCore Tables stores tables directly in a Massa smart contract's datastore and queries them
straight from the node: no database, no indexer, no server. A table has typed columns, a primary
key and secondary indexes. Contracts write rows with the AssemblyScript library; apps and scripts
read them with the npm SDK, with filters, ranges, sorting, cursor pagination and counts.

| | |
|---|---|
| Contract library | `smart-contract/assembly/lib/tables/` (`Table`, `Column`, `Index`, `Row`, `Val`) |
| Generic contract | `smart-contract/assembly/contracts/rc-tables.ts` (RC-Tables v1.0.0): tables for anyone, from a wallet. Not deployed |
| SDK (npm) | `tables-sdk/` (`@rustcore/tables`): queries, writes for RC-Tables, the migration tool, a simulated node |
| Command line | `smart-contract/src/tables.ts`: `npm run tables -- status|query|migrate|update|delete`, `npm run deploy:tables` |
| Tests | `assembly/__tests__/tables.spec.ts`, `assembly/__tests__/rc-tables.spec.ts`; `tables-sdk/src/*.spec.ts` |

## Why it works

The Massa node keeps each contract's datastore keys sorted (lexicographic bytes) and lists them by
range: `get_addresses_datastore_keys` takes a `prefix`, a `start_key` and an `end_key`, and returns
up to 500 keys per call; `get_datastore_entries` reads values in batches. RustCore Tables encodes
values inside keys so that byte order is value order. A filter on an indexed column then becomes
one key range, already sorted, and a page of results costs two calls (keys, then rows) however
large the table is.

## Format

All keys start with `rct:v1:`. Table and index names are 1 to 32 of `a-z 0-9 _`, so prefixes never
overlap.

| Key | Value |
|---|---|
| `rct:v1:schema:<table>` | the schema (below) |
| `rct:v1:r:<table>:<pk>` | a row |
| `rct:v1:i:<table>:<index>:<values><pk>` | an index entry, empty value |
| `rct:v1:n:<table>` | row count, u64 little-endian |
| `rct:v1:b:<table>:<index>` | entries of an index being built, u64 |
| `rct:v1:o:<table>`, `rct:v1:w:<table>:<address>` | owner and writers (RC-Tables only) |

**Values in keys** (primary key and indexed columns): integers big-endian, signed ones with the
sign bit flipped; `u256` as 32 bytes big-endian; strings and addresses as UTF-8 then `0x00` (at
most 64 bytes, no `0x00` inside); `bytes` cannot be in a key. In an index each value starts with
`0x01`, or is a single `0x00` for null (nulls sort first); a descending index stores every byte of
its values inverted. A key is at most 255 bytes.

**Row**: `u8` version (1), then per column in schema order: a presence byte if the column is
nullable, then the value — fixed-size types little-endian, `string`/`address`/`bytes` as a `u32`
little-endian length and the bytes. A row may end before its last columns: those were added later
and read as their default (or null).

**Schema**: `u8` version (1), `u16` revision, `u8` column count, per column (`u8` name length,
name, `u8` type, `u8` flags: 1 nullable, 2 default; then `u32` length and the default in row
encoding), `u8` primary-key column, `u8` index count, per index (`u8` name length, name, `u8`
flags: 1 descending, 2 building, `u8` column count, column positions).

Types: `bool` 1, `u8` 2, `u16` 3, `u32` 4, `u64` 5, `i32` 6, `i64` 7, `u256` 8, `string` 9,
`address` 10, `bytes` 11, `timestamp` 12 (ms, as u64).

The contract library and the SDK are checked against the same byte vectors.

## In a contract

```ts
import { Column, Index, Row, Table, Val } from '../lib/tables';

export function constructor(_: StaticArray<u8>): void {
  Table.define('orders', [
    Column.u64('id'), Column.address('owner'), Column.u256('price'), Column.string('status'),
  ], 'id', [
    Index.on('by_status_price', ['status', 'price']),
    Index.on('by_created', ['id'], true),
  ]).install();
}

export function placeOrder(args: StaticArray<u8>): void {
  const orders = Table.open('orders'); // the stored schema, with any later change
  orders.insert(new Row().u64(nextId()).address(Context.caller()).u256(price).string('open'));
}
```

`insert`, `update` (only changed index entries are rewritten), `upsert`, `delete(pk)`, `get(pk)`,
`count()`, and `findBy(index, values, limit)` for lookups inside a contract (a contract gets at
most 500 keys per call from the node). Each write changes the row and all its index entries in the
same call. Storage is paid from the contract's balance, like any write; RC-Tables charges the
caller and refunds the rest.

## Queries

```ts
import { PublicAPI } from '@massalabs/massa-web3';
import { RustCoreTables } from '@rustcore/tables';

const db = RustCoreTables.fromMassa(new PublicAPI('https://mainnet.massa.net/api/v2'), contract);
const orders = db.table('orders');

const page = await orders.where('status', '=', 'open').orderBy('price', 'desc').limit(20).run();
const next = await orders.where('status', '=', 'open').orderBy('price', 'desc').limit(20).after(page.cursor).run();
await orders.get(7n);
await orders.where('price', '>=', 10n).where('price', '<', 50n).count();
await orders.where('status', '=', 'open').explain(); // which index, what is filtered after
```

The planner picks the primary key or one index and turns into its key range: equalities on the
leading columns, then one range (`<`, `<=`, `>`, `>=`) or a text prefix (`startsWith`) on the next
column. Other conditions (`!=`, `in`, any `filter(fn)`, conditions on other columns) are checked on
the rows read. Numbers of calls, measured on the simulated node with 100 000 rows:

| Query | Calls |
|---|---|
| `get(pk)`, `count()` | 1 |
| equality, range or prefix on an index, sorted by it; each further page | 2 per page |
| `offset(n)` | + n ÷ 500 key pages |
| count with a filter the range answers | keys only, 1 per 500 |
| two filters on separate indexes | the more selective range, the other checked on its rows |
| an order the index cannot give | every match read, sorted in memory (the plan says so) |
| a condition on a column without index | the whole table: 1 key page per 500 rows and every row |

Cursors are only valid for the query that returned them. Reads use the final state by default
(`final: false` shows writes sooner).

## Changing a table

| Change | Effect | Then |
|---|---|---|
| `addColumn` (nullable, or with a default) | existing rows read the default at once | optionally `rewriteRows` to store it |
| `addIndex` on an empty table | ready at once | — |
| `addIndex` on a table with rows | building: maintained by every write, never read by queries | the migration tool builds it, then opens it |
| `dropIndex` | gone from the schema at once | the migration tool deletes its keys |

The migration tool pages through the table's keys on the node and sends bulk calls, up to 500
items each (100 by default):

```ts
import { migrate } from '@rustcore/tables';

await migrate(db, 'orders', async (fn, args) => {
  const op = await contract.call(fn, args, { coins: Mas.fromString('1') });
  await op.waitSpeculativeExecution();
}, { batchSize: 200, rewriteRows: true, onProgress: console.log });
```

`buildIndex` skips rows that already have their entry and is safe to repeat; `finishIndex` is
refused until a counter shows every row covered, so an index is never opened half built. A
migration cut short is resumed by running it again; `dryRun` counts the calls first. A contract
built on the library exposes these steps itself (with its own permissions) and passes their names
in `functions`.

Readers cache a schema for 30 s by default (`schemaTtlMs`): purge a dropped index's keys only after
that delay.

## Bulk updates

Changing data in many rows (after adding a column, a correction, a status change) is a batch tool
started by hand that sends contract calls, up to 500 rows each (100 by default): `updateMany`,
`insertMany`, `removeMany`. It first lists the primary keys the query matches, then reads those rows
again batch by batch, applies the change and sends only the rows that changed, so a change that
moves rows inside the index being read cannot skip or repeat one. Each batch is one transaction:
all its rows or none.

```ts
import { bulkUpdate, bulkInsert, bulkDelete } from '@rustcore/tables';

// Fill a new column from existing data.
await bulkUpdate(db.table('players').query(), (r) => ({ ...r, rank: r.points >= 5000n ? 1 : 0 }), send, { batchSize: 200 });
await bulkDelete(db.table('orders').where('status', '=', 'cancelled'), send);
```

## Command line

In `smart-contract/`, with `PRIVATE_KEY` in `.env` (and `NETWORK=mainnet` for mainnet):

```sh
npm run deploy:tables                                            # deploys RC-Tables
npm run tables -- status  --contract AS1… --table orders         # schema, rows, indexes still building
npm run tables -- query   --contract AS1… --table orders --where status=open --order price:desc --limit 20
npm run tables -- migrate --contract AS1… --table orders --batch 200 --rewrite --dry-run
npm run tables -- update  --contract AS1… --table orders --where status=open --where price<10 --set status=closed
npm run tables -- delete  --contract AS1… --table orders --where status=closed
```

`--where` takes `=`, `!=`, `<`, `<=`, `>`, `>=` and `^=` (starts with); `--coins` sets the MAS sent
with each call (default 1, the unused part is refunded); `--dry-run` only counts the calls.

## RC-Tables (generic contract)

Anyone creates a table by sending its schema (`createTable`) and owns it: owner and writers write
rows (`insert`, `update`, `upsert`, `remove`, and their `…Many` batches), the owner adds writers and changes the table, and
owner or writers run migrations. The SDK builds every argument (`tablesArgs`) and estimates the
storage of a row (`estimateInsertStorage`): 0.0001 MAS per byte plus 4 bytes per entry.

## Limits

- Key ≤ 255 bytes, value ≤ 10 MB, 500 keys per call
  ([network constants](https://docs.massa.net/docs/node/constants)).
- Storage 0.0001 MAS per byte, plus 4 bytes per entry, returned on delete
  ([storage costs](https://docs.massa.net/docs/learn/storage-costs)). Each index adds one entry per
  row.
- v1 changes: add a column, add or drop an index. No column removal or type change.
- Not tested on a live node yet: the cloud environment this was built in cannot reach massa.net.
  Before mainnet, run the SDK against RC-Tables on buildnet.
