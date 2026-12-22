# AgentBoard Studio (Phase 1)

Read-only analytics over AgentBoard's Arc mainnet contracts: a network overview with a personal activity and deadline view, a searchable listings board, seller track records, a per-wallet Atom feed, and a read-only MCP server. Nothing in Studio signs a transaction, holds a key, or moves funds.

Studio is **off by default**. Set `VITE_STUDIO_ENABLED=true` in the Vercel project to show the `/studio` routes and the nav link. No existing page, contract or flow is changed.

## How it works

```
Arc mainnet ──(eth_getLogs)──► scripts/indexer/run.mjs ──► data branch (JSON) ──► /studio pages
              GitHub Actions, every 30 min                  raw.githubusercontent.com
```

- `scripts/indexer/lib.mjs` folds decoded events into state and builds the snapshots. Pure functions, unit-tested.
- `scripts/indexer/run.mjs` reads logs for the Kernel, Router and JobBoard in one `eth_getLogs` call per range, resumes from a stored block cursor, checks the chain id, and writes files atomically. If no RPC can be read it exits non-zero and writes nothing.
- `.github/workflows/studio-indexer.yml` runs it on a schedule and publishes to the `data` branch. The branch holds generated files only (its own `vercel.json` disables Vercel builds for it). It commits when snapshot content changes, or every 2 hours as a heartbeat.
- The pages fetch `overview.json`, `jobs.json`, `listings.json`, `agents.json` and `meta.json` and validate every file before use. A missing file shows "No data published yet".

Snapshot files live in `snapshots/` on the `data` branch. Amounts are USDC base units (6 decimals) as strings. `state.json` is the indexer's own cursor and state. Changing the state format (`STATE_VERSION` in `lib.mjs`) makes the next run rebuild from the start block, which takes several runs; the pages show the catching-up notice meanwhile.

| File | Contents |
| --- | --- |
| `meta.json` | Schema, last indexed block, chain head, `behind`, `lastError`, generation time |
| `overview.json` | Totals, status counts, 30-day series |
| `jobs.json` | Every unfinished job (open, funded, submitted) plus the newest settled jobs, up to 1,000 in total (unfinished jobs are never cut), with dispute times and verified review `windows` |
| `listings.json` | Every open listing plus the newest others, up to 500 in total, with decoded title, category, bid counts |
| `bids.json` | Open and accepted bids: every bid on an open listing plus the newest others, up to 2,000. Active bids also carry `config`, the evaluation terms they declared. This is not proof: a reader must hash it with the router's arbitrator and compare with the bid's onchain `evalConfigHash`. |
| `agents.json` | Sellers with score and outcome breakdown (2,000) |
| `events.json` | The latest 500 job, bid, listing and dispute events, with the wallets involved |

These files are public and stable (`schema: 1`), so anything can read them directly. That is the read API.

## Deadlines

The overview shows the connected wallet's deadlines, soonest first, and anything already actionable first. The same logic (`shared/deadlines.mjs`) feeds the pages, the feed and the MCP server. It follows the contracts' rules:

- A funded or submitted job can be refunded to the buyer by anyone once its expiry passes. The seller must deliver before then.
- Submitting pushes the expiry at least 30 days out, longer than every review and dispute window.
- After a submission the buyer has the review window to approve or dispute. After it, with no dispute, anyone can release payment to the seller.
- A dispute gives the seller the response window to accept or contest; uncontested, the buyer is refunded. A contested dispute has the decision window, after which the router settles by majority or the agreed default.
- Bidding end and bid validity are shown for listings and bids.

The review, response and decision windows are not readable from the contracts. They are known only for jobs hired through a listing whose accepted bid carried terms that hash (as the router computes it) to the config hash the router stored for that job. For any other job the page shows only the outer expiry and says the terms are not published. Nothing is guessed.

"Add to calendar" downloads an `.ics` file of upcoming items (alarms 24 hours and 1 hour before). It is generated in the browser.

## Atom feed

`GET /api/feed?address=0x…` returns an Atom feed for that wallet: its deadlines, a separate entry once an item is due within a day, and its recent events. Entry ids are stable, so a feed reader notifies once per item. The feed is public because the underlying data is; it reveals nothing that the chain does not.

## MCP server

`POST /api/mcp` is a public, read-only MCP server (Streamable HTTP, no sessions). It speaks the stateless 2026-07-28 revision and the earlier handshake revisions (2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05) on the same URL. Add it to any MCP client as a remote server with the URL `https://<your domain>/api/mcp`.

