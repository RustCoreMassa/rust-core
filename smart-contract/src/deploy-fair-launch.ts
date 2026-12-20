// Deploys the Fair Launch SC (bonding-curve memecoins that list themselves on Dusa) and checks it
// with read-only calls.
//
//   cp .env.example .env          # PRIVATE_KEY of the deployer (becomes the Fair Launch admin)
//   npm run deploy:fair-launch    # buildnet; NETWORK=mainnet npm run deploy:fair-launch for mainnet
//
// Every launch deploys RC-Meme (build/rc-meme.wasm, which the contract keeps: run `npm run build`
// and `npm run check:templates` first) and creates its Dusa pool at once. It checks symbols and
// holder discounts with the RustCore Launchpad of that network (LAUNCHPAD=<address>, default: the
// one the app uses). Dusa's addresses and bin steps come from the app's network config. Fees and
// the target come from .env (buildnet defaults below).
//
// Launch ids go on from the previous Fair Launch (PREVIOUS_FAIR_LAUNCH=<address>, default: the
// newest one in the app's network config; PREVIOUS_FAIR_LAUNCH=none for the first contract), which
// must take no new launch any more: paused, or a creation fee of at least 1 000 000 MAS (its
// sells and buys go on). The result is written to deployments/fair-launch-<network>.json (an
// existing file is never overwritten: move the old one to deployments/history/ first); then put
// the contract first in `fairLaunches` in src/app/core/network/networks.ts.
import 'dotenv/config';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import {
  Account,
  Args,
  JsonRpcProvider,
  Mas,
  SmartContract,
  StorageCost,
} from '@massalabs/massa-web3';
import { getScByteCode } from './utils';
import { NETWORKS } from '../../src/app/core/network/networks';
import { FairConfig, readFairConfig, writeFairConfig } from '../../src/app/core/fairlaunch/records';
import { newestMemeTemplate } from '../../src/app/core/launchpad/templates';

const network = process.env['NETWORK'] === 'mainnet' ? 'mainnet' : 'buildnet';
const mas = (name: string, fallback: string) => Mas.fromString(process.env[name] ?? fallback);
const net = NETWORKS[network];
const dusa = net.dusa;
if (!dusa) throw new Error(`Dusa is not configured for ${network}`);
const launchpad = process.env['LAUNCHPAD'] ?? net.launchpadAddress;
if (!launchpad) throw new Error(`No Launchpad on ${network}: set LAUNCHPAD=<address>`);

const config: FairConfig = {
  // Less the Launchpad's holder discount (30 % for Core Keepers on mainnet), asked at creation.
  creationFee: mas('FAIR_CREATION_FEE_MAS', network === 'mainnet' ? '50' : '1'),
  tradeFeeBps: Number(process.env['FAIR_TRADE_FEE_BPS'] ?? '100'),
  graduationFeeBps: Number(process.env['FAIR_GRADUATION_FEE_BPS'] ?? '200'),
  // Small on buildnet so a whole curve can be tried with test MAS (the contract's minimum is
  // 100), but at least 200: a 980 M-gas deferred call costs ~9.85 MAS and is booked only up to 5 %
  // of the MAS raised, so below ~197 MAS the curve never graduates by itself.
  targetMas: mas('FAIR_TARGET_MAS', network === 'mainnet' ? '100000' : '200'),
  deployDeposit: mas('FAIR_DEPLOY_DEPOSIT_MAS', '0.1'),
  launchpad,
  dusaRouter: dusa.router,
  dusaFactory: dusa.factory,
  wmas: dusa.wmas,
  binSteps: [...dusa.binSteps].reverse(), // widest bins first: the steadiest new pools
  // 0 turns the self-graduation (deferred call) off; anyone can still graduate by hand.
  // graduate used 872.6 M gas on buildnet (2026-11-16); a deferred call takes just under 1 B.
  // 980 M costs ~9.85 MAS to book.
  autoGraduateGas: BigInt(process.env['FAIR_AUTO_GRADUATE_GAS'] ?? '980000000'),
  paused: false,
  // The least time a curve trades before it may sell out and move to Dusa (until then it keeps
  // its last unit): no instant sell-out by one buyer. Short on buildnet, for the e2e.
  minCurveMs:
    BigInt(process.env['FAIR_MIN_CURVE_MINUTES'] ?? (network === 'mainnet' ? '1440' : '10')) *
    60_000n,
};

const file = `deployments/fair-launch-${network}.json`;
if (existsSync(file)) throw new Error(`${file} exists: move it to deployments/history/ first.`);

