// RustCore Tables from the command line: deploy RC-Tables, look at a table, run its migrations and
// bulk updates. Every change is a batch of contract calls signed with PRIVATE_KEY (.env), started
// by hand (docs/TABLES.md).
//
//   npm run tables -- deploy                                       deploys RC-Tables (builds first)
//   npm run tables -- status   --contract AS1… --table orders
//   npm run tables -- query    --contract AS1… --table orders --where status=open --order price:desc --limit 20
//   npm run tables -- migrate  --contract AS1… --table orders [--rewrite] [--batch 100] [--dry-run]
//   npm run tables -- update   --contract AS1… --table orders --where status=open --set status=closed [--batch 100] [--dry-run]
//   npm run tables -- delete   --contract AS1… --table orders --where status=closed [--batch 100] [--dry-run]
//
// NETWORK=mainnet for mainnet (default buildnet). --coins <MAS> sent with each call (default 1;
// the contract keeps only the storage it used and refunds the rest).
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { Account, JsonRpcProvider, Mas, OperationStatus, SmartContract } from '@massalabs/massa-web3';
import { getScByteCode } from './utils';
import {
  Column,
  Op,
  Query,
  RustCoreTables,
  Value,
  bulkDelete,
  bulkUpdate,
  migrate,
} from '../../tables-sdk/src/index';

const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: {
    contract: { type: 'string' },
    table: { type: 'string' },
    where: { type: 'string', multiple: true },
    set: { type: 'string', multiple: true },
    order: { type: 'string' },
    limit: { type: 'string' },
    batch: { type: 'string' },
    coins: { type: 'string' },
    rewrite: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  },
});

const command = positionals[0];
const network = process.env['NETWORK'] === 'mainnet' ? 'mainnet' : 'buildnet';
const KNOWN = ['deploy', 'status', 'query', 'migrate', 'update', 'delete'];
if (!KNOWN.includes(command ?? '')) {
  console.log('Usage: npm run tables -- <deploy|status|query|migrate|update|delete> [options] (see src/tables.ts)');
  process.exit(command ? 1 : 0);
}
const account = await Account.fromEnv();
const provider = network === 'mainnet' ? JsonRpcProvider.mainnet(account) : JsonRpcProvider.buildnet(account);

function need(name: 'contract' | 'table'): string {
  const v = opt[name];
  if (!v) throw new Error(`--${name} is required`);
  return v;
}

/** A CLI value for a column: integers above 32 bits as bigint, `null`, `true` / `false`. */
function parseValue(col: Column, raw: string): Value {
  if (raw === 'null') return null;
  switch (col.type) {
    case 'bool':
      return raw === 'true';
    case 'u8':
    case 'u16':
    case 'u32':
    case 'i32':
      return Number(raw);
    case 'u64':
    case 'i64':
    case 'u256':
      return BigInt(raw);
    case 'timestamp':
      return /^\d+$/.test(raw) ? BigInt(raw) : BigInt(Date.parse(raw));
    case 'bytes':
      return Uint8Array.from(Buffer.from(raw.replace(/^0x/, ''), 'hex'));
    default:
      return raw;
  }
}

const OPS: Op[] = ['>=', '<=', '!=', '=', '>', '<'];

async function buildQuery(db: RustCoreTables): Promise<Query> {
  const table = db.table(need('table'));
  const schema = await table.schema();
  let q = table.query();
  for (const w of opt.where ?? []) {
    const m = /^([a-z0-9_]+)(\^=|>=|<=|!=|=|>|<)(.*)$/.exec(w);
    if (!m) throw new Error(`Cannot read --where ${w} (column=value, >=, <=, !=, >, <, ^= for "starts with")`);
    const [, column, op, raw] = m;
    const col = schema.column(column);
    q = op === '^=' ? q.where(column, 'startsWith', raw) : q.where(column, OPS.find((o) => o === op)!, parseValue(col, raw));
  }
  if (opt.order) {
    const [column, dir] = opt.order.split(':');
    q = q.orderBy(column, dir === 'desc' ? 'desc' : 'asc');
  }
  return q;
}