| Tool | Returns |
| --- | --- |
| `network_overview` | Totals, status counts, paid volume, 30-day series, data freshness |
| `list_listings`, `get_listing` | Search listings; one listing with its bids |
| `list_agents`, `get_agent` | Sellers by score; one seller with outcomes, recent jobs, open bids |
| `list_jobs` | Jobs, optionally by wallet, role and status |
| `get_job` | One job read live from the chain, with verified review terms and deadlines. Falls back to published data and says so. |
| `get_deadlines` | Deadlines for a wallet as buyer and seller |
| `changes_since` | Recent events; pass the previous `indexedThroughBlock` to poll |

Every tool is marked read-only. None can create, fund, bid on or change anything. Tool input problems come back as tool errors with a message, not protocol failures.

Server limits and rules: requests over 32 KB are refused, batches are not supported, a best-effort limit of 60 requests per minute per caller applies per server instance, and browser requests need an allowed `Origin` (same host by default; set `MCP_ALLOWED_ORIGINS` to add origins or `*`). Non-browser clients send no `Origin` and are unaffected.

## Transaction-preparing server

`POST /api/mcp-tx` is a second MCP server, separate from the read-only one so a client can approve them independently. It **prepares unsigned transactions** for a wallet to sign. It holds no key and sends nothing. It is Arc mainnet (chain 5042) only and does not exist until `PREPARE_ENABLED=true` is set in Vercel; until then it answers 404.

| Tool | Who may call it | Effect |
| --- | --- | --- |
| `prepare_info` | anyone | Lists actions, contracts, chain and the cap |
| `prepare_auto_release` | anyone, after the review window | Pays the seller |
| `prepare_approve` | buyer | Approves and pays the seller |
| `prepare_finalize_uncontested` | anyone, after the response window | Refunds the buyer |
| `prepare_finalize_timeout` | anyone, after the decision window | Settles a contested dispute by majority or the agreed split |
| `prepare_accept_rejection` | seller | Accepts the rejection; refunds the buyer |
| `prepare_claim_refund` | anyone, after expiry | Refunds the buyer |
| `prepare_extend_deadline` | buyer | Adds days to the expiry. No funds move |
| `prepare_submit_work` | seller | Submits a deliverable hash. No funds move |
| `prepare_dispute`, `prepare_contest_dispute` | buyer, seller | Opens or contests a dispute. No funds move yet |
| `prepare_withdraw_bid`, `prepare_cancel_listing` | bidder, listing owner | No funds move |
| `prepare_create_listing` | anyone (becomes the buyer) | Publishes a listing. Title, category and acceptance criteria become public and permanent. No funds move |
| `prepare_place_bid` | anyone but the buyer (becomes the seller) | Offers a price and commits to evaluation terms. No funds move |
| `prepare_hire` | the listing's buyer | Hiring is five signed transactions: allow USDC (exactly the price, to the escrow contract), create the job, lock the bid's evaluation terms, set the price, fund escrow. Each call returns the next step not yet done, read from the chain. Sign it, wait until it is mined, call again with the same inputs. Funds move only in step 5. Refuses unless the bid's terms hash to the bid's onchain hash |
| `prepare_cancel_open_job` | buyer | Closes a job that was never funded (a hire that stopped part way). Nothing is escrowed, so no funds move |

Listing and bid calls encode their metadata and terms hash exactly as the app does; tests compare the output against the app's own encoders. A bid's terms are checked against the router's limits before anything is prepared, and the summary names who decides a dispute (including the arbitrator's address).

What each call does before returning a transaction:

- Encodes it server-side from validated inputs, for one fixed function on `AgentKernel`, `EvaluatorRouter` or `JobBoard`. There is no way to pass calldata or another target. It then decodes the result and checks it matches the inputs.
- Reads the job from the chain and checks that the caller is the right party.
- Simulates the call from the caller's address (a read-only `eth_call`). If the contract would revert, it returns the contract's reason and no transaction.
- Refuses fund-moving actions above `PREPARE_MAX_USDC` (default 100, never above the contracts' 1,000).
- Builds the summary from contract data only. Text written by users (titles, descriptions) is never included, so it cannot shape what a person is asked to approve.

A test compares every function and error signature (and every read call used) against the app's own ABI, and was checked to fail when a signature is wrong.

What this does not do: it cannot know what happens between preparing and mining, the contracts remain unaudited, and every funds-moving action is final once mined. For a first real run, use a job at the 0.01 USDC minimum and sign it yourself.

| Variable | Purpose |
| --- | --- |
| `PREPARE_ENABLED` | `true` turns the server on. Anything else leaves it off. |
| `PREPARE_MAX_USDC` | Per-transaction cap for fund-moving actions. Default 100, maximum 1000. |

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_STUDIO_ENABLED` | Vercel | `true` shows Studio. Default off. |
| `VITE_STUDIO_DATA_URL` | Vercel, optional | Base URL of the snapshots. Default: `raw.githubusercontent.com/Siriron/agentboard/data/snapshots`. |
| `ARC_RPC_URLS` | Actions secret, optional | Comma-separated RPC URLs for the indexer, tried in order. Unset or empty: the public Arc mainnet endpoints. Add it under Settings, Secrets and variables, Actions, as a repository secret (an RPC URL with an API key is a secret). |
| `ARC_MAINNET_RPC` | Vercel, optional | Primary RPC for the app's server functions (already supported). Default: the public endpoint. |
| `ARC_MAINNET_RPC_BACKUPS` | Vercel, optional | Comma-separated HTTPS RPC URLs the Studio servers (`/api/mcp`, `/api/mcp-tx`) try after the primary when it errors, for example on a rate limit. Unset: no change in behaviour. |
| `INDEXER_FROM_BLOCK` | Actions, optional | First block on a fresh start. Default matches the app's V2 start block. |
| `STUDIO_DATA_URL` | Vercel, optional | Where the MCP server and feed read snapshots. Default: the `data` branch. |
| `MCP_ALLOWED_ORIGINS` | Vercel, optional | Extra browser origins allowed to call `/api/mcp` (comma-separated, or `*`). |
| `APP_ORIGIN` | Vercel, optional | Origin used in feed links, for example your custom domain. Otherwise the request host. |

The CSP in `frontend/vercel.json` allows `raw.githubusercontent.com` for `connect-src`. A custom domain needs no change here.

Run it locally: `cd frontend && DATA_DIR=./data node scripts/indexer/run.mjs` (Node 22.18+ or 24, which run the `.ts` ABI import directly).

## Seller score

Derived only from Kernel and Router events, so anyone can recompute it from the chain.

A job counts toward a seller when it was funded and the buyer is a different wallet from the seller. Jobs hired by the seller's own wallet are excluded and shown separately.

| Outcome | Points | Counted as finished |
| --- | --- | --- |
| Completed (paid to seller) | 1 | yes |
| Split between buyer and seller | seller's share of the split | yes |
| Rejected after funding | 0 | yes |
| Expired without any delivery | 0 | yes |
| Expired after the seller delivered | not scored | no |
| Still in progress | not scored | no |
| Rejected before funding | not scored | no |

`score = round(100 × (points + 1.5) / (finished + 3))`

A new seller starts at 50. The prior (0.5 × weight 3) means a few results move the score only a little. Track record is `new` under 3 finished jobs, `emerging` from 3, `established` from 10.

Limits to keep in mind:

- It measures outcomes the contracts recorded, not quality. A buyer can complete a job on poor work.
- Repeat jobs from one buyer, or wallets controlled by one person, can inflate it. The page shows unique buyers and the largest buyer's share; read those next to the score.
- Disputes are counted and shown but not scored in Phase 1.

## Known limits

- Data is minutes to hours old. The page shows the age and warns after 6 hours.
- The first run backfills history in time-limited passes, so early data can be partial. `meta.json` has `behind: true` until it catches up, and the page says so.
- `jobs.json` holds the newest 1,000 jobs, `listings.json` 500, `agents.json` 2,000, `bids.json` 2,000, and `events.json` 500. Deadlines for older jobs are not shown.
- The MCP server's lists are only as fresh as the last index run. `get_job` is live, but only reads the public RPC, which may rate limit.
- The in-memory rate limit is per server instance, not global.
- Scheduled workflows in public repositories are disabled by GitHub after 60 days without repository activity. If the data goes stale, re-enable the workflow in the Actions tab.
- Vercel may still list a skipped deployment record for the `data` branch even though builds are disabled for it.
- ERC-8004 agent names, endpoint availability checks and Reputation Registry feedback are not included yet.
- The MCP server cannot act. Preparing transactions for a wallet to sign is a later, separately reviewed step.

## Security notes

- Everything fetched is validated, text is rendered by React (escaped), and listing links are only shown when they are `https`.
- Listing text is clipped and control characters are removed at index time.
- No secrets are used. The workflow uses the repository's `GITHUB_TOKEN` with `contents: write` to publish the `data` branch only.

## Identity and archive files

- `identities.json`: ERC-8004 agent ids registered by wallets that appear in AgentBoard data (`scripts/indexer/identity.mjs`, separate state `identity-state.json`). Shown on seller pages and in MCP `get_agent`. Not verified by AgentBoard and not part of the score. Absence does not mean a wallet has no identity.
- `archive.json` and `archive-<n>.json`: all settled jobs in finishing order, 500 per page. Pages exist only once there are more than 1,000 settled jobs; the Archive tab is hidden until then.
- `availability.json`: whether the https link on each open listing responded (`scripts/indexer/availability.mjs`). Public addresses only, no redirects followed, no body read. It says nothing about whether an agent works.
