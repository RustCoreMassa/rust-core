# Fair Launch — how it works

Fair Launch lets anyone launch a memecoin in one transaction, with no capital. Everyone buys on
the same bonding curve, the price rises with each buy. When the curve sells out, the contract
moves the token to Dusa by itself and locks the pool's liquidity for good. No presale, no team
allocation, no owner.

| | |
|---|---|
| Contract | `smart-contract/assembly/contracts/fair-launch.ts` (**v1.1.0**), separate from the Launchpad; its token template `assembly/contracts/rc-meme.ts` (RC-Meme v1, source frozen in `public/templates/rc-meme/v1`) |
| Mainnet | v1.0.0 at `AS12PwFGZtxWWa2KGPPdSoGeYMSNkG74NsuFb3SAdz3U52L1twTp3` (2026-11-17, `deployments/fair-launch-mainnet.json`): launches #1 and #2, which keep trading there. v1.1.0 takes the next launches once deployed. Settings: 50 MAS launch fee, 1 % on trades, 2 % at graduation, 100 000 MAS target, 24 h on the curve at least |
| Libraries | `assembly/lib/fairlaunch/curve.ts` (math), `assembly/lib/fairlaunch/records.ts` (records) |
| Tests | `assembly/__tests__/curve.spec.ts`, `assembly/__tests__/fair-launch.spec.ts`, `assembly/__tests__/rc-meme.spec.ts` |
| App | `src/app/core/fairlaunch/` (records mirror, curve mirror, reader, `contracts.ts`: which contract holds a launch), `src/app/features/fair-launch/` (pages `/launch`, `/launch/new`, `/launch/:id`) |
| Deploy | `npm run deploy:fair-launch` in `smart-contract/` → `deployments/fair-launch-<network>.json`; then a new first entry in `fairLaunches` in `src/app/core/network/networks.ts` (see "Versions") |

The contract has **no upgrade function**: its code can never change. It has no power over the
tokens it launches either (see "The token").

## Versions

A fix needs a new contract. The newest takes the new launches; an older one keeps trading,
graduating and serving the launches it already holds, and its admin raises its launch fee out of
reach so nothing new lands there (pausing would stop its buys too).

| Version | Launches | What changed |
|---|---|---|
| v1.0.0 | mainnet #1–#2 | — |
| v1.1.0 | from the next id on | Its own token template, RC-Meme, kept from its deployment; the Dusa pool is created with the launch and the token goes only to wallets until the graduation, so nobody can block the graduation with a pool made in advance (audit of 2026-12-12, FL-1); a sold-out launch not on Dusa 7 days later reopens to sells; the Launchpad and Dusa addresses can't change; a lock on buys and sells |

