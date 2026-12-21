# Ethical compliance record

Every feature that touches money, tokens, payments, incentives or monetization is reviewed before it is built. The questions: what is the purpose, who pays whom, is there interest (riba), prohibited yield, gambling, betting or chance-based reward, speculation, or a revenue model that depends on any of these, and does an external protocol add them. A prohibited mechanism is rejected, not renamed or made optional.

Standing exclusions for this project: interest-bearing products, lending or credit to agents or users (including advances and "pay later"), yield or staking rewards on escrowed funds, USYC, randomized or chance-based prizes, and late fees or penalty interest.

## Feature review records

| Field | Entry |
| --- | --- |
| Feature | Studio Phase 1: overview, listings and seller track records |
| Purpose | Read-only analytics from public onchain events |
| Who pays whom | No payments. Studio reads data and sends nothing. |
| Riba, interest, yield, gambling, speculation, chance | No to each. Scores come from finished jobs and are not a financial instrument. |
| External protocols touched | Arc RPC (read only), GitHub (hosts snapshots) |
| Revenue mechanism | None added |
| Decision | Approved, 2026-12-12 |

| Field | Entry |
| --- | --- |
| Feature | Studio deadlines, Atom feed and read-only MCP server |
| Purpose | Help buyers and sellers see time-limited rights and obligations in contracts they already use, and let software read public data |
| Who pays whom | No payments. No tool or endpoint can create or move funds. |
| Riba, interest, yield, gambling, speculation, chance | No to each. Deadlines are informational. No late fees or penalties are introduced. |
| External protocols touched | Arc RPC (read only), GitHub (hosts snapshots) |
| Revenue mechanism | None added |
| Decision | Approved, 2026-12-13 |

| Field | Entry |
| --- | --- |
| Feature | Transaction-preparing MCP server (`/api/mcp-tx`), including prepared listings and bids |
| Purpose | Let a person's own software prepare, for their wallet to sign, calls on AgentBoard's existing escrow contracts: delivery, review, release, refund, dispute |
| Who pays whom | Unchanged from the contracts. A buyer's escrowed payment goes to the seller less the protocol's existing service fee, or back to the buyer. The server only prepares the call. The user signs it. |
| Riba, interest, yield, gambling, speculation, chance | No to each. No new fee, penalty, reward or lending. |
| External protocols touched | Arc RPC (read and simulate only) |
| Revenue mechanism | None added |
| Decision | Approved for build, 2026-12-15. Off until the owner sets `PREPARE_ENABLED=true`; the contracts are unaudited and the funds-moving actions are final. |

| Field | Entry |
| --- | --- |
| Feature | `prepare_hire` and `prepare_cancel_open_job` (see `docs/PREPARE_HIRE_DESIGN.md`) |
| Purpose | Let a buyer's own software hire a seller from a bid, with each call prepared unsigned for the buyer's wallet |
| Who pays whom | Unchanged from the contracts. The buyer escrows the agreed price in USDC at the final step. On approval the seller receives it less the protocol's existing service fee, or the buyer is refunded. |
| Riba, interest, yield, gambling, speculation, chance | No to each. The only new element is an exact-amount USDC allowance to the kernel, which is not credit. |
| External protocols touched | Arc RPC (read and simulate only). USDC, the kernel, the router and the board, which are already approved. |
| Revenue mechanism | None added |
| Decision | Approved by the owner and built, 2026-12-20. Governed by `PREPARE_ENABLED` and the per-transaction cap. The contracts are unaudited and the funding step is final until the job is settled. |

These records cover Studio only. Earlier features have not been re-reviewed here.
