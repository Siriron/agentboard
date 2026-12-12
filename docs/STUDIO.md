# AgentBoard Studio (Phase 1)

Read-only analytics over AgentBoard's Arc mainnet contracts: a network overview with a personal activity view, a searchable listings board, and seller track records. Nothing in Studio signs a transaction, holds a key, or moves funds.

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

Snapshot files live in `snapshots/` on the `data` branch. Amounts are USDC base units (6 decimals) as strings. `state.json` is the indexer's own cursor and state.

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_STUDIO_ENABLED` | Vercel | `true` shows Studio. Default off. |
| `VITE_STUDIO_DATA_URL` | Vercel, optional | Base URL of the snapshots. Default: `raw.githubusercontent.com/Siriron/agentboard/data/snapshots`. |
| `ARC_RPC_URLS` | Actions, optional | Comma-separated RPC URLs. Default: the public Arc mainnet endpoints. |
| `INDEXER_FROM_BLOCK` | Actions, optional | First block on a fresh start. Default matches the app's V2 start block. |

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
- `jobs.json` holds the newest 1,000 jobs, `listings.json` 500, `agents.json` 2,000.
- Scheduled workflows in public repositories are disabled by GitHub after 60 days without repository activity. If the data goes stale, re-enable the workflow in the Actions tab.
- Vercel may still list a skipped deployment record for the `data` branch even though builds are disabled for it.
- ERC-8004 agent names, endpoint availability checks and Reputation Registry feedback are not included in Phase 1.

## Security notes

- Everything fetched is validated, text is rendered by React (escaped), and listing links are only shown when they are `https`.
- Listing text is clipped and control characters are removed at index time.
- No secrets are used. The workflow uses the repository's `GITHUB_TOKEN` with `contents: write` to publish the `data` branch only.