**Ids go on from one contract to the next.** v1.1.0 is deployed with `firstId` = the previous
contract's `count` + 1 and with that contract's address (`previous`), whose symbols stay taken.
An id names one launch across all of them: it belongs to the newest contract whose `firstId` is
at most that id. The app lists every contract in `fairLaunches` (`networks.ts`, newest first,
with each one's `firstId` and version), and so does the RustCore API (`massa.fair_launches`).
`npm run deploy:fair-launch` refuses to deploy while the previous contract still takes launches
(not paused and a launch fee below 1 000 000 MAS).

## Life of a launch

```
createLaunch ──► TRADING ──(the buy that sells out the curve)──► COMPLETE ──(graduate)──► GRADUATED
                 buy / sell                                       deferred call booked     trading on Dusa
```

| State | Value | What works |
|---|---|---|
| `TRADING` | 0 | `buy`, `sell` |
| `COMPLETE` | 1 | `graduate` only (no buy, no sell); on v1.1.0, 7 days after the sell-out with no graduation, `sell` too: the first sell takes the launch back to `TRADING` (see "The way out") |
| `GRADUATED` | 2 | Nothing in the contract: the token trades on Dusa |

## The token

**v1.1.0** deploys **RC-Meme**, its own token template: the bytecode it received at deployment
(storage key `code`, its sha256 under `codeHash`), which nobody can change. The read
`tokenTemplate` gives its name, version and sha256 ('RC-Meme', 1, …); its source is frozen in
`public/templates/rc-meme/v1` and rebuilds to the same bytes (`npm run check:templates`). RC-Meme
is RC-Token v2 (valid addresses only) cut down for a memecoin. The launch record keeps the
template version and sha256.

(v1.0.0 deployed the **RustCore Launchpad's newest token template**, RC-Token, read from the
Launchpad's storage (`tplv:`, `tpl:`, `tplh:` keys) at each launch, and renounced its ownership
in the same call. The Launchpad admin could change that template without delay: audit of
2026-12-12, FL-2.)

Every fair-launch token is the same:

| Property | Value |
|---|---|
| Supply | 1 000 000 000 tokens, fixed (not mintable, not burnable), all of it to the Fair Launch contract |
| Decimals | 9 (like MAS), so 10^18 smallest units, which fit a u64 |
| Code | Immutable: RC-Meme has no function to change it |
| Owner | None: RC-Meme has no owner functions |
| Transfers | Until the launch moves to Dusa, only to wallets (`AU…`) and to the Fair Launch contract; then to anyone |
| Name, symbol | Chosen by the creator; Launchpad rules (3–32 characters, A-Z 0-9 symbol of 2–10) |

**Wallets only, until Dusa.** The token can't go to any smart contract but the Fair Launch
contract (its "locker") until `graduate` calls `openTransfers` on it. So nobody can put the token
into its Dusa pool, or trade it there, before the graduation: the pool stays at the price the
launch set (see "The pool"). Holders still send it to each other and sell it back to the curve.
`transfersOpen` and `locker` read the state.

The symbol must be free here, in the previous Fair Launch contract and in the Launchpad
(`s:<symbol>` key there), and not one of the reserved symbols (MAS, WMAS, USDC…). The creator also
gives the usual `ProjectInfo` (description, logo, links), stored in the launch record.

Fair-launch tokens are **not** in the Launchpad registry: they don't appear on the Tokens page,
only under Fair launch.

## The supply split

| Part | Tokens | Where it goes |
|---|---|---|
| Curve | 800 000 000 (80 %) | Sold to buyers on the bonding curve |
| Pool | 200 000 000 (20 %) | Paired with the raised MAS on Dusa at graduation |

## The bonding curve

Constant product with **virtual reserves** (the pump.fun model):

```
x = virtualMas + masIn            (MAS side)
y = CURVE_VIRTUAL_TOKENS − sold   (token side)
x · y stays constant
```

- `targetMas` (from the config, fixed in each launch) is the MAS the curve raises when it sells out.
- `virtualMas = targetMas / 3`
- `CURVE_VIRTUAL_TOKENS = 4/3 × 800 M`

With these two values, selling all 800 M tokens brings in exactly `targetMas`, and the curve ends
at the price the pool will have (200 M tokens against ~`targetMas`). The proof: at the end
`y = CURVE_VIRTUAL_TOKENS / 4`, so `x = 4 × virtualMas`, so `masIn = 3 × virtualMas = targetMas`.

**Buy** `m` nanoMAS (after the fee): `tokens = y × m / (x + m)`, rounded down.
If that is more than the curve has left, the buyer gets exactly what's left and pays only
`x × left / (y − left)`, rounded up; the rest of their MAS is refunded.

**Sell** `t` tokens: `mas = x × t / (y + t)`, rounded down, never more than `masIn`.

Rounding always favours the curve, so it can never owe more MAS than it holds.

**Prices.** Start: `targetMas / 3.2 billion` MAS per token. End: 16 × the start price.

| `targetMas` | Start price | Start market cap | End price | End market cap |
|---|---|---|---|---|
| 200 MAS (buildnet default) | 0.0000000625 | 62.5 MAS | 0.000001 | 1 000 MAS |
| 100 000 MAS (mainnet default, user decision 2026-11-16; can change) | 0.00003125 | 31 250 MAS | 0.0005 | 500 000 MAS |

(Market cap = price × 1 B tokens.)

## Fees

All set by the admin in the config; a launch keeps the values in force when it was created.

| Fee | When | Paid by | Cap in the contract | Default |
|---|---|---|---|---|
| Creation fee | `createLaunch` | Creator, less the Launchpad's holder discount (`getHolderDiscount`: 30 % for Core Keepers holders on mainnet) | — | 50 MAS on mainnet, 1 on buildnet |
| Trade fee | Every buy (on top of the MAS spent) and sell (out of the MAS received) | Trader | 2 % | 1 % |
| Graduation fee | At graduation, out of the MAS raised | The pool | 5 % | 2 % |

Fees accumulate in the contract's `fees` counter. The admin can withdraw **only** that counter
(`withdrawFees`); the MAS in the curves is escrow nobody can take out.

Every write also pays its own storage, as in the Launchpad (`settle()`): the caller sends a margin
and gets back what wasn't used. Each buy and sell adds a row to the launch's trade history
(~0.018 MAS of storage, paid by the trader; see "Trade history"). On v1.1.0 the creator also pays
the launch's Dusa pool (~9.39 MAS of storage, measured on buildnet: 12 MAS are sent, Dusa refunds
the rest).