function sender(contract: string) {
  const sc = new SmartContract(provider, contract);
  const coins = Mas.fromString(opt.coins ?? '1');
  return async (fn: string, args: Uint8Array) => {
    const op = await sc.call(fn, args, { coins });
    const status = await op.waitSpeculativeExecution();
    if (status !== OperationStatus.SpeculativeSuccess && status !== OperationStatus.Success) {
      console.error(await op.getSpeculativeEvents());
      throw new Error(`${fn} failed (${OperationStatus[status]}), operation ${op.id}`);
    }
  };
}

const show = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));
const batchSize = opt.batch ? Number(opt.batch) : undefined;
const dryRun = opt['dry-run'] ?? false;

switch (command) {
  case 'deploy': {
    const code = getScByteCode('build', 'rc-tables.wasm');
    const contract = await SmartContract.deploy(provider, code, new Uint8Array(), {
      coins: Mas.fromString('0.01'),
      waitFinalExecution: true,
    });
    console.log(`RC-Tables deployed on ${network} at ${contract.address}`);
    break;
  }
  case 'status': {
    const db = RustCoreTables.fromMassa(provider.client, need('contract'), { schemaTtlMs: 0 });
    const table = db.table(need('table'));
    const schema = await table.schema();
    console.log(`${schema.name}, revision ${schema.revision}, ${await table.count()} rows`);
    for (const c of schema.columns) {
      console.log(`  column ${c.name} ${c.type}${c.nullable ? ' null' : ''}${c.name === schema.primaryKey.name ? ' (primary key)' : ''}`);
    }
    for (const i of schema.indexes) {
      console.log(`  index ${i.name} (${i.columns.map((c) => c.name).join(', ')})${i.desc ? ' desc' : ''}${i.building ? ' BUILDING: run migrate' : ''}`);
    }
    break;
  }
  case 'query': {
    const db = RustCoreTables.fromMassa(provider.client, need('contract'));
    const page = await (await buildQuery(db)).limit(Number(opt.limit ?? '20')).run();
    console.log(`plan: ${page.plan.summary}`);
    for (const row of page.rows) console.log(show(row));
    if (page.cursor) console.log(`more: cursor ${page.cursor}`);
    break;
  }
  case 'migrate': {
    const contract = need('contract');
    const db = RustCoreTables.fromMassa(provider.client, contract, { schemaTtlMs: 0 });
    const report = await migrate(db, need('table'), sender(contract), {
      batchSize,
      dryRun,
      rewriteRows: opt.rewrite ?? false,
      onProgress: (e) => console.log(show(e)),
    });
    console.log(`${dryRun ? 'would send' : 'sent'} ${report.calls} calls`, show(report));
    break;
  }
  case 'update': {
    const contract = need('contract');
    const db = RustCoreTables.fromMassa(provider.client, contract, { schemaTtlMs: 0 });
    const query = await buildQuery(db);
    const schema = await query.table.schema();
    const sets = (opt.set ?? []).map((s) => {
      const i = s.indexOf('=');
      if (i < 1) throw new Error(`Cannot read --set ${s} (column=value)`);
      const col = schema.column(s.slice(0, i));
      if (col.name === schema.primaryKey.name) throw new Error('The primary key cannot be updated');
      return [col.name, parseValue(col, s.slice(i + 1))] as const;
    });
    if (sets.length === 0) throw new Error('Nothing to --set');
    const report = await bulkUpdate(query, (row) => ({ ...row, ...Object.fromEntries(sets) }), sender(contract), {
      batchSize,
      dryRun,
      onProgress: (e) => console.log(show(e)),
    });
    console.log(`${report.matched} rows matched, ${report.changed} ${dryRun ? 'would change' : 'changed'} in ${report.calls} calls`);
    break;
  }
  case 'delete': {
    const contract = need('contract');
    const db = RustCoreTables.fromMassa(provider.client, contract, { schemaTtlMs: 0 });
    if (!opt.where?.length) throw new Error('delete needs at least one --where');
    const report = await bulkDelete(await buildQuery(db), sender(contract), {
      batchSize,
      dryRun,
      onProgress: (e) => console.log(show(e)),
    });
    console.log(`${report.matched} rows ${dryRun ? 'would be deleted' : 'deleted'} in ${report.calls} calls`);
    break;
  }
}