// The token every launch gets: the newest RC-Meme the app knows, nothing else.
const tokenCode = getScByteCode('build', 'rc-meme.wasm');
const tokenHash = createHash('sha256').update(tokenCode).digest('hex');
if (tokenHash !== newestMemeTemplate().hash)
  throw new Error(`build/rc-meme.wasm (${tokenHash}) is not the newest RC-Meme the app knows`);

const account = await Account.fromEnv();
const provider =
  network === 'mainnet' ? JsonRpcProvider.mainnet(account) : JsonRpcProvider.buildnet(account);
const admin = account.address.toString();
console.log(`Network ${network}, admin ${admin}, Launchpad ${launchpad}`);
console.log(`Balance before: ${Mas.toString(await provider.balance(false))} MAS`);

// The previous contract: its last id is ours − 1, and it must take no new launch any more, or
// two launches could get the same id.
const previousEnv = process.env['PREVIOUS_FAIR_LAUNCH'];
const previous = previousEnv === 'none' ? '' : (previousEnv ?? net.fairLaunches[0]?.address ?? '');
let firstId = 1n;
if (previous) {
  const read = async (func: string) => {
    const r = await provider.readSC({ target: previous, func, parameter: new Args() });
    if (r.info.error) throw new Error(`${previous}.${func}: ${r.info.error}`);
    return r.value;
  };
  const old = readFairConfig(new Args(await read('config')));
  if (!old.paused && old.creationFee < Mas.fromString('1000000'))
    throw new Error(
      `The previous Fair Launch ${previous} still takes launches: raise its creation fee to ` +
        'at least 1 000 000 MAS (or pause it) first.',
    );
  firstId = new Args(await read('count')).nextU64() + 1n;
  console.log(`Previous Fair Launch ${previous}: launches up to #${firstId - 1n}, closed ✓`);
}

const code = getScByteCode('build', 'fair-launch.wasm');
console.log(`Deploying fair-launch.wasm (${code.length} bytes), first launch id ${firstId}…`);
const args = writeFairConfig(new Args(), config)
  .addUint8Array(tokenCode)
  .addU64(firstId)
  .addString(previous);
const contract = await SmartContract.deploy(provider, code, args, {
  // Constructor storage: the token code and its hash, the config, admin and counters.
  coins: StorageCost.datastoreEntry('code', tokenCode) + Mas.fromString('0.2'),
  waitFinalExecution: true,
});
console.log(`Fair Launch deployed at ${contract.address}`);

// Read back what is on-chain.
const onChain = readFairConfig(new Args((await contract.read('config')).value));
if (onChain.targetMas !== config.targetMas || onChain.launchpad !== launchpad)
  throw new Error('The config on-chain differs from the one sent');
const adminOnChain = new TextDecoder().decode((await contract.read('admin')).value);
if (adminOnChain !== admin) throw new Error(`Admin on-chain is ${adminOnChain}`);
const version = new TextDecoder().decode((await contract.read('version')).value);
const template = new Args((await contract.read('tokenTemplate')).value);
const [templateName, templateVersion] = [template.nextString(), template.nextU32()];
const hashOnChain = Buffer.from(template.nextUint8Array()).toString('hex');
if (hashOnChain !== tokenHash) throw new Error(`Token code hash on-chain is ${hashOnChain}`);
const firstOnChain = new Args((await contract.read('firstId')).value).nextU64();
const count = new Args((await contract.read('count')).value).nextU64();
if (firstOnChain !== firstId || count !== firstId - 1n)
  throw new Error(`firstId ${firstOnChain}, count ${count} on-chain`);
console.log(
  `Version ${version}, admin ✓, config ✓, ${templateName} v${templateVersion} ✓, ids from #${firstId} ✓`,
);

mkdirSync('deployments', { recursive: true });
writeFileSync(
  file,
  JSON.stringify(
    {
      network,
      address: contract.address,
      version,
      admin,
      deployedAt: new Date().toISOString(),
      bytes: code.length,
      firstId: Number(firstId),
      previous: previous || null,
      tokenTemplate: { name: templateName, version: Number(templateVersion), sha256: tokenHash },
      config: {
        ...config,
        creationFee: Mas.toString(config.creationFee),
        targetMas: Mas.toString(config.targetMas),
        deployDeposit: Mas.toString(config.deployDeposit),
        autoGraduateGas: config.autoGraduateGas.toString(),
        minCurveMs: undefined,
        minCurveMinutes: Number(config.minCurveMs / 60_000n),
      },
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `Saved ${file}. Now put { address: '${contract.address}', firstId: ${firstId}n, version: ` +
    `'${version}' } first in fairLaunches (src/app/core/network/networks.ts).`,
);