## Trade history (the chart)

The contract keeps every buy and sell of a launch (key `h:` + id + index): time, trader, buy or
sell, the MAS and tokens traded, the curve after it (`sold`, `masIn`) and the operation that made
it (`getOriginOperationId`, for the explorer link). `Launch.trades` is the
count; `getTrades(id, from, limit)` reads them in pages of up to 100, oldest first. With the
curve state in each row, every price is exact: `(virtualMas + masIn) / (CURVE_VIRTUAL_TOKENS −
sold)` MAS per token.

The app builds the chart from it with no indexer (`src/app/core/fairlaunch/chart.ts`): candles
of 1 minute to 1 day, in market cap (price × 1 B, the default) or price, with the MAS traded per
candle under them; each candle opens where the previous trade left the price. The token page
reads the launch again every 4 seconds while the curve trades (only while the tab is visible) and
adds the new trades to the chart and to the trade list (10 to a page; each trader and operation
opens in the explorer where the network has one). The chart is TradingView's open-source
[Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache-2.0), loaded only
on the token page.

**Top holders.** The page also lists the token's holders, largest first, 10 to a page, with their
share of the supply: read straight from the token's standard balance entries (`BALANCE` +
address), again with no indexer, and read again with new trades (at most every 15 s). The curve
(the Fair Launch contract), the Dusa pool and the creator are named.

## Minimum time on the curve

`FairConfig.minCurveMs` (fixed in each launch as `Launch.sellOutFrom = createdAt + minCurveMs`,
at most 30 days) is the least time a curve trades before it may sell out. Until then a buy can't
take the curve's last token unit: the biggest buy gets all but that unit, and with only that unit
left a buy is refused ("The curve can sell out only after its minimum time"). Buys and sells go on
normally; from `sellOutFrom` on, the next buy sells the curve out and graduation follows. So
nobody, the creator's dev buy included, can buy a curve out and move it to Dusa the moment it
opens. Defaults: 24 hours on mainnet (user decision, 2026-11-16; can change), 10 minutes on
buildnet (`FAIR_MIN_CURVE_MINUTES`).

## Graduation

### When

The `buy` that sells the last token switches the launch to `COMPLETE` and books a **Massa
deferred call** to `graduate(id)` two periods (~32 s) later. This is the "autonomous smart
contract" part: no bot, no server.

- The booking price (`deferredCallQuote`) is paid out of the raised MAS, recorded as `autoFee`.
  The buyer doesn't pay it. It is ~0.01 MAS per million gas + ~0.045 (read on buildnet and
  mainnet on 2026-11-16): **~9.85 MAS** for the default `autoGraduateGas` of 980 M. `graduate`
  used **872.6 M gas** on buildnet (a new pool, one bin step), so 900 M was too tight a margin.
  On v1.1.0, whose pool exists from the launch, it used 118.5 M.
  When the call runs, the node gives the storage part of that price (~0.037 MAS) back to the
  contract, outside any account: it stays there.
- It's skipped if `autoGraduateGas` is 0 in the config, if the booking would cost more than
  5 % of the raised MAS (so below a ~197 MAS target at 980 M gas: the buildnet default is 200),
  or if the slot can't take it (the quote is 0: the slot is full, or the gas is above what one
  deferred call may use — just under 1 B). Booking anyway would fail and revert the buy that
  sells the curve out.
- If the deferred call doesn't run or fails, **anyone** can call `graduate(id)` (the app shows a
  "Move it to Dusa" button). The caller keeps whatever the reserved costs didn't use (see below).
- When the deferred call graduates the launch, the contract is its own caller: what the reserved
  costs didn't use goes to the fees (a refund to itself would leave it in no account).

### The MAS

```
graduationFee = masIn × graduationFeeBps / 10 000      → fees
budget        = masIn − graduationFee − autoFee         → leaves the escrow
poolMas       = budget − GRADUATION_RESERVE             → the pool
```

`GRADUATION_RESERVE` pays the pool's costs: **~0.78 MAS** on v1.1.0, where the pool already exists
(its creator paid it with the launch); **~12.78 MAS** on v1.0.0, which created it here:

| Part | v1.1.0 | v1.0.0 |
|---|---|---|
| `createLBPair` storage (Dusa refunds the unused part; 9.39 MAS measured on buildnet) | — | 12 MAS |
| `addLiquidityMAS` storage, 11 bins (Dusa's estimate + 20 %) | ~0.77 MAS | ~0.77 MAS |
| Allowance for the router | 0.01 MAS | 0.01 MAS |

What the reserve doesn't use goes to whoever called `graduate`, as a reward for finishing the
job (to the fees when the deferred call did it). On v1.0.0, with a small target, the reserve is a
large share: at 100 MAS the pool gets ~85 MAS, so its price starts ~15 % below the curve's last
price; from 1 000 MAS up, the gap is about 1 % (plus the graduation fee).

### The bin

Dusa is a Liquidity Book DEX: the price lives in bins, `price(id) = (1 + binStep / 10 000)^(id − 2^23)`.
The contract computes the active bin for `poolMas / 200 M` itself (`binForPrice`). It uses only
integers: Q64.64 fixed point with binary lifting over `r^(2^j)`. Massa contracts can't use
floats. It picks the highest bin whose price is at most the curve's price.

v1.1.0 computes it **at the launch**, from the launch's own target and graduation fee
(`poolMas = targetMas − graduation fee − GRADUATION_RESERVE`), and creates the pool there. The
record holds every input, so `graduate` finds the same bin again. The deferred call's price, known
only at the sell-out, lowers the MAS put in the pool a little (~0.01 % at 100 000 MAS), not its
price.

### The pool

**v1.1.0.** `createLaunch` creates the TOKEN/WMAS pool on Dusa in the same transaction as the
token, at `config.binSteps[0]` and at the planned bin, empty; the launch record keeps its address
(`pair`) and bin step from the start. Nobody can create it first: the token doesn't exist before.
Nobody can trade in it before the graduation either: that takes the token, and the token goes
only to wallets until then. At the graduation `graduate`:

1. checks that the pool's active bin is still exactly the planned one, else refuses ("The Dusa
   pool is not at the launch price": adding liquidity at another price would hand it to whoever
   moved it; the launch then reopens to sells after 7 days);
2. opens the token's transfers (`openTransfers`);
3. `increaseAllowance(router, 200 M)` on the token;
4. `addLiquidityMAS`: 200 M tokens and `poolMas`, Dusa's "spot" shape over 11 bins (5 on each side
   of the price: tokens in the active bin and above, MAS in the active bin and below);
5. the liquidity is sent **to the Fair Launch contract itself**. It has no function to remove
   liquidity, so the pool can never be pulled.

**v1.0.0** looked for a pool only at the graduation: for each bin step in `config.binSteps`, in
order, it asked Dusa's factory (`getAllLBPairs`) whether a TOKEN/WMAS pool already existed —
none: created there; one at the right price (its active bin within 1 of ours): reused; one at
another price: skipped. If every bin step is taken at another price, `graduate` fails until the
admin adds another bin step to the config — and anyone can create the pools of every bin step
Dusa offers in advance, for a few MAS each, so a v1.0.0 launch can be kept from graduating for
good while its sold-out curve takes no sells (audit of 2026-12-12, FL-1). The defence there: watch
the pools of a launch's token and hide the launch before it sells out.

### The way out (v1.1.0)

If a sold-out launch still isn't on Dusa **7 days** after the buy that sold it out (Dusa down, a
failure nobody foresaw), its curve takes sells again: the first sell switches it back to
`TRADING` (event `LAUNCH_REOPENED`), and buys and sells work as before. The deferred call paid at
the sell-out leaves the curve's books (`masIn −= autoFee`), so the curve never owes more than it
holds. A new sell-out books a new graduation.

## Functions

### Writes

| Function | Args | Coins | Notes |
|---|---|---|---|
| `createLaunch` | name, symbol, info (`ProjectInfo`), devBuy (u64 nanoMAS), minTokens (u64) | creation fee + token contract storage (~3.1 MAS for RC-Meme) + deploy deposit + the pool (12 MAS sent, ~9.39 used, v1.1.0) + devBuy + its fee + margin | `devBuy` = optional first buy by the creator, in the same transaction |
| `buy` | id (u64), mas (u64), minTokens (u64) | mas + trade fee + 0.01 MAS + margin | Fails if the price moved below `minTokens` (the app allows 2 %) |
| `sell` | id (u64), tokens (u64), minMas (u64) | 0.01 MAS + margin | Needs `increaseAllowance(fairLaunch, tokens)` on the token first; on v1.1.0 also 7 days after a sell-out with no graduation |
| `graduate` | id (u64) | margin (the app sends 1 MAS, refunded) | Anyone; only in `COMPLETE` |

