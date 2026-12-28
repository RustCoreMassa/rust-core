<p align="center">
  <img src="public/assets/logo.svg" alt="RustCore" width="120" />
</p>

<h1 align="center">RustCore</h1>

<p align="center">
  Self-custodial, verifiable tools for the <a href="https://massa.net">Massa</a> blockchain, in
  one app: launch tokens and NFT collections, trade NFTs, run token presales, and find
  RustCore Wallet, our roadmap and everything we ship — with <b>no backend</b>.
</p>

<p align="center">
  <img alt="Version 1.11.0" src="https://img.shields.io/badge/version-1.11.0-brightgreen" />
  <img alt="Network: Massa" src="https://img.shields.io/badge/network-Massa-red" />
  <img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-blue" />
</p>

<p align="center">
  <b>Open it:</b>
  <a href="https://rustcore.massa.network"><b>rustcore.massa</b></a>
  — live on DeWeb
</p>

---

## Why RustCore

Launching a token or an NFT collection shouldn't mean trusting a company with your project or
your money. RustCore — this app, its Launchpad contract and the tools to come — is built on
four principles:

- **You own what you launch.** Your token or collection is deployed with **you** as its owner
  from the first block. The Launchpad keeps no rights over it: it can't mint, pause, freeze or
  change your contract.
