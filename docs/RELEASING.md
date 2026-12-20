# Releasing RustCore

How versions are published, how anyone can verify a build and the contracts on-chain, how the
contracts are deployed and upgraded, and how the app is deployed to DeWeb. For day-to-day
development, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Versioning

One release number, following [Semantic Versioning](https://semver.org) (major for breaking
changes, minor for new features, patch for fixes), names the app and the contracts package
together. The Launchpad's on-chain version moves only when its code changes:

| What | Where | Released by |
|---|---|---|
| The release (app + contracts package) | `package.json` and `smart-contract/package.json`, always equal | a Git tag `vX.Y.Z` → a GitHub Release |
| The Launchpad contract | `VERSION` in `smart-contract/assembly/contracts/launchpad.ts`, returned on-chain by `version` | a deployment (`deployments/<network>.json`), or an upgrade through the 72 h timelock |

`VERSION` is compiled into the bytecode, so it changes only in a release that changes the
contract's code, and then takes that release's number. A release without contract changes keeps
the previous `VERSION`: its contracts build to the same bytecode as the one on-chain (so
`npm run verify` still passes) and need no upgrade.

The templates have their own versions (`rc-token` v1, `rc-collection` v1, …): a new one is
added on-chain with `setTemplate` and never replaces the code of contracts already launched.