### Reads

| Function | Args | Returns |
|---|---|---|
| `getLaunch` | id | `Launch` record |
| `getLaunches` | before (u64, 0 = newest), limit (u32, ≤ 50) | `Launch[]`, newest first, down to `firstId` |
| `getLaunchesBy` | creator | ids (u64[]) |
| `getTrades` | id, from (u64, 0 = first trade), limit (u32, ≤ 100) | `Trade[]`, oldest first |
| `launchOfToken` | token | id, 0 if not a fair launch |
| `quoteBuyOf` | id, mas | tokens, mas taken, fee |
| `quoteSellOf` | id, tokens | mas after fee, fee |
| `config`, `fees`, `admin`, `pendingAdmin`, `version` | — | — |
| `count` | — | the last launch id (`firstId` − 1 before the first launch) |
| `firstId`, `previous`, `tokenTemplate` (v1.1.0) | — | the first id, the previous Fair Launch contract (or ''), RC-Meme's name, version and sha256 |

### Admin

| Function | What it can do | What it can't |
|---|---|---|
| `setConfig` | Fees (within the caps), target, bin steps, auto-graduation gas, minimum time on the curve (≤ 30 days), pause | Change a launch already created (fees, target and pool are fixed in it); on v1.1.0, name another Launchpad or other Dusa contracts |
| `setHidden` | Hide a launch (a scam, an offensive name): out of the app's lists, no more buys; unhide it again | Stop its sells, or delete it: its curve holds its buyers' MAS |
| `withdrawFees` | Take the fees collected | Touch the MAS in any curve |
| `transferAdmin` + `acceptAdmin` | Hand over the role in two steps | — |

**Pause** stops new launches and buys. Sells and graduation keep working, so nobody's MAS is ever
stuck.

## Records

Field order is the encoding (Args has no names). `records.ts` in the contract and in the app must
match; `src/app/core/fairlaunch/records.spec.ts` decodes bytes the contract wrote.

**Launch:** id, token, creator, createdAt, name, symbol, templateVersion, templateHash, virtualMas,
targetMas, tradeFeeBps, graduationFeeBps, sold, masIn, state, autoFee, pair, binStep, graduatedAt,
hidden, info, trades, sellOutFrom. The same in both versions; on v1.1.0 `templateVersion` and
`templateHash` name RC-Meme, and `pair` / `binStep` are set from the launch on.

**Trade:** time, trader, isBuy, mas, tokens, sold, masIn (the curve after it), opId.

**FairConfig:** creationFee, tradeFeeBps, graduationFeeBps, targetMas, deployDeposit, launchpad,
dusaRouter, dusaFactory, wmas, binSteps (u32[]), autoGraduateGas, paused, minCurveMs.

## Events

`LAUNCH_CREATED:id,token,creator` · `BUY:id,buyer,mas,tokens,sold,masIn` ·
`SELL:id,seller,mas,tokens,sold,masIn` · `LAUNCH_COMPLETED:id` · `GRADUATION_SCHEDULED:id,callId` ·
`LAUNCH_GRADUATED:id,pair,binStep` · `LAUNCH_REOPENED:id` (v1.1.0) · `CONFIG_UPDATED` ·
`FEES_WITHDRAWN:amount` · `ADMIN_CHANGED:admin` · `FAIR_LAUNCH_DEPLOYED` (v1.1.0)

## Limits and open points

- **v1.1.0 tried on buildnet (2026-12-20)** with `npx tsx src/e2e-fair-launch.ts` (target 200 MAS,
  launch #3): `createLaunch` cost the creator 14.57 MAS (the app showed 14.49: the pool's storage
  varies a little); the pool existed from the launch, empty, at the bin planned for the graduation
  (8381681); the token refused a transfer to it and to any contract, and went to a wallet; a hidden
  launch refused buys; the last unit waited for the minimum time. The buy that sold out raised
  200.000000003 MAS, the deferred call graduated it by itself, `graduate` used **118.5 M gas**
  (the pool already exists), and the token's transfers opened. The pool, still at the planned
  price, got the 200 M tokens and 185.37 MAS (v1.0.0: 174.17 MAS, its graduation paid the pool's
  storage), its 11 bins held by the contract; the fees got the graduation fee and the unused
  reserve, then were withdrawn. The contract's balance added up after every step. The 7-day
  reopening is checked by the unit tests only (503 contract tests, mutation-checked).
