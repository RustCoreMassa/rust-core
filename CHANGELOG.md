# Changelog

All notable changes to RustCore (named RustCore Launchpad up to 1.8.2) are documented in this
file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each release names the
Launchpad contract version it works with.

## [Unreleased]

## [1.11.0] — 2026-12-12

Works with the Launchpad contract **v1.8.0** (live on mainnet, unchanged) and the Fair Launch
contracts **v1.0.0** (live on mainnet: its launches keep trading there) and **v1.1.0** (new, live
on mainnet since 2026-12-28 at `AS1X7qbtBggyX6vedYuy31afGv4vt5SvHzK65g8DUkEzLrKkAa8R`: it takes the launches from #3). New token template **RC-Token v2** (audit 2026-11-05 #6): its admin
uploads it on each Launchpad (Admin → Templates), and until then the app keeps token launches
waiting there. The RustCore API 1.3.0 serves what the app falls back on, for both Fair Launch
contracts. Fixes from the 2026-11-05 audit: findings #3, #6, #10, #12 and #13; from the
2026-12-12 audit: FL-1 and FL-2 for new launches, UI-1, UI-2 and UI-3.

### Added

- My dashboard: a **My Balance** tab, in the style of a wallet — your MAS,
  then every token of RustCore that you hold (the Launchpad's launches, the tokens imported
  into its registry, marked "Imported", and the Fair launch memecoins), each with its value in
  USD and its amount. An imported token without the standard balance entry is asked its
  `balanceOf`.
  Tokens with a value come first, largest first, then the others. Balances are read from the
  chain in a few requests; prices from Dusa's V2 pools (MAS from its USDC.e pools, a token from
  its MAS pools; a pool empty on one side never sets a price), and a memecoin still on its
  bonding curve at the curve's price.
  Beside the list, a ring shows how the value splits: one segment per token with a value, the
  total in the middle; each value is written in its segment's colour, with its share of the
  total under the amount. Hovering a segment or a row shows that token in the middle. Past
  seven tokens with a value, the smallest fold into one grey "Other" segment.
- Development builds only: /me?demo shows My Balance with made-up holdings, to see the ring
  without a wallet. `npm run smoke` fails if they ever reach the published build.
- **Fair Launch v1.1.0**, a new contract for the next launches (v1.0.0 can't be upgraded: its
  launches keep trading there, and its launch fee is set out of reach so it takes no new one).
  Launch ids go on from one contract to the next; the app reads every Fair Launch contract
  listed for the network, newest first, each launch from the contract that holds it. What
  changes, see Security and docs/FAIR_LAUNCH.md ("Versions").

### Changed

- Home: the hero's lattice of blocks gave way to a **globe** of ember dots — the land, orbits
  and routes between cities, the RustCore R turning at its core — over the same ember and blue
  light. Drag it, or turn it with the arrow keys; it spins slowly by itself, holds still for
  reduced motion and rests while off screen. Plain WebGL in a chunk of its own (11 kB gzipped),
  loaded after the page shows; without WebGL only the light stays.