Every app version has a section in [CHANGELOG.md](../CHANGELOG.md)
([Keep a Changelog](https://keepachangelog.com) format) that names the Launchpad contract
version it works with.

## The order of a release

Everything users get comes from one tagged commit, in this order:

1. **Tag the release** (below). GitHub Actions builds the app and the contracts from that
   commit, in public, and publishes them with their checksums.
2. **Deploy or upgrade the contract** only from that same commit: check out the tag, build the
   contracts and compare their sha256 with the release's `SHA256SUMS-contracts` before sending
   anything ([Deploying the contracts](#deploying-the-contracts)). After it, `npm run verify`
   checks the chain against the source.
3. **Publish the app on DeWeb** from the release's zip, checked against `SHA256SUMS`
   ([Deploying to DeWeb](#deploying-to-deweb)).

Anyone can then follow the chain: public source → release → contract on-chain → site.

(v1.0.0 was the exception: its contract was deployed from the commit that was then tagged; the
release's `SHA256SUMS-contracts` was checked against the chain afterwards and matches.)

## Publishing a release

1. Bump the version of both packages: `npm version 1.1.0 --no-git-tag-version`, the same in
   `smart-contract/` — and `VERSION` in `launchpad.ts` only if the contract's code changed.
2. In `CHANGELOG.md`, rename the `## [Unreleased]` section (where changes collect between
   releases) to `## [1.1.0] — <date>` and add its link at the bottom. Check that the home page's
   milestones and roadmap (`src/app/features/home/home-content.ts`) say what this release ships.
3. Commit, then push a matching tag:

```bash
git tag v1.1.0
git push origin master v1.1.0
```

Pushing the tag starts the [release workflow](../.github/workflows/release.yml) on GitHub
Actions. It builds from exactly the tagged commit, in public, and:

- refuses a tag that doesn't match `package.json`, has no changelog section, was already
  released, or isn't higher than the latest release — a version can only move forward;
- refuses a `smart-contract/package.json` version that differs from the release, and a
  `VERSION` in `launchpad.ts` higher than the release;
- runs the app's tests, then builds for production and boots that build in a simulated browser
  — if a test fails or the app doesn't render, nothing is published;
- builds the contracts, runs their tests, and refuses templates whose hash isn't the one the app
  launches from (`KNOWN_TEMPLATES` in `src/app/core/launchpad/templates.ts`);
- publishes a [GitHub Release](https://github.com/RustCoreMassa/rust-core/releases)
  with the changelog notes, the app as `rust-core-vX.Y.Z.zip` with `SHA256SUMS`, and
  the compiled contracts (`launchpad.wasm`, `rc-token.wasm`, `rc-collection.wasm`,
  `fair-launch.wasm`, `rc-meme.wasm`) as
  `rust-core-contracts-vX.Y.Z.zip` with `SHA256SUMS-contracts`.

All the checks, tests and builds run in a `build` job whose token can only read: no npm
dependency or script ever runs next to a token that can write. A separate `publish` job gets only
the packaged files (checked against the digest the build job recorded), with no checkout and no
npm, and is the only one allowed to create the release.

Every pull request, and every push to `master`, runs the same tests and builds in the
[CI workflow](../.github/workflows/ci.yml), which publishes nothing.

A version bump without a tag publishes nothing. A release never deploys a contract: deploys and
upgrades are separate, deliberate steps (below).

## Verifying a build

### The app

Anyone can check that a release is exactly what the source code says. Check out the release tag,
build it with the Node.js version from [`.nvmrc`](../.nvmrc) and compare the checksums with the
release's `SHA256SUMS`:

```bash
git checkout v1.0.1
npm ci
npm run build
cd dist/rust-core/browser
find . -type f | sort | xargs shasum -a 256
```

With the same Node.js version (dependencies are pinned by `package-lock.json`) the build is
reproducible: every file matches.

### The contracts on-chain

The contracts can be checked against the chain itself, without trusting the release or this
app — read-only, no key and no MAS needed:

```bash
cd smart-contract
npm ci
npm run verify                    # buildnet; NETWORK=mainnet npm run verify for mainnet
```

It builds the contracts from the source you checked out, then compares the sha256 of
`launchpad.wasm` with the Launchpad's bytecode on-chain, and the sha256 of `rc-token.wasm` and
`rc-collection.wasm` with the template hashes the Launchpad launches from. Every line must say
`✓`. The same hashes are in the release's `SHA256SUMS-contracts`.

A launched token or collection can be checked the same way: its page shows **Original code**
when its bytecode still matches the template it was launched from, and **Download original
code** gives its source, which rebuilds to that bytecode (instructions in the zip's README).

## Deploying the contracts

`npm run deploy` (in `smart-contract/`) builds the contracts, deploys the Launchpad with the
fees from `.env` (`.env.example` lists them), uploads both templates as v1, reads them back and
checks their hashes, then writes `deployments/<network>.json` (address, version, admin, fees,
template hashes). Before spending anything, it refuses templates that aren't the newest the
app knows.

The deploying account becomes the **admin**: on mainnet, use an account kept only for this,
never a day-to-day wallet. Deploying costs about 23 MAS (the Launchpad's and the templates'
storage).

### Buildnet

1. `DEPLOYMENT=buildnet-<version> npm run deploy` writes `deployments/buildnet-<version>.json`
   (an existing file is never overwritten; without `DEPLOYMENT` it writes
   `deployments/buildnet.json`: move the old one to `deployments/history/` first).
2. Put the new address in `NETWORKS.buildnet.launchpadAddress`
   (`src/app/core/network/networks.ts`).
3. With the same `DEPLOYMENT`, run `npm run verify` and the e2e scripts **one at a time** (they
   measure the account's balance and the fees collected): `npx tsx src/e2e.ts`,
   `e2e-collections`, `e2e-marketplace`, `e2e-presale`, `e2e-presale-extras`, `e2e-tokenomics`,
   `e2e-admin`, `e2e-removal`, `e2e-discount`, `e2e-dusa`. The whole set costs ≈ 200 test MAS.

A fresh buildnet deployment starts with an empty registry; that's fine for the test network.

**Fair Launch.** Raise the previous contract's launch fee out of reach (see "Fair Launch on
mainnet"), then `npm run deploy:fair-launch` writes `deployments/fair-launch-buildnet.json`
(move the old one to `deployments/history/` first); put the printed entry first in
`NETWORKS.buildnet.fairLaunches`, then run `npx tsx src/e2e-fair-launch.ts` (about the target +
25 MAS, ~15 minutes with the 10-minute least time on the curve) and, for a release
that changes the contract, the load test `TRADES=1000 WALLETS=30 npx tsx
src/stress-fair-launch.ts` (~35 minutes). See [FAIR_LAUNCH.md](FAIR_LAUNCH.md).

### Mainnet

0. Check out the release tag, `npm ci`, `npm run build`, and compare
   `shasum -a 256 build/*.wasm` with the release's `SHA256SUMS-contracts`.
1. Set the mainnet fees in `.env` (`TOKEN_FEE_MAS`, `COLLECTION_FEE_MAS`, `IMPORT_FEE_MAS`,
   `PRESALE_FEE_BPS` — at most 1000 —, `MARKET_FEE_BPS` — at most 500 — and
   `DEPLOY_DEPOSIT_MAS`) and the admin account's `PRIVATE_KEY`.
2. `NETWORK=mainnet npm run deploy` — the only transaction sent for real; everything else was
   checked on buildnet first.
3. `NETWORK=mainnet npm run verify`.
4. Put the address in `NETWORKS.mainnet.launchpadAddress` and commit
   `deployments/mainnet.json`; the app release that carries the address goes out next.

### Fair Launch on mainnet

The Fair Launch contract has no upgrade function: a new version is a new deployment, and the
launches already made stay on the old one (its trading and graduation keep working). Launch ids
go on from one contract to the next (docs/FAIR_LAUNCH.md, "Versions").

0. Build from the commit you will tag (`npm run build && npm run check:templates`), and after
   the tag compare `fair-launch.wasm` and `rc-meme.wasm` with `SHA256SUMS-contracts`: the commit
   that adds the address changes no contract source.
1. Stop new launches on the previous contract: on `/admin`, in its card's settings, raise the
   launch fee to **1 000 000 000 MAS** (not more: the contract measures payments in a signed
   64-bit number, which a fee above ~9 200 000 000 MAS would overflow). Pausing it would stop its
   buys too. The deploy refuses while the previous contract still takes launches.
2. In `.env`, the admin account's `PRIVATE_KEY` and, if they differ from the defaults, the
   `FAIR_*` values: the defaults for mainnet are a 50 MAS launch fee, 1% on trades, 2% at
   graduation, a 100 000 MAS target, 24 hours on the curve at least and 980 M gas for the
   self-graduation (user decisions of 2026-11-16). `PREVIOUS_FAIR_LAUNCH` defaults to the newest
   contract in `networks.ts`.
3. Move the previous `deployments/fair-launch-mainnet.json` to `deployments/history/`, then
   `NETWORK=mainnet npm run deploy:fair-launch`: it deploys with RC-Meme's code, the first id
   after the previous contract's last and that contract's address, checks them on-chain and
   writes `deployments/fair-launch-mainnet.json`.
4. Put the printed entry first in `NETWORKS.mainnet.fairLaunches`, and the address with its
   `first_id` first in the RustCore API's `massa.fair_launches` (`config/mainnet.toml`, or a
   `RUSTCORE_CONFIG` file on the server); the app release that carries it goes out next.
   `NETWORK=mainnet npm run verify` compares the contract and its token code with the build. The
   settings can change later from the Fair Launch section of `/admin`.

### Upgrading the Launchpad

On mainnet the registry, the listings and the escrowed MAS live in the Launchpad's storage, so
the contract is upgraded in place rather than redeployed:

1. Build the new code and check it on buildnet first (fresh deployment + e2e).
2. On the Admin page, **Propose** the new `launchpad.wasm` (or `npm run upgrade -- propose` in
   `smart-contract/`, with the admin's key in `.env`): its sha256 is recorded on-chain, and every
   page of the app tells everyone when it can run — 72 hours later. The script also saves a
   snapshot of the whole datastore in `deployments/upgrades/<network>-<version>.json`.
   `propose` refuses while another upgrade is pending: withdraw it first with **Cancel** on the
   Admin page or `npm run upgrade -- cancel` (the new proposal waits the full 72 hours again).
3. Right before running it, `npm run upgrade -- snapshot` retakes the snapshot.
4. After 72 hours, **Run the upgrade** with the same file (or `npm run upgrade -- execute`, which
   then checks that no storage entry was lost and updates `deployments/<network>.json`); the
   contract checks its hash. The admin pays the storage of the new code.

The new code must read every record the old one wrote: storage keys and record layouts can only
grow at the end (new fields read with a default), never change meaning. If that's not possible,
it's a new deployment and a migration plan, discussed in an issue first.

### Adding a template version

1. Change the template, then freeze its source as `public/templates/<template>/v<N>/` (with a
   pinned `package.json`) and check it rebuilds to the same bytecode.
2. Add the folder to `TEMPLATE_FILES` (`src/app/core/launchpad/original-code.ts`) and its hash
   to `KNOWN_TEMPLATES` (`src/app/core/launchpad/templates.ts`).
3. Release the app, then upload the `.wasm` on the Admin page (**Templates**) of every
   Launchpad (mainnet and buildnet). New launches use the newest version; the app refuses
   launches while the on-chain template isn't the newest one it knows, so do it in this order.
   Until then `npm run verify` shows the on-chain template as a mismatch.

A Launchpad numbers its templates in upload order (a fresh deployment gets the newest source
versions as its v1), so the app links a template to its source by hash, never by that number.

## Deploying to DeWeb

RustCore is hosted on [DeWeb](https://docs.massa.net/docs/deweb/home), Massa's
decentralized web, as **`rustcore.massa`** (Massa's official gateway:
https://rustcore.massa.network). Each release replaces the site's files there. What gets uploaded is the **folder** with
the built app — `index.html` at its root plus the scripts, styles, assets and template sources
next to it.

A GitHub Release can only hold files, so the release carries that folder as
`rust-core-vX.Y.Z.zip`. Unzip it and upload the resulting folder; it's identical to
`dist/rust-core/browser` from a local `npm run build`. (Releases up to v1.8.2 were named
`rust-core-launchpad-vX.Y.Z.zip`.)

Before uploading, check every file against the release's `SHA256SUMS`, from inside the folder:

```bash
unzip rust-core-v1.9.0.zip -d rust-core-v1.9.0
cd rust-core-v1.9.0
shasum -a 256 -c ../SHA256SUMS --ignore-missing   # Linux: sha256sum -c ../SHA256SUMS --ignore-missing
```

Every line must say `OK` (`--ignore-missing` only skips the zip's own line, since the zip isn't
inside the folder). Then upload this folder to the site.

After uploading, open the site, check that the home page loads with its live figures (Core
Keepers, the fees), that **Tokens** lists the latest launches, and connect a wallet.

Comparing the live site with `SHA256SUMS` through a gateway: every file matches except
`index.html`, because gateways inject their own "hosted on chain" label (a style, a small box and
a script) into it when they serve it. The rest of `index.html` is unchanged.

Nothing in the app needs changing for DeWeb:

- **Links to any page work**, including on reload: when a path like `/collections/AS1…` isn't a
  file, the DeWeb server falls back to `index.html` (its built-in single-page-app support), and
  the app's router takes it from there.
- The app talks to the Massa RPC directly, so it doesn't depend on which gateway it was loaded
  from.