- **v1.0.0 tried on buildnet (2026-11-16)** with `npx tsx src/e2e-fair-launch.ts` (target 200 MAS): a
  launch with a dev buy, a buy, a sell, the buy that sells out; the deferred call graduated it by
  itself 2 periods later (the contract is its own caller there), the pool was created at the
  expected bin with the 200 M tokens and 174.17 MAS, its 11 bins held by the contract; the fees
  got the graduation fee and the unused reserve, then were withdrawn. After every step the
  contract's balance = fees + MAS in the curves + a constant (+ the deferred call's storage
  refund). The unit tests mock Dusa and the deferred calls (vm-mock): the skip when a slot can't
  take the call (quote 0) is not exercised anywhere.
- **Gas.** On v1.0.0 `graduate` takes 872.6 M gas for a new pool; each extra bin step it has to
  look at (pools created in advance) adds a little. On v1.1.0 it takes 118.5 M. Past the deferred call's gas, the call fails and the
  launch waits for a manual `graduate` (any account, up to the block's gas limit).
- **Pools created in advance** can block a v1.0.0 graduation for good (see "The pool"). v1.1.0
  creates its pool itself and keeps the token out of every contract until then.
- **Small targets** lose a larger share to the pool's costs on v1.0.0 (see "The MAS").
- **No audit yet**, like the Launchpad.

## Trying it on buildnet

v1.1.0 is deployed on buildnet at `AS12o7udo5ZAicxaQvvb127dgsmZ7Ci9m6hnU1NNDtEXGEQCqtBH2`
(`deployments/fair-launch-buildnet.json`, target 200 MAS, 10 minutes on the curve at least), with
launches from #2. v1.0.0 (`AS1rkVpe7CKC9Ew6meJddQFDrfTGDzJFBGsmbJdhpV4W5QVGvYqF`, launch #1) is
closed with a 1 000 000 000 MAS launch fee
(`deployments/history/fair-launch-buildnet-v1.0.0.json`). The earlier ones (without the trade
history, the operation ids, the minimum time or the holder discount; with buys still open on
hidden launches) are in `deployments/history/` too.

In December 2026 `buildnet.massa.net` sent each request to one of three nodes on two diverged
chains. v1.1.0 is on the chain of 149.202.84.7 and 149.202.84.39, not on 149.202.65.130's; a page
that reads it from the third node sees no contract. Scripts can be pinned to one node:
`http://149.202.84.39:33035` answers the same JSON-RPC.

The admin tools are on `/admin`, under the Launchpad's, for the Fair Launch admin wallet: status
and pause, the settings (setConfig), the fees collected (withdrawFees), Hide / Unhide on each
launch, and the two-step hand-over of the role.

1. `cd smart-contract && cp .env.example .env`, then set `PRIVATE_KEY` (a buildnet test account).
   The `FAIR_*` values there are the buildnet defaults (target 200 MAS).
2. Raise the previous contract's launch fee to 1 000 000 000 MAS on `/admin` (its card's
   settings), so it takes no new launch: the deploy refuses otherwise. `PREVIOUS_FAIR_LAUNCH`
   names it (default: the newest in `networks.ts`; `none` for a first contract).
3. `npm run build && npm run check:templates && npm run deploy:fair-launch`. It writes
   `deployments/fair-launch-buildnet.json` (move the old one to `deployments/history/` first) and
   prints the entry to add.
4. Put it first in `fairLaunches` (buildnet) in `src/app/core/network/networks.ts`, run
   `npm start`, and select Buildnet.
5. Launch a token on `/launch/new`, buy and sell (the chart and the trade list follow within a few
   seconds), then buy the rest of the curve (~200 MAS).
6. Check that the launch reaches **On Dusa** by itself within a minute, or press "Move it to Dusa".
7. `npx tsx src/e2e-fair-launch.ts` runs all of it and checks the numbers (about the target +
   25 MAS a run; the account must be the Fair Launch admin).
8. `TRADES=1000 WALLETS=30 npx tsx src/stress-fair-launch.ts` is the load test: generated wallets
   trade one new launch at once until it has `TRADES` buys and sells, then it checks that every
   trade was kept, follows the curve from the previous one, and that the fees, each wallet's
   tokens and the contract's balance add up. The launch stays open; the wallets send their MAS
   back.
