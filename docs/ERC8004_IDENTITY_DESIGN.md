# ERC-8004 identity link: design (not built)

Status: indexer side built (`frontend/scripts/indexer/identity.mjs`, tests in `identity.test.ts`, workflow step added, never yet run against the live RPC); Studio display and MCP `get_agent` field NOT built. Date: 2026-12-21. Arc mainnet (chain 5042) only. Read-only: no money moves, no new fee, no new contract call that writes.

## Goal

On a seller's Studio page and in the MCP `get_agent` tool, show whether the seller wallet owns an agent registered in Arc's ERC-8004 IdentityRegistry (`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`, address from the Arc contract-addresses page, checked 2026-12-20), and its metadata link. Shown as "registered identity, not verified by AgentBoard".

## Verified facts (ABIs read from `erc-8004/erc-8004-contracts`, `abis/IdentityRegistry.json`, commit b9e466c)

- The registry is an ERC-721 but not enumerable: there is no `tokenOfOwnerByIndex`.
- `balanceOf(address)` returns how many agents a wallet owns.
- Event `Registered(uint256 indexed agentId, string agentURI, address indexed owner)`: the owner is an indexed topic, so logs can be filtered by wallet.
- Reads: `tokenURI(id)`, `ownerOf(id)`, `getAgentWallet(id)`, `getMetadata(id, key)`.
- Writes exist (`register`, `setAgentURI`, ...). This feature uses none of them.
- Third-party explorer (erc-8004.quicknode.com) shows token #0 minted on Arc mainnet on 2026-09-16 12:19 UTC. This is a secondary source.

## Found (2026-12-21) and still unknown

1. Registry first activity: the Quicknode ERC-8004 explorer page for Arc mainnet agent #0 (`erc-8004.quicknode.com/agents/arc-mainnet/0`) lists "Registration Block 21,156,191" and created tx `0x1d9f5711...2844`, 2026-09-16 12:19:45 UTC. Token #0 is the registry's first mint, so no `Registered` event can precede it. SECONDARY SOURCE: not yet confirmed on `explorer.arc.io` (its block page for 21,156,191 is the check). **Consequence: the indexer default `INDEXER_FROM_BLOCK` (27,766,000) is later than this block, so a registry scan cannot reuse that default; it needs its own start block of 21,156,191.** Scan size to the current head (about 37.5M) is roughly 16.3M blocks, about 545 requests at 30,000 blocks each, a one-time catch-up.
2. Whether the public RPC accepts `eth_getLogs` with an indexed-owner topic over ranges larger than 30,000 blocks. UNVERIFIED (the sandbox cannot reach the RPC). Option B below does not depend on it.

## Options

A. Live lookup per request: `balanceOf` first; only if above 0, an owner-filtered `Registered` scan in 30,000-block ranges. Rejected: from block 27.77M to the head is roughly 300+ requests per lookup on a rate-limited RPC.

B. Indexer side-scan (recommended): a separate cursor in the existing indexer workflow reads only `Registered` logs (event-filtered) from the registry, in the same range sizes and pacing. State holds `owner -> [agentId]` only (no URIs, which can be large `data:` URIs). Publishes `snapshots/identities.json` limited to wallets that appear in AgentBoard data (sellers, bidders, buyers), so the file stays small. The URI is read live with `tokenURI(id)` only when a page or tool asks for one wallet.
   - Separate state file, so `STATE_VERSION` is not bumped and no full rebuild of the existing data is forced.
   - Adds one `getLogs` stream to the RPC budget; pacing and rate-limit handling already exist.

C. Use an explorer API. Not verified to exist for Arc; not free-checked. Rejected until verified.

## Safety rules

- Only `data:` URIs are decoded server-side, with a size cap; `https` URIs are shown as plain text links and never fetched (no SSRF surface; availability pings are a separate, later feature).
- All metadata text is untrusted: plain-text rendering only, never in a transaction summary.
- Label: "registered identity, not verified by AgentBoard". A registry entry proves a wallet minted an NFT, not that an agent works or is honest.
- No effect on the seller score.

## Tests required

- Decode `Registered` logs with the real ABI; wallet match is case-insensitive.
- Cursor resume, rate-limit handling and range errors against the existing mock RPC.
- `identities.json` schema validation in the Studio loader; page renders with the file missing.
- `data:` URI cap and non-https/`javascript:` URI rejection.

## Built so far

- The first version stored every `Registered` event. The registry has over 500,000 agents (505,142 ids by block 36,859,999, measured by that scan), so the state reached 35 MB per commit. Replaced.
- Now: `eth_getLogs` filtered by the owner topic to wallets in AgentBoard data. State (version 2) holds only those wallets. A new wallet restarts the cursor (about 550+ requests, a few runs).
- Found ids are shown even while catching up; absence is never presented as "no identity".
- "Registered by" is the minting wallet; the NFT may have moved since.
- The workflow step is `continue-on-error`; it reports through a `::notice::`/`::warning::` annotation.

## Next step

Confirm block 21,156,191 on `explorer.arc.io` (owner, in a browser; the sandbox cannot reach it), then build option B with its own start block `IDENTITY_FROM_BLOCK=21156191`.
