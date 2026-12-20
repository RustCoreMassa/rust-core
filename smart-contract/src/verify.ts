// Checks that the contracts on-chain are exactly the ones this source builds: the Launchpad's
// bytecode and the templates it launches from, then the Fair Launch contract and its token code
// when it is this source's version. Read-only — no key, no MAS.
//   npm run verify                    # buildnet
//   NETWORK=mainnet npm run verify    # once deployed there
// Reads deployments/<network>.json and deployments/fair-launch-<network>.json for the addresses;
// compares sha256 of build/*.wasm with the bytecode on-chain (getAddressesBytecode), with the
// Launchpad's `template(kind)` hashes and with the Fair Launch's `tokenTemplate` hash.
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { Args, JsonRpcPublicProvider } from '@massalabs/massa-web3';
import { deploymentFile, getScByteCode } from './utils';

const network = process.env['NETWORK'] === 'mainnet' ? 'mainnet' : 'buildnet';
const file = deploymentFile(network);
if (!existsSync(file)) throw new Error(`No ${file}: the Launchpad isn't deployed on ${network}.`);
const address: string = JSON.parse(readFileSync(file, 'utf8')).address;
const provider =
  network === 'mainnet' ? JsonRpcPublicProvider.mainnet() : JsonRpcPublicProvider.buildnet();
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

let failures = 0;
function check(label: string, onChain: string, built: string): void {
  const ok = onChain === built;
  console.log(`${ok ? '✓' : '✗'} ${label}\n    on-chain ${onChain}\n    built    ${built}`);
  if (!ok) failures++;
}

console.log(`Launchpad ${address} on ${network}`);
const code = await provider.client.getAddressesBytecode({ address, is_final: true });
check('Launchpad bytecode', sha256(code), sha256(getScByteCode('build', 'launchpad.wasm')));

for (const [kind, wasm] of [
  [0, 'rc-token.wasm'],
  [1, 'rc-collection.wasm'],
] as const) {
  const result = await provider.readSC({
    target: address,
    func: 'template',
    parameter: new Args().addU8(BigInt(kind)),
  });
  if (result.info.error) throw new Error(result.info.error);
  const args = new Args(result.value);
  const version = Number(args.nextU32());
  const hash = Buffer.from(args.nextUint8Array()).toString('hex');
  check(`${wasm} (template v${version})`, hash, sha256(getScByteCode('build', wasm)));
}

// The Fair Launch contract taking the launches, when this source builds its version: an older
// one keeps trading its own launches and isn't rebuilt from here.
const fairFile = `deployments/fair-launch-${network}.json`;
if (existsSync(fairFile)) {
  const fair: string = JSON.parse(readFileSync(fairFile, 'utf8')).address;
  const read = async (func: string) => {
    const result = await provider.readSC({ target: fair, func, parameter: new Args() });
    if (result.info.error) throw new Error(result.info.error);
    return result.value;
  };
  const source = readFileSync('assembly/contracts/fair-launch.ts', 'utf8');
  const built = /export const VERSION = '([^']+)'/.exec(source)?.[1];
  const version = new TextDecoder().decode(await read('version'));
  console.log(`Fair Launch ${fair} on ${network}`);
  if (version !== built) {
    console.log(`  v${version}: this source builds v${built}, not compared`);
  } else {
    const fairCode = await provider.client.getAddressesBytecode({ address: fair, is_final: true });
    check(
      `Fair Launch v${version} bytecode`,
      sha256(fairCode),
      sha256(getScByteCode('build', 'fair-launch.wasm')),
    );
    const template = new Args(await read('tokenTemplate'));
    const name = template.nextString();
    const templateVersion = Number(template.nextU32());
    const hash = Buffer.from(template.nextUint8Array()).toString('hex');
    check(
      `rc-meme.wasm (${name} v${templateVersion})`,
      hash,
      sha256(getScByteCode('build', 'rc-meme.wasm')),
    );
  }
}

console.log(failures ? `${failures} mismatch(es)` : 'All contracts match this source');
process.exit(failures ? 1 : 0);