- **No backend, no database.** Everything the app shows is read straight from the blockchain:
  one public Launchpad smart contract (the registry, the marketplace, the presales) and the
  contracts it launched. There is no RustCore server to go down, censor or leak data. Large
  collections (500 NFTs and more) and the marketplace are read faster through the read-only
  [RustCore API](#public-api), a cache of the chain — and from the chain again whenever it is
  down or behind. The other way round, when the chain doesn't answer, the app takes what it
  shows from the API (the registry, collections, presales, tokens, fees, Fair launches and your
  own dashboard), and says so. Checks before a transaction stay on the chain.
- **Everything is verifiable.** Launches use versioned templates whose code is published here
  and whose hash is recorded on-chain. You can download the original code of any launch and
  rebuild it byte for byte. Imported or modified contracts are marked as such.
- **Rules in code, changes in public.** Fees, escrow and refunds are enforced by the contract.
  The Launchpad's own code can only change after a **72-hour public delay**, and its admin can
  never touch presale funds — only the fees collected.

> **Version 1.11.0** ([what's new](CHANGELOG.md)). The Launchpad contract **v1.8.0** is live
> on Massa **mainnet** at `AS1LbJFfhZpq8DehV7Uw5XQxCyfXtwgUUoiZSTsHcyhEGB7RPWyP`, upgraded in
> place (v1.0.0 → v1.3.1 on 2026-10-17, → v1.4.0 on 2026-10-27, → v1.8.0 with presale
> whitelists, vesting and presale tokens taken back by their owner on 2026-11-08), each time
> after the 72-hour public delay. It has not had an independent security audit yet: start with
> small amounts. New in 1.10: **Fair Launch**, memecoins on a bonding curve that list themselves
> on Dusa, with a contract of its own: v1.0.0 at
> `AS12PwFGZtxWWa2KGPPdSoGeYMSNkG74NsuFb3SAdz3U52L1twTp3` (no upgrade function, not audited yet
> either). New in 1.11: **My Balance** on My dashboard, with prices from Dusa, the RustCore
> API as a fallback whenever the chain doesn't answer, and Fair Launch **v1.1.0** at
> `AS1X7qbtBggyX6vedYuy31afGv4vt5SvHzK65g8DUkEzLrKkAa8R` for the launches from #3: their Dusa pool is
> created with the launch and the token goes only to wallets until the move, so nobody can keep a
> launch from listing itself (v1.0.0 keeps trading its own).

## What you can do

| | |
|---|---|
| 🪙 **Launch a token** | An MRC20 token in one transaction: name, symbol, decimals, supply, optional minting up to a cap, optional burning. You own the contract and the whole supply. |
| 🖼️ **Launch a collection** | An MRC721 NFT collection: metadata on IPFS, owner mint, optional public mint at your price, a per-wallet limit, and a royalty on every sale. |
| 📥 **Import** | List a token or collection you already own and deployed elsewhere. |
| 🛒 **Trade NFTs** | List, buy and cancel on the marketplace. No custody: the NFT stays in your wallet until it's sold. A small marketplace fee and the creator's royalty, nothing else. |
| 💱 **Trade on Dusa** | Your token's pools on Dusa, Massa's exchange, with their price; create a pool and add liquidity from the token's page. |
| 🚀 **Run a presale** | Sell your token for MAS with a soft and hard cap, optionally to a whitelist first and with vesting for the tokens. Success: contributors claim their tokens. Failure: they take their MAS back. Nobody can touch the MAS in between. |
| 📊 **Tokenomics** | Show how your token's supply is split — team, liquidity, community… — as a chart on its page, with the live balance of each address you name. Declared at launch or anytime later; checked to add up to the supply. |
| 👛 **My dashboard** | Your MAS and every token of RustCore you hold — launched, imported (marked) or a Fair launch memecoin — valued with prices from Dusa, with a ring of how your total splits; your NFTs; then your launches and imports, listings and presales. |
| ✏️ **Edit & download** | Change your project's description, logo and links anytime, and download the original contract code as a zip. |
| 🎢 **Fair launch** | A memecoin in one transaction, no capital needed: 1 B tokens, no owner. 800 M sell on a bonding curve whose price rises with each buy; when it sells out (at the earliest a set time after its launch, 24 h on mainnet), the contract lists the token on Dusa by itself with the last 200 M tokens and the MAS raised, and locks that liquidity for good. The Dusa pool is created with the launch and, until the move, the token goes only to wallets, so nobody can block it; a curve still not on Dusa a week after selling out takes sells again. Each launch has a live price chart, its trades and its top holders, all read from the chain. How it works: [docs/FAIR_LAUNCH.md](docs/FAIR_LAUNCH.md). |
| 🔒 **Mutable or immutable** | Choose at launch whether you can ever upgrade your contract's code. Immutable means nobody — you included — can change it. |
| 🏠 **RustCore, in one place** | The home page gathers what the RustCore site used to show: RustCore Wallet and where to get it, the Core Keepers membership NFT, the fees, what shipped, the roadmap and the FAQ. New tools join this app as they ship. |

## Getting started

1. **Install a Massa wallet**: [RustCore Wallet](https://wrustcore.massa.network) (also a
   browser extension, on the
   [Chrome Web Store](https://chromewebstore.google.com/detail/rustcore-wallet/djhcnkifdfjcbbfibopdhfkepiilhabf)
   and [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/rustcore-wallet/)),
   [Bearby](https://bearby.io), [Massa Station](https://station.massa.net/) or MetaMask with the
   [Massa Snap](https://snaps.metamask.io/snap/npm/massalabs/metamask-snap/).
2. **Have some MAS** on Massa mainnet for the fees and storage, and keep your wallet on
   mainnet. (Developers can run the app locally against buildnet, the test network — see
   [CONTRIBUTING.md](CONTRIBUTING.md).)
3. **Open RustCore** at **`rustcore.massa`** — click
   [rustcore.massa.network](https://rustcore.massa.network) (Massa's official gateway) or open
   `rustcore.massa` through any DeWeb gateway or [Massa Station](https://station.massa.net/) —
   then click **Connect wallet** and pick your wallet.
4. **Create** a token or a collection from the menu, or browse **Tokens**, **Collections**,
   **Marketplace** and **Presales**. Your token balances, NFTs, launches and contributions are
   under **My dashboard**.

RustCore is hosted on [DeWeb](https://docs.massa.net/docs/deweb/home), Massa's
decentralized web: its files are stored on-chain, so there is no RustCore web server to take
down or tamper with.

## Fees

The Launchpad charges only five operations; everything else costs only the Massa network fee
and the storage your transaction uses (shown before you sign, the unused part refunded).

| Operation | Fee on mainnet |
|---|---|
| Launch a token | 100 MAS |
| Launch a collection | 200 MAS |
| Import a token or collection | 50 MAS |
| Presale | 2% of the MAS raised, fixed when the presale is created (the contract caps it at 10%) |
| Marketplace sale | 1% of the price, fixed when the NFT is listed and paid from the price (capped at 5%); plus the creator's royalty, at most 10% |

On top of the fee, a launch pays the storage of its new contract (about 4–5 MAS). The values
live in the Launchpad contract (its `config`, readable by anyone) and may change; each
operation shows its cost before you sign, and a change never reaches presales or listings
already created. The launch and import fees have no cap in the contract: they follow the price
of MAS, and every change is announced publicly first. A transaction can never take more MAS
than your wallet showed you.

**Fair launch** (in the Fair Launch contract's config, readable by anyone): 50 MAS to launch
a memecoin (less the holder discount below) plus the storage of its Dusa pool (~9.4 MAS, kept
by Dusa), 1% of every buy and sell on the curve, and 2% of the MAS raised when it moves to Dusa. The MAS in a curve belongs to its holders: the admin can
withdraw only the fees.

**Holder discount** (Launchpad v1.4.0): whoever holds at least one NFT of the RustCore
collection, **Core Keepers** (`AS125HSzXL9sphoniiqezuYKX3mGNuuS19yLQKvaJUGyEkfALpVTB`), when
they pay gets **30% off** each fee above (the starting rate; it may change) — the presale and
marketplace fees are fixed with the discount when the presale or the listing is created. Storage and deposits are never
discounted. The collection and the percentage are in the contract (`holderDiscount`, readable
by anyone; the admin can set up to 50%), and the money from the collection supports
the Launchpad's development.

## Your security & privacy

**What the Launchpad can and can't do**

- It deploys your contract with you as its owner. After that it can't mint your tokens, move
  your NFTs, change your code or take ownership.
- It holds MAS only in escrow (open presales) and in transit (a purchase pays the seller and
  the royalty in the same transaction). Its admin can withdraw **only the fees collected**: no
  function lets it move escrowed MAS. A presale or a listing keeps the fee in force when it was
  created, and a listing keeps the creator's royalty too, so a later change never reaches them.
- Its admin can mark projects as **verified**, **hide** scams from the lists (their contracts
  keep working), **remove** offensive projects from the registry for good (their address can't
  be imported again; their contracts still keep working, and a removed token's presale still
  refunds or pays out), reserve well-known symbols and pause new launches and trading. Refunds,
  claims and cancels keep working while paused. It can also cancel a presale that hasn't been
  closed yet (contributors then take their MAS back) and add a new template version, used by
  new launches from then on (the app launches only from templates whose source it ships).
- A change of the Launchpad's code is announced on-chain and can run only 72 hours later, so
  anyone can see it coming — every page of the app shows a notice while an upgrade is pending.

**What goes over the network — the complete list**

| Destination | Why |
|---|---|
| The DeWeb gateway you open RustCore from | Delivers the app itself. Some gateways add their own "hosted on chain" label to the page; the app's security policy blocks its script, so it stays hidden. |
| `mainnet.massa.net` / `buildnet.massa.net` | Massa's public nodes: every read (Dusa's pools included), and the transactions you sign. |
| Your wallet | Only after you click **Connect wallet**: the RustCore Wallet / Bearby / MetaMask extensions inside your browser, and Massa Station's local server (`station.massa`, `localhost:8080`). Nothing connects on its own. |
| `api.rustcoremassa.com` | The read-only RustCore API (mainnet): `/status`, the holders and listing prices of collections of 500 NFTs and more, the marketplace's listings, an NFT's older sales, and the NFTs your address holds (My NFTs); and, only when the chain doesn't answer, the lists of tokens and collections, a project's record, a collection's NFTs, prices, sales figures and mint settings, presales, a token's contract, holders and tokenomics, the Launchpad's fees and discount, the Fair launches with their trades, and your token balances, launches, listings and presales. Public chain data only, no cookies; like any web server, it sees your IP address. The app falls back to the chain if it doesn't answer. |
| `ipfs.io` | Public IPFS gateway for `ipfs://` images and NFT metadata. |
| The `https://` addresses project owners chose | Their logos, banners, NFT metadata and images. Requested without a referrer or cookies. |

That's all: no analytics, no tracking, no cookies; fonts are bundled. Links to
`explorer.massa.net`, to Dusa (`app.dusa.io`), to project websites and to RustCore's own places
(the wallet, the Chrome Web Store, Firefox Add-ons, GitHub, Telegram, X) open only when you
click them. "Download original code" is built in your browser from files the app ships and the
code stored on-chain.

**Built-in safeguards**

- Every transaction is simulated first: if the contract would refuse it, you see why and
  nothing is sent to your wallet. You see what it costs before signing.
- Nothing is shown as done before the chain has executed it.
- A purchase carries the price you saw: if the seller changes it, the purchase is refused.
- Launches go through only with templates whose source code the app ships (checked by hash).
- Images and metadata are shown as images and plain text, never as HTML; only `https://` and
  `ipfs://` links are accepted, never ones pointing at your computer or your local network.
  Metadata files are read up to 256 KB.
- A Content-Security-Policy lets only the app's own files run code, and the app refuses to run
  inside another website's frame.
- The NFT page tells whether its metadata and image can still change (IPFS and frozen, or not).

**Good to know**

- **`rustcore.massa` is the only official address of RustCore and its Launchpad.** A copy on
  any other address could ask you to sign something else — check the address before connecting
  your wallet. (`wrustcore.massa` is RustCore Wallet; its browser extension is listed only on the
  Chrome Web Store and Firefox Add-ons.)
- **Anyone can launch or import anything.** A token named after a famous project may be a copy:
  check the address, the **Verified** badge and whether the code is **Imported** or
  **Mutable**. A mutable or imported contract can be changed by its owner.
- **A presale is only as good as its token.** The Launchpad guarantees the escrow and the
  refunds; it can't guarantee the project. If the token's code can be changed (imported or
  mutable), its owner could make transfers fail and block claims (on contracts before v1.8.0,
  refunds too): the presale page warns about it.
- **Check a Dusa pool's price before adding to it.** Anyone can create a token's pool at any
  price; the app warns when a pool is far from the presale's price or still empty. On mainnet,
  Dusa keeps all of its pools' trading fees: liquidity providers earn none of them. Dusa's V2
  contracts aren't open source yet, and its external audit (Sayfer, 2024) came before V2.
- The Launchpad hasn't had an independent audit yet (it's on the [roadmap](#roadmap)).

### Verify it yourself

Releases are [published on GitHub](https://github.com/RustCoreMassa/rust-core/releases),
built in public from the source code, with checksums of the app and of the compiled contracts
you can compare against a build of your own and against the code on-chain. See
[how to verify a build](docs/RELEASING.md#verifying-a-build).

## Public API

Everything the Launchpad holds is also served by the **RustCore API**, free, read-only and
without a key: the registry, every NFT of every registered collection with its holder, the
marketplace's listings and sales, and the presales.

- Base URL: `https://api.rustcoremassa.com/api/v1` (mainnet), `GET` only, CORS open.
- Guide: the **Public API** page of the app (`/api`, linked in the footer) — conventions,
  pagination, rate limit (10 requests/s per IP, bursts of 40), every endpoint with an example.
- Reference: [Swagger UI](https://api.rustcoremassa.com/swagger-ui) and the OpenAPI 3.1
  document at [`/v3/api-docs`](https://api.rustcoremassa.com/v3/api-docs).

It is a cache of the chain's final state, up to about two minutes behind: anything that moves
funds must be checked on chain before it is signed, as the app does.

## FAQ

**Who owns my token or collection?** You do, from the first block. Your wallet is written as the
contract's owner in its constructor; the Launchpad only keeps a record of it for the lists.

**Can I change my token after launch?** Its presentation (description, logo, links, category)
anytime. Its name, symbol and decimals never. Its code only if you launched it as **mutable** —
and then the Launchpad keeps only your original code: keep any new code yourself.

**What happens to my MAS in a presale?** It stays in the Launchpad contract until the presale
ends. Soft cap reached: you claim your tokens — all at once, or share by share as they unlock
if the presale has vesting — and the owner receives the MAS minus the fee. Not reached, or
cancelled: you take your MAS back with **Refund**. The owner takes back the unsold tokens (all
of them after a failure or a cancel) with **Take back**. A presale with a whitelist takes MAS
only from the listed addresses until its public phase (if it has one).

**Why do transactions send more MAS than the fee?** Massa charges for the storage a transaction
creates (records, balances, the contract itself). The app sends a little more than needed; the
contract refunds the rest in the same transaction.

**Where are my NFT images stored?** Where you put them — usually IPFS. The Launchpad stores only
the links. Pin your files so they stay online.

## Roadmap

**Phase 1 — Launchpad** *(done)*
- [x] Token launch (MRC20 template) and collection launch (MRC721 template)
- [x] Import of existing tokens and collections
- [x] Registry with filters, search and categories — no backend
- [x] NFT marketplace with royalties and a small fee, no custody
- [x] Token presales with escrow, claims and refunds
- [x] Owner dashboard, edits, original-code download
- [x] Admin page, upgrade timelock, internal security review

**Phase 2 — Mainnet** *(done)*
- [x] Mainnet deployment (Launchpad v1.0.0) and fee values
- [x] Published on DeWeb (`rustcore.massa`)
- [x] Links from the RustCore website

**Later**
- [x] Tokenomics on token pages: the split the owner declares, as a chart, with live balances (v1.2.0)
- [x] Fixes from the internal security audit: RC-Collection v2, royalty fixed in listings,
      presale rate cap, warnings on imports and inactive listings (v1.3.1)
- [x] RustCore NFT collection: a discount on every Launchpad fee for its holders, 30% to start (v1.4.0)
- [x] Presale whitelist and vesting, both optional (v1.6.0)
- [x] Dusa: a token's pools and price on its page; create a pool and add liquidity (v1.7.0)
- [x] Presale tokens go back to their owner in a separate step: a token's code can no longer
      lock refunds (v1.8.0)
- [x] An indexer for very large collections, and a [public API](#public-api)
- [x] RustCore Wallet connection

**Phase 3 — RustCore, one app** *(in progress)*
- [x] The Launchpad becomes RustCore: the website's content (wallet, membership NFT, timeline,
      roadmap, FAQ, donations) moves to the app's home page
- [x] A new matte design and logo
- [x] Explorer links on every address and transaction (1.10)
- [ ] More tools for the Massa ecosystem, in this app

**Phase 4 — Fair launch** *(live)*
- [x] Memecoins on a bonding curve, no capital needed, no owner (contract v1.0.0, then v1.1.0)
- [x] Listed on Dusa by the contract itself, its liquidity locked for good
- [x] Live price chart, trades and top holders, read from the chain
- [x] A least time on the curve before the move to Dusa; Core Keepers discount on the launch fee
- [x] Admin tools: hide a launch (no more buys, sells stay open), settings, fees
- [x] The Fair Launch contract on mainnet (1.10)
- [x] A move to Dusa nobody can block: the pool created with the launch, the token only in
      wallets until then, sells reopened if it still isn't on Dusa a week later (v1.1.0, 1.11)

**Beyond**
- [ ] Independent security audit of RustCore: the Launchpad and Fair Launch contracts

## Community

Questions, ideas, or want to follow what's next? Join the RustCore community on Telegram:
**[t.me/rustcore_massa](https://t.me/rustcore_massa)**. Admins never message you first and
never ask for your private key — anyone who does is a scammer.

## Support the project

RustCore is built in the open. If it's useful to you and you'd like to help fund its
development (an independent audit first), you can send a voluntary donation in MAS or any
Massa token to:

```
AU126s93ZxbT4QUJcZYqsAxyMc3wv8nkHJYKYCtgQyEnZ8VGRM99P
```

Donations are entirely optional and don't unlock any features or lower any fee. Before sending,
always check the address against this README in the official repository — nobody from RustCore
will ever DM you asking for funds or give you a different address.

Not in a position to donate? Starring the repository, reporting bugs and spreading the word help
just as much.

## Contributing

Bug reports, ideas and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for how
to run the app and the contracts locally, and the rules that keep them safe.

## Security

Found a vulnerability? Please **don't open a public issue** — report it privately through
GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
("Report a vulnerability" on the repository's Security tab), with steps to reproduce, and give
us reasonable time to fix it before disclosing it publicly. Funds held by the Launchpad contract
make contract issues the most urgent.

## License

RustCore is **source-available** under the
[Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md) (FSL-1.1-ALv2).

In plain words (the [license text](LICENSE.md) is what legally applies):

- ✅ You **may** read, audit, run, modify and share the code — for yourself, for your company's
  internal use, for education and for research.
- ✅ The tokens and collections you launch are **yours**: running, keeping, rebuilding and
  (if you chose mutable code) upgrading your own contract is a permitted use.
- ❌ You **may not** use it to offer a **competing product or service**: a launchpad,
  marketplace or presale platform that substitutes for RustCore or offers
  substantially the same functionality.
- ⏳ **Each release becomes open source under Apache-2.0 two years after it is published.**

The names **"RustCore"** and **"RustCore Launchpad"** and the RustCore logo are not licensed for
use in other products, including forks.

Copyright © 2026 Whisky098. All rights reserved except as granted by the license.

## Disclaimer

RustCore is provided "as is", without warranty of any kind. Blockchain transactions
are irreversible. Projects launched or imported through the Launchpad are made by their owners,
not by RustCore: a listing, a presale or a **Verified** badge is not investment advice or an
endorsement, and you are solely responsible for what you buy, sell or fund. RustCore is not
affiliated with Massa Labs.
