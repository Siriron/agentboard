# Design: `prepare_hire` (status: approved 2026-12-20, built)

Purpose: let a buyer's own software hire a seller from a listing's bid, with every transaction prepared unsigned and signed in the buyer's own wallet. The owner approved this design on 2026-12-20. Decisions: default deadline 14 days, the existing `PREPARE_MAX_USDC` cap, batch variant later. One difference in the build: the cap is checked once, before the first step, rather than at steps 1 and 5, so a hire above the cap is refused before anything is signed.

## What hiring is on the contracts

Five calls, all from the buyer's wallet, in this order (this is what the app's `runHire` does):

| Step | Call | Moves funds? |
| --- | --- | --- |
| 1 | USDC `approve(kernel, price)` | No. Grants the kernel an allowance of exactly the price. |
| 2 | Kernel `createJob(provider, router, expiredAt, description, board)` | No |
| 3 | Router `configure(jobId, terms)` | No. Terms must hash to the bid's `evalConfigHash`. |
| 4 | Kernel `setBudget(jobId, price, 0x)` | No |
| 5 | Kernel `fund(jobId, price, abi.encode(listingId, bidId))` | Yes. Escrows `price` USDC. |

`fund` calls the board hook, which reverts unless the listing is Open, the bid is Active and unexpired, and the job's client, provider, price, evaluator (the router) and config hash all equal the listing and bid. The provider can change the budget of an Open job, but `fund` takes an `expectedBudget` and the hook checks the price, so a changed price makes step 5 revert.

## Proposed tools

1. `prepare_hire(from, listing_id, bid_id, deadline_days?, terms?)`: stateless and resumable. It reads the chain, works out the first step not yet done, and returns one unsigned transaction for it, with `step`, `of: 5`, and what remains. The caller signs it, waits for it to be mined, and calls the tool again. When the job is funded it returns `done` with the job id. One transaction per call keeps every step simulated against real state, which a five-call batch cannot do.
2. `prepare_cancel_open_job(from, job_id)`: kernel `reject` on an Open job. Only the buyer may call it, nothing is escrowed, and the refund is 0. This is the cleanup if a hire stops after step 2, 3 or 4 (for example the bid is withdrawn).

Not proposed now: a single atomic batch through Multicall3From. It means one signature, but it relies on the caller-preserving behaviour of that contract, which has not been checked on mainnet from here. It can be added after one real sequential hire has succeeded.

## Step detection (from chain state only)

1. Read the listing (board `listings`), the bid (board `bids`), kernel `paused`, `minBudget`, `maxBudget`, and the USDC allowance from `from` to the kernel.
2. Find an in-progress job: the buyer's last job id, `keccak256(abi.encode(chainId, kernel, client, clientNonce - 1))`. It is resumed only if it is Open, unfunded, not on a listing, and its provider, evaluator (router) and hook (board) match this bid. Otherwise a new job is started. The summary always says which.
3. Next step: allowance below price means step 1. No job means step 2. Router `configHash` empty means step 3. Budget not equal to price means step 4. Otherwise step 5.

## Refusals (checked before anything is prepared)

`WRONG_ROLE` (`from` is not the listing's client), `LISTING_NOT_OPEN`, `BID_NOT_ACTIVE`, `BID_EXPIRING` (less than 30 minutes of validity left, since five steps take time), `PAUSED`, `PRICE_OUT_OF_LIMITS` (outside kernel min or max), `ABOVE_LIMIT` (price above the server's per-transaction cap, applied at steps 1 and 5), `TERMS_UNVERIFIED` (see below), `BAD_DEADLINE` (outside 1 to 365 days, default 14), `JOB_ALREADY_FUNDED`, `WOULD_REVERT` (the simulation failed, with the contract error explained), `CHAIN_UNAVAILABLE`.

## Terms must be proven, never trusted

The bid's evaluation terms are published only in an event. The server takes them from the bid's entry in the published snapshot, or from the optional `terms` input. In both cases it recomputes the hash with the router's `arbitrator()` and compares it with the bid's onchain `evalConfigHash`. A mismatch refuses with `TERMS_UNVERIFIED`. The app already enforces the same rule ("Do not hire it"). This needs `bids.json` to carry the verified terms. They are public onchain data, so this adds no new exposure.

## What each prepared transaction guarantees

- Targets only the USDC token, the kernel, the router, with fixed functions. No free-form calldata, no other contract.
- The approval spender is always the kernel and the amount is exactly the price, never unlimited. The summary says the allowance stays until `fund` uses it, and `prepare_cancel_open_job` does not revoke it, so the summary also says how to set it back to 0.
- Each transaction is simulated from the buyer's address, decoded back to its inputs, and shown with the same summary format as the existing tools.
- Listing and bid text is untrusted and is shown only in the labelled `requesterContent` field, never in instructions.

## Risks and how they are handled

| Risk | Handling |
| --- | --- |
| Buyer creates another job between preparing and mining, so the predicted id shifts | Steps 3 to 5 read the actual job id, and the bid binding in step 5 reverts on any provider, price or terms mismatch. |
| Seller changes the job's budget after step 4 | Step 5 uses the expected price and the hook checks it. It reverts, and the buyer cancels the open job. |
| Bid withdrawn or listing cancelled mid-flow | Step 5 reverts, nothing is escrowed, `prepare_cancel_open_job` closes the job. |
| Stale approval left after an abandoned hire | Exact-price allowance only, stated in the summary. |
| Snapshot is hours old | `terms` input lets the caller supply terms that are verified by hash. Bid state itself is read live from the chain. |
| Agent signs without reading | Each response names the step, the amount, the seller and the contract, and says funds move only at step 5. |

## Tests planned

The existing fake-chain harness covers step detection and every refusal code. Added cases: resume after each step, a changed budget, a withdrawn bid, wrong role, an unverified terms hash, and a cap on steps 1 and 5. The first real hire is a 0.01 USDC run by the owner, with the transaction signed in their wallet.

## Decisions needed from the owner

1. Approve this design, or change it.
2. Default deadline: 14 days (proposed).
3. Per-transaction cap: reuse the existing `PREPARE_MAX_USDC` for steps 1 and 5.
4. Batch variant: later, after a real sequential hire (proposed).