- Reads: the chain first everywhere, and the RustCore API only when a chain read fails — for
  the lists of tokens and collections, a project's page, a collection's NFTs, listing prices
  and sales figures, presales (the list, a presale's page with your share in it), a token's
  contract and tokenomics, a collection's mint settings, the fees, the holder discount and the
  pending-upgrade banner, the Fair launches with their trades and holders, and on My dashboard
  your balances, launches, listings (with whether the marketplace may still move the NFT) and
  presales. A page that came from the API says so, with its sync time and "Read from the chain";
  on /admin it warns that hidden projects are missing from it. Slow reads stay API first, the
  chain as their fallback: large collections, /marketplace, an NFT's older sales and My NFTs.
  Checks before a transaction (import, presale creation) stay on the chain only.
- My dashboard: the tabs are now My Balance, My NFTs, Tokens, Collections, Listings, Presales,
  and the page opens on My Balance; its title is "My dashboard", like the menu entry.
- Fair launch pages: a launch's token source is named from its code's hash (RC-Meme v1, or the
  RC-Token version for v1.0.0 launches; "Unknown code, no RustCore source" otherwise — finding
  UI-2 of the 2026-12-12 audit). On v1.1.0 launches the page says the token goes to wallets only
  until the move to Dusa, links the Dusa pool only once it trades there, and on a sold-out launch
  still not on Dusa says when its sells reopen, then shows the sell form. The launch form counts
  the pool's storage (~9.4 MAS) in the cost, and says new launches are paused while the network's
  newest Fair Launch contract is a v1.0.0. /admin shows one card per Fair Launch contract, with
  the range of launch ids it holds.
- My dashboard: My NFTs shows a card per NFT — its image on top, then its name, its collection
  and the start of its description (24 at a time, "Show more" for the rest) — and Collections a
  card per collection: its banner on top (its logo when it has none), then its name, the start of
  its description, its badges and whether you still own it.
- Roadmap: "Token payments on the marketplace" is dropped (the marketplace stays in MAS), and so is
  "Presale liquidity on Dusa, added and locked by the Launchpad" (each token's owner adds liquidity
  from the token page).
- Roadmap: the independent security audit moves to the "Beyond" card, one item per product
  (RustCore, RustCore Wallet), instead of an item on each card.
- README: the launch and import fees have no cap in the contract; they follow the price of MAS
  and every change is announced publicly first.

### Fixed

- My NFTs (and the new My Balance) could scan an incomplete list of collections or tokens when
  another page was still loading it: they now wait for the whole list.
- Presales of tokens with few decimals: the contract gives each wallet whole token units for
  everything it put in, and the MAS above the last whole unit buy nothing (they go to the
  presale's owner if it succeeds). The contribution form now says how much of the amount buys
  nothing, from 0.01 MAS, and offers the smallest amount that buys the same tokens; an amount
  too small to buy any token is refused. "You get" counts what the wallet already put in, as
  the contract does (finding #10 of the 2026-11-05 audit).

### Security

- **RC-Token v2**, the token template of new launches: every address a call names — recipient,
  owner, spender — must be a valid address. v1 took any text, the empty address too, and the
  standard's allowance key could then be shared by two different allowances (audit 2026-11-05
  #6). Tokens already launched keep their code. Its source ships for "Download original code"
  like v1's. The app launches only from v2: on a Launchpad still holding v1, token launches wait
  until the admin uploads v2 (Admin → Templates).
- **Fair Launch v1.1.0** (audit 2026-12-12, FL-1 and FL-2): on v1.0.0 anyone could create a
  launch token's Dusa pools in advance, at a wrong price, on every bin step, for a few MAS each;
  the sold-out launch then could never move to Dusa, and its curve took no sells. v1.1.0 creates
  the pool itself, empty, in the launch's own transaction, at the price the curve will end at
  (its creator pays its storage, ~9.4 MAS), and its token, **RC-Meme v1**, goes only to wallets
  and to the Fair Launch contract until the graduation opens its transfers: no contract, so no
  pool, can receive it before, and nobody can trade in the pool or move its price. The
  graduation checks the pool is still at that price. If a sold-out launch still isn't on Dusa
  7 days later, its curve takes sells again. RC-Meme (RC-Token v2 cut down: fixed supply, no
  owner) is kept in the contract from its deployment, so the Launchpad's admin can no longer
  change what Fair launches deploy; buys and sells hold a lock; the settings can't name another
  Launchpad or other Dusa contracts. RC-Meme's source ships with the app
  (`public/templates/rc-meme/v1`, rebuilt to the same bytes by `npm run check:templates`), and
  `rc-meme.wasm` with the release's contracts; `npm run verify` compares the newest Fair Launch
  contract and its token code with the build.
- Release workflow in two jobs (audit 2026-11-05 #3): the checks, tests and builds run with a
  token that can only read, and a separate job, with no checkout and no npm, is the only one that
  can publish the release. A new CI workflow runs the app's and the contracts' tests and builds on
  every pull request and every push to master (audit 2026-11-05 #13).
- Angular 22.2.7 (CLI and build 22.2.8), and patched dependencies from `npm audit fix`: no
  high-severity advisory is left (there were 6, all in build and test tools, and in
  `follow-redirects`, which the app's bundle doesn't use; finding #12 of the 2026-11-05 audit),
  nor the moderate one in `css-what` (a build tool). The 11 moderate ones left come from `uuid`
  through the wallet library's MetaMask dependencies.
- My Balance never values a token above the MAS behind its price: its Dusa pool's MAS, or the
  MAS in its bonding curve, since selling all of it couldn't bring more. Anyone can make a pool
  of a few nanoMAS at any price, so a token sent to many wallets could otherwise show a large,
  made-up value. A capped value shows as "≤ $…", with "capped by its pool" (or curve) beside it
  (audit 2026-12-12 UI-1).
- /admin reads the project lists only from the chain, never from the RustCore API (a list the API
  served on another page is read again), and reads a project's record again right before Verify,
  Hide or Remove: if it no longer matches the one on screen (contract, symbol, flags), nothing is
  sent and the chain's record takes its place (audit 2026-12-12 UI-3).

## [1.10.2] — 2026-11-27

Works with the Launchpad contract **v1.8.0** and the Fair Launch contract **v1.0.0**, both live on
mainnet; no contract change. Fixes from the 2026-11-05 audit (findings #4, #5, #7 and #8).

### Changed

- The marketplace reads its listings from the RustCore API when it is up: one paged request
  however many NFTs are for sale, instead of reading every listing and checking each one on
  chain (audit #4). A note says where they came from, with "Read from the chain" for a fresh
  read; new listings and sales show up there within about two minutes. The approval isn't
  indexed, so a listing whose seller withdrew it may still show: the NFT's page checks the
  listing on chain before anyone buys. The app reads the chain as before when the API is down.

### Fixed

- An NFT's sales history shows all its sales, not only those among its collection's 50 newest
  (audit #5): the newest come from the chain, older ones from the RustCore API, or from the
  chain page after page (up to 1,000 sales) when the API is down.

### Security

- Links to a local or `.massa` host written with a trailing dot (`https://localhost./`,
  `https://deweb.massa./`) are refused like those without it (audit #7).
- Names, symbols, descriptions and NFT metadata lose every invisible formatting character
  before display: zero-width joiners and non-joiners, the soft hyphen, word joiners, invisible
  operators, Hangul fillers, tags and variation selectors, besides the bidi controls already
  removed (audit #8). The invisible parts of emoji (👩🏽‍💻, ❤️, 🏳️‍🌈) stay.

## [1.10.1] — 2026-11-20

Works with the Launchpad contract **v1.8.0** and the Fair Launch contract **v1.0.0**, both live on
mainnet; no contract change.

### Added

- **Connect with RustCore Wallet**: the browser extension is found and connects like the other
  wallets (Massa's wallet library `@massalabs/wallet-provider` 3.3.2-dev.20261102084703, the
  first version that knows it, pinned exactly). The app follows the accounts the user shares
  with the site in the wallet, and disconnects when the site is disconnected there; a request
  refused in the wallet reads "The request was rejected in your wallet.". Without the
  extension, "Install" opens its listing for the browser in use: Firefox Add-ons in Firefox, the
  Chrome Web Store elsewhere.

### Changed

- RustCore Wallet's browser extension is public on **Firefox Add-ons** (desktop and Android):
  the home page's wallet section ("Add to Firefox"), FAQ (the extension's official listings),
  roadmap and what shipped, the footer and the README link to it next to the Chrome Web Store.

## [1.10.0] — 2026-11-17

Works with the Launchpad contract **v1.8.0**, live on mainnet; no Launchpad change. New: the
**Fair Launch** contract v1.0.0, deployed on mainnet from this release's build at
`AS12PwFGZtxWWa2KGPPdSoGeYMSNkG74NsuFb3SAdz3U52L1twTp3` (2026-11-17); its compiled code is in the
release's contracts zip.

### Added

- **Fair launch** (new contract `fair-launch.ts`, v1.0.0): anyone
  launches a memecoin in one transaction, with no capital. The token (1 B supply, 9 decimals) is
  deployed from the Launchpad's own RC-Token template, with no owner: nobody can mint, pause or
  change it. 800 M tokens sell on a bonding curve (constant product with virtual reserves); when
  it sells out, the contract moves itself to Dusa: the last 200 M tokens and the raised MAS
  (minus a graduation fee and the pool's costs) go into a new pool at the curve's final price,
  and the pool's liquidity stays in the contract for good. The move is booked as a Massa deferred
  call (autonomous smart contract); anyone may also trigger it and keeps what the pool's costs
  didn't use (the fees get it when the deferred call does the move). The deferred call is skipped
  when its slot can't take it, instead of failing the buy that sells the curve out. The contract
  keeps every buy and sell (`getTrades`): the launch page draws a live price chart from it
  (candles of 1 minute to 1 day, market cap or price, volume; TradingView's open-source
  Lightweight Charts) and lists the trades (10 to a page, each with its operation), both updated
  every few seconds, with no indexer, and the token's top holders. A curve can't sell out (move to
  Dusa) before a minimum time set by the admin: until then it keeps its last token unit. Holders
  of the Launchpad's discount collection (Core Keepers) pay the launch fee less their discount.
  The admin can hide a launch (out of the lists, no more buys; sells stay open) and manage the
  Fair Launch from /admin (pause, settings, fees, Hide / Unhide, hand-over of the role).
  Pages `/launch`, `/launch/new` and `/launch/:id`; a "Fair launch" menu entry; deploy script
  `npm run deploy:fair-launch`, on-chain check `npx tsx src/e2e-fair-launch.ts` and load test
  `src/stress-fair-launch.ts` in `smart-contract/`.

### Changed

- The release's contracts zip and `SHA256SUMS-contracts` also carry `fair-launch.wasm`.
- Addresses (contracts, owners, creators, holders, buyers, pools) and fair-launch trades open
  Massa's explorer in a new tab, on every page; no more copy buttons next to them. Massa's
  explorer has no buildnet: the development build links buildnet to the mainnet one too.

### Fixed

- Explorer links went to a page that no longer exists (`/mainnet/address/…`, a 404 on the
  current explorer): they now use `/address/<address>` and `/op/<operation>`.

## [1.9.1] — 2026-11-08

Works with the Launchpad contract **v1.8.0**, live on mainnet since 2026-11-08; no contract change.

### Changed

- Shipped so far on the home page: RustCore 1.9 (one app, a new look) and RustCore 1.8 (the
  Launchpad contract v1.8.0, upgraded on mainnet after its 72-hour public delay); the 1.5 – 1.7
  milestone keeps the public API, Dusa and the Content-Security-Policy. The roadmap ticks
  "Contract v1.8.0 on mainnet" and RustCore 1.9.
- README: the Launchpad contract v1.8.0 is the one live on mainnet.

## [1.9.0] — 2026-11-08

Works with the Launchpad contract **v1.8.0**; no contract change.

### Changed

- **RustCore Launchpad becomes RustCore**, one app for every RustCore tool: the Launchpad (tokens,
  collections, marketplace, presales) and the tools to come. The repository, the build and the
  release files follow (`rust-core-vX.Y.Z.zip`, `rust-core-contracts-vX.Y.Z.zip`); the Launchpad
  contract keeps its name and address.
- RustCore is published at `rustcore.massa` (https://rustcore.massa.network), in place of the
  former RustCore website, whose content moves into the app.
- The home page now holds what the RustCore website showed: its hero with the lattice of
  on-chain blocks, every tool of the app with the principles they follow, how a launch works,
  RustCore Wallet as the website presented it (links to the web wallet, the Chrome Web Store and
  its releases), the Core Keepers membership NFT, the Launchpad's rules with its current fees
  read from the contract, what shipped (newest first along one line, the latest 10, then
  "See all"), the roadmap, the FAQ and the donation address.
- A new design: matte graphite surfaces with a fine grain and a soft bevel, lit by an ember
  (red → orange) accent — glowing buttons, rings and progress segments, ember orbits around the
  hero's blocks, small widely spaced capitals over the titles. A new logo: a matte R with a
  glowing core, also the tab icon.
- The header is a floating bar, almost as wide as the window, with a Home link and a link to
  RustCore Wallet, over a blurred strip; the footer links to X, Telegram and GitHub.

### Fixed

- Pages keep their side margins on phones (their content touched the screen's edges).
- The header stays at the top of the window while you scroll (it scrolled away with the page).
- Creation wizards: the step tabs stay on one row of equal height, and fields side by side line
  up whether or not one has a hint under it.

## [1.8.2] — 2026-11-06

Works with the Launchpad contract **v1.8.0**; no contract change.

### Changed

- Dusa: pools and the liquidity dialog show the whole trading fee range, from the base fee to
  the highest one while the price moves fast (on mainnet 0.2–1.18% for 0.2% bins, 0.25–1.4%,
  0.4–1.96% and 0.8–2.49%), computed from the pool's own settings as Dusa confirmed them.
- The release workflow uses `actions/checkout` v7.0.1 and `actions/setup-node` v7.1.0 (Node.js
  24; GitHub retires Node.js 20 for actions), still pinned by commit, and leaves no git
  credentials on disk after the checkout.

## [1.8.1] — 2026-11-06

Works with the Launchpad contract **v1.8.0**; no contract change.

### Changed

- Dusa: the liquidity dialog shows the chosen pool's trading fee and says whether liquidity
  providers earn any of it (on mainnet Dusa keeps all of it), plus Dusa's advice for a new
  token (1% bins, or 0.5% for lower fees). The fees are read from the pool, or from Dusa's
  Factory for a new one.
- Dusa: each pool on a token's page shows its trading fee, and the card gives the token's
  address to copy, since Dusa asks for tokens it doesn't list to be imported by address.
- Dusa: adding liquidity sends 20% more than the SDK's storage estimate; the unused part comes
  back. Wide ranges (51 bins) are now checked on buildnet too (`e2e-dusa`).

## [1.8.0] — 2026-11-04

Works with the Launchpad contract **v1.8.0** (new: presale tokens go back to their owner in a
separate step). On older contracts the app works as before.

### Changed

- Closing a presale (finalize, or a cancel) no longer sends tokens: the presale's owner takes
  back the unsold ones after a success, or all of them after a failure or a cancel, with
  **Take back** on the presale page (contract `reclaimTokens`, read `getReclaimable`). Until
  then they stay in escrow, counted against the token's next presales.

### Security

- A token whose code makes transfers fail can no longer block a presale from closing, so it
  can't lock contributors' refunds (finding #2 of the 2026-11-04 audit). It can still block
  claims and the owner's take-back; the presale page's warning now says only that.

## [1.7.0] — 2026-11-04

Works with the Launchpad contract **v1.6.0**; no contract change.

### Added

- Dusa, Massa's exchange, on token pages (and on a presale's page once it succeeded): the
  token's MAS pools with their price and what's in them, and "Open on Dusa". The token's owner
  can create a pool at a starting price (a successful presale's price by default) and add token
  and MAS to it, narrow or wide around the price, in up to three signatures; the position goes
  to their wallet and can be removed on Dusa. The Launchpad contract isn't involved.
- The NFT page says whether the NFT's metadata and image can still change: on IPFS and frozen,
  changeable by the collection's owner, on a web server, or unknown (imported collections).

### Security

- A Content-Security-Policy in the published app: only its own files can run code, no plugins,
  frames, forms or base changes (it also hides the label some DeWeb gateways add to the page).
  The build keeps no inline script for it (`npm run smoke` checks).
- The app refuses to run inside another site's frame (clickjacking) and offers its own tab.
- NFT metadata is read up to 256 KB: a huge file can no longer freeze the page. Images decode
  off the main thread.
- Project and NFT links pointing at this computer, the local network or `.massa` names, and
  `ipfs://` paths climbing out of the gateway, are no longer loaded; the forms refuse them.
- Adding liquidity to a Dusa pool whose price is more than 10% away from the token's presale
  price, or that nobody has added to yet, takes an explicit confirmation: anyone can create a
  token's pool at any price. Empty pools are marked on the token page.
- The presale warning for tokens whose code can change now says that refunds, not only
  claims, could be blocked.
- The release workflow's GitHub Actions are pinned by commit.

## [1.6.0] — 2026-11-04

Works with the Launchpad contract **v1.6.0** (new: presale whitelists and vesting). On older
contracts the app offers presales as before, without them.

### Added

- Presale whitelist, if the owner wants one: only the listed addresses can contribute, for the
  whole presale or for its first hours (then anyone). The owner pastes the addresses when
  creating the presale (sent 200 per signature, ≈ 0.007 MAS of storage each) and can add or
  remove some on its page until the public phase; after the presale, clearing the list gives
  its storage back.
- Presale vesting, if the owner wants it: contributors get a first share of their tokens when
  the presale ends, then a fixed share at the end of every cycle (whole days, two years at
  most), claimed as they unlock. The presale page shows the schedule, what was claimed and the
  next unlock.
- Both are fixed when the presale is created; presales created before the upgrade keep working
  exactly as before. Presale cards show "Whitelist" and "Vesting" labels.

## [1.5.0] — 2026-11-03

Works with the Launchpad contract **v1.4.0**; no contract change.

### Added

- Large collections (500 NFTs and more) are read through the read-only RustCore API
  (`https://api.rustcoremassa.com`, mainnet): their NFTs and holders arrive page by page, with
  the prices of their valid listings. The collection page says when the data was synced and
  offers "Read from the chain"; the app reads the chain, as before, whenever the API is down,
  stale, indexes another Launchpad or doesn't know the collection yet. Smaller collections are
  read from the chain only.
- My NFTs (`/me`) comes from one API request instead of one read per collection, and now lists
  NFTs of imported collections without an owner index too; "Read from the chain" is there as
  well.
- Public API page (`/api`, in the footer): base URL, rules, rate limit, conventions,
  pagination, errors, every endpoint with a live example, and a paging example in JavaScript.
- A "Back to top" button in the bottom-right corner once a page is scrolled down.

### Changed

- A collection page shows its whole layout at once, with placeholders (NFT tiles included)
  where data is still loading; coming from the collections list, its name, logo and banner
  appear right away. The collection's state is read alongside its registry record.
- The Core Keepers section on the home page is there from the first frame (name, logo and
  description ship with the app; the chain's record replaces them once read); only the mint
  progress, price, fees and discount show a loading effect. Its three reads run in parallel.

## [1.4.0] — 2026-10-24

Works with the Launchpad contract **v1.4.0** (new: the holder discount). On older contracts
the app shows the fees as before, without any discount.

### Added

- Holder discount: whoever holds at least one NFT of the collection named by the admin pays the
  platform fees less a percentage (10% planned for the RustCore collection; the contract caps it
  at 50%) — token and collection launches, imports, and the presale and marketplace fees, fixed
  with the discount when a presale or a listing is created. Holding is read from the
  collection's standard MRC721 balance when the fee is charged; deposits and storage are never
  discounted. Contract: `setHolderDiscount` (admin), `holderDiscount`, `getHolderDiscount`.
- The launch, import, presale and listing forms show the discounted fee next to the full one,
  and how to get the discount; the discount collection's page says what its NFTs give.
- `/admin`: a Holder discount card (collection address and percentage, empty address = off) and
  the discount in the status.
- Home page: the RustCore membership collection — live mint progress (re-read every 30 s),
  price, NFTs left, the limit per wallet, a mint button, and what holding one gives (the
  discount with the fees it lowers, support for development, resale on the marketplace). It
  shows the collection the holder discount names, or the one announced for the network before
  that (`membershipCollection` in networks.ts) — on mainnet, Core Keepers
  (`AS125HSzXL9sphoniiqezuYKX3mGNuuS19yLQKvaJUGyEkfALpVTB`).
- RustCore Wallet in the Connect dialog (its browser extension, through wallet-provider's new
  RustCore provider, not yet in wallet-provider 3.3.1: until that update it shows its install
  link). Disconnecting the site in the wallet disconnects the app too; an account without a name
  shows its short address in the wallet menu.

### Fixed

- Token and collection banners now span the whole width of the page's header card (they stopped
  48 px short of the right edge) and are taller (260 px, 160 px on phones); the banner field
  suggests a 4:1 image.
- Right after a launch, the new token's or collection's page failed with "Not found: Account …"
  until the transaction was final (~45 s): the app read the contract's code and storage from the
  final state, which doesn't hold it yet. Every read now uses the same (candidate) state as the
  contract calls, so a page shows what a transaction did as soon as it executed.

## [1.3.2] — 2026-10-17

Works with the Launchpad contract **v1.3.1** (unchanged), live on mainnet since 2026-10-17: the
upgrade from v1.0.0 ran after the 72-hour public delay. From this release on, the app and the
contracts package share one version number; the contract's on-chain `VERSION` changes only with
its code, so the contracts of 1.3.2 build to the same bytecode as v1.3.1.

### Changed

- Massa libraries updated: `@massalabs/massa-web3` 5.4.0 (support for the MAIN.5.1 node API,
  operation status no longer stuck on "in pool", operations above the maximum size refused
  before signing) and `@massalabs/wallet-provider` 3.3.1 (Bearby: paginated storage reads and the
  same operation status fix). The contracts are built from the same sources and libraries:
  their bytecode is unchanged.
- The README says the Launchpad contract v1.3.1 is live on mainnet.

### Added

- `npm run upgrade -- cancel` (in `smart-contract/`) withdraws a pending upgrade of the
  Launchpad; `docs/RELEASING.md` describes it, and the snapshot to retake right before running
  an upgrade.

## [1.3.1] — 2026-10-14

Works with the Launchpad contract **v1.3.1** (mainnet: upgrade from v1.0.0 through the 72-hour
delay; the v1.2.0 upgrade proposed on 2026-10-12 is replaced, never executed). It brings the
fixes of the security audit of 2026-10-11 on top of 1.2.0. On older contracts the app reads
listings without their royalty, as before.

### Added

- **Listings** tab on the dashboard: every NFT you listed, active or inactive, with Cancel for
  the inactive ones.

### Changed

- **The royalty is fixed when an NFT is listed**, like the marketplace fee: a collection owner
  who raises the royalty or changes its receiver afterwards no longer reduces what the seller
  of an existing listing gets. Listings made before v1.3.1 still pay the collection's current
  royalty, and show it. The NFT page shows the listing's own royalty.
- A listing that can't be bought now (the NFT left the seller, the approval was withdrawn, it
  expired…) shows as **Inactive**, with the reason, on the NFT page. Its seller is told when it
  would turn buyable again by itself at its old price, for example if the NFT comes back to
  their wallet, and can cancel it. The NFT's new holder sees the sell form instead of the old
  listing (listing removes it).
- Public mint is offered only for collections whose current code is a RustCore template, and
  not on RC-Collection v1. Other code could keep the MAS sent.
- Imported projects: the **Imported** badge is a warning, "Original code" reads **Unchanged
  since import**, and a **Look-alike symbol** badge flags a well-known token's symbol or unusual
  characters. An imported token's page says when a token launched here, or a reserved symbol,
  has its symbol.
- Presales of imported tokens, or of tokens with mutable code, warn contributors (and the
  creator, in the wizard) that a code change could stop their claims.

### Security

- Launchpad contract **v1.3.1**: `createPresale` refuses a rate for which hard cap × rate
  doesn't fit in 256 bits. The multiplication wrapped around silently, so an absurd rate could
  pass the escrow check with tokens owed to an earlier presale of the same token. The presale
  form checks it too.
- Bidi controls and invisible characters (U+202A–U+202E, U+2066–U+2069, U+200B, U+200E, U+200F,
  U+061C, U+FEFF) are removed from names, symbols, descriptions and NFT metadata before they're
  shown, so an imported name can't read as another one.

## [1.2.0] — 2026-10-12

Works with the Launchpad contract **v1.2.0** (mainnet: upgrade from v1.0.0 through the 72-hour
delay). On older contracts the app hides tokenomics and removals (tokenomics alone work from
v1.1.0). The app's version now follows the contract's.

### Added

- **Tokenomics on token pages**: the token's owner declares how the supply is split — up to 30
  parts, each with a purpose, a percentage or an amount, an optional one-line description
  (vesting, lock…) and an optional address holding it. The parts must add up to 100% of the
  supply (the max supply for mintable tokens), checked by the contract. The token page shows them
  as a donut chart with the list of parts and the live balance of each address named, and a note
  when the supply changed since the declaration. Declared at launch (an optional "Distribution"
  section in the wizard, with quick-start templates) or anytime from the token page; only the
  storage is paid, no Launchpad fee. The Launchpad doesn't enforce the locks or vesting the
  parts describe.
- **Removal by the admin**, for offensive tokens and collections: on the Admin page, next to
  Hide, **Remove** deletes a project from the registry for good, after typing its symbol. Its
  address can never be imported again and a launched token's symbol becomes free; its contract
  stays on-chain, untouched. A token with an open presale can't be removed (cancel it first);
  a removed collection's listings become invalid and anyone can clean them up, the storage
  going back to the sellers. Its page says it was removed; a removed token's presale page still
  lets contributors claim or refund.
- Launchpad contract **v1.2.0** (from v1.0.0): `setTokenomics`, `getTokenomics`, an optional
  last argument of `createToken`, `removeProject` and `isRemoved`. `getProjects` pages count ids
  (removed projects leave gaps); existing records and calls are unchanged.

### Fixed

- Some refusals reached the app as "VM instance error: error: …" and were shown as raw
  technical text instead of the contract's reason.

### Security

- **RC-Collection v2**. In v1 (and in the MRC721 of `@massalabs/sc-standards` 1.3.0 it builds
  on), anyone could make themselves approved for NFTs not minted yet and take each one right
  after its mint. v2 accepts only valid addresses as operators and approved addresses, approves
  only existing tokens, and clears any approval left on an id when it's minted. No collection
  had been launched on mainnet with v1.
- The app launches only from the newest template of each kind, so collection launches stay
  paused until the Launchpad's admin adds RC-Collection v2 (`setTemplate`). "Download original
  code" finds a template's source by its hash, whatever version number the Launchpad gave it.

## [1.0.1] — 2026-10-08

Works with the Launchpad contract **v1.0.0** (unchanged).

### Changed

- The Launchpad is live on DeWeb, served by Massa's official gateway; the README lists its
  official address. The footer's links to the RustCore site and RustCore Wallet point to that
  gateway too.

## [1.0.0] — 2026-10-05

The first release, on Massa **mainnet** (buildnet only in development builds). It works with the Launchpad
contract **v1.0.0** at `AS1LbJFfhZpq8DehV7Uw5XQxCyfXtwgUUoiZSTsHcyhEGB7RPWyP` (mainnet). Fees on
mainnet: token launch 100 MAS, collection launch 200 MAS, import 50 MAS, presale 2% of the MAS
raised, marketplace 1% of each sale. Not independently audited yet.

### Added

- **Token launch**: an MRC20 token (RC-Token template v1) in one transaction — name, symbol,
  decimals, supply, optional minting up to a cap, optional burning, mutable or immutable code.
  The creator owns the contract and the whole supply. Symbols are unique across launches;
  well-known ones (MAS, USDC, WETH…) are reserved.
- **Collection launch**: an MRC721 collection (RC-Collection template v1) with metadata in one
  IPFS folder or a link per NFT, owner mint, optional public mint at the creator's price with a
  per-wallet limit, metadata freeze and a royalty. A guide in the wizard shows how to prepare
  the metadata (folder layout, an example `1.json`), and the app shows what it read from
  `1.json` before the launch.
- **Import** of tokens and collections already deployed, by their owner.
- **Explore** tokens and collections with filters, categories and search, read straight from
  the Launchpad contract — no backend.
- **NFT marketplace**: list, change the price, cancel, buy. No custody. Each sale pays the
  creator's royalty and a marketplace fee (1%, capped at 5%), fixed when the NFT is
  listed; the seller sees what they'll receive before listing. Stale listings can be cleaned up by anyone, their
  storage going back to the seller. A purchase carries the price the buyer saw.
- **Token presales**: soft and hard cap, per-wallet limits, start and end; contributions held in
  escrow by the contract; claims on success, refunds on failure or cancel. The presale fee is
  fixed when the presale is created.
- **Dashboard**: your tokens, collections, NFTs and presale contributions; edit a project's
  description, logo and links; download the original contract code as a zip that rebuilds to
  the bytecode on-chain.
- **Admin page**, only for the admin wallet (or the one offered the role): version, fees,
  balance, templates and any pending upgrade. A pending upgrade is announced to everyone on
  every page. The admin can pause, set fees (presale fee at most 10%, marketplace fee at most
  5%), withdraw the fees collected (only those), verify or hide projects, reserve symbols, add
  template versions, upgrade the Launchpad through a 72-hour public delay, and hand the role
  over in two steps.
- Wallets: Bearby, Massa Station and MetaMask (Massa Snap). Nothing connects until you click
  **Connect wallet**.
- Every write is simulated before your wallet signs it; costs are shown first and unused
  storage MAS are refunded by the contract.
- Development mode (`npm start`): links to this machine over http and a local IPFS node.
- `npm run verify` (in `smart-contract/`) checks the contracts on-chain against the source,
  read-only.
- Release workflow: tests, production build, boot check, contract build and tests, then a
  GitHub Release with the app and the compiled contracts and their checksums.

### Security

- Internal security review of the Launchpad and the templates. Fixed before release: a
  reentrancy path through imported contracts into the payment accounting, a presale fee the
  admin could change after contributions, a price a seller could raise under a buyer, a
  one-step admin transfer, and upgrade storage paid from escrow. The app launches only from
  templates whose source it ships, checked by hash.

[1.11.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.11.0
[1.10.2]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.10.2
[1.10.1]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.10.1
[1.10.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.10.0
[1.9.1]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.9.1
[1.9.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.9.0
[1.8.2]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.8.2
[1.8.1]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.8.1
[1.8.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.8.0
[1.7.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.7.0
[1.6.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.6.0
[1.5.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.5.0
[1.4.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.4.0
[1.3.2]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.3.2
[1.3.1]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.3.1
[1.2.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.2.0
[1.0.1]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.0.1
[1.0.0]: https://github.com/RustCoreMassa/rust-core/releases/tag/v1.0.0
