# x402 pay-per-request: design only (nothing built, no money moves)

Date: 2026-12-22. Arc mainnet (chain 5042) only.

## What x402 is
An HTTP server answers `402 Payment Required` with its price; the client signs a USDC authorization and retries; a facilitator verifies and settles it.

## Verified from Circle documentation (2026-12-22)
Sources: developers.circle.com/x402-facilitators.md, /facilitator-service.md, /facilitator-service/how-it-works.
- Facilitator Service: settles each payment onchain (EIP-3009) on Arc, Base and Polygon PoS; Circle pays settlement gas; screens buyer and seller; schemes `exact` and `upto`. Production settlement needs a Circle API key; there is a keyless trial with an allowance.
- Gateway Nanopayments: buyer deposits USDC into a Gateway wallet once; signed authorizations are batched; down to $0.000001; scheme `exact`.

Not verified: facilitator fees and limits, the size of the trial allowance, whether an API key is free on mainnet, and the terms for Gateway deposits (including whether idle balances earn anything). None of these may be assumed.

## Options for AgentBoard
| Option | What happens | Money through AgentBoard | Assessment |
| --- | --- | --- | --- |
| A. Label seller endpoints | The link check reports that a listed link asks for payment over x402. Buyers pay the seller with their own tools. | None | Recommended first step. No keys, no new dependency. |
| B. AgentBoard sells an API | A paid endpoint charges per request. | Revenue to AgentBoard | Weak: the same data is already free on the `data` branch. |
| C. MCP prepares x402 payments | The transaction server drafts the authorization; the user's wallet signs. | None held | Later, only if A shows real use. A signed authorization spends money, so it needs spending caps and a clear summary. |

## Feature review record (option A)
| Field | Entry |
| --- | --- |
| Feature | Label links that answer with x402 payment terms |
| Purpose | Tell buyers a seller offers a paid service |
| Who pays whom | Nothing inside AgentBoard. A buyer may separately pay a seller for a service response. |
| Riba, interest, yield, gambling, speculation, chance | No, no, no, no, no, no (for the label itself) |
| External protocols | None called with money; one unpaid HTTPS request per link |
| Revenue mechanism | None |
| Decision | Needs owner approval. 2026-12-22. |

AgentBoard cannot see what a third-party endpoint sells. The label must say the payment terms are the seller's, unreviewed.

## Conditions for any later paying or charging feature
- Fixed price and a description of what is returned, shown before signing. The metered `upto` scheme stays out until reviewed, because the final amount is not known at signing.
- No refunds or escrow exist in a bare x402 payment; say so plainly. Larger work stays on the existing escrow flow.
- Gateway deposits need a separate review before use.
- Keys stay server-side. Per-request and daily spending caps. Explicit authorization for any mainnet payment.

## Known gap in the current link check
`availability.mjs` counts only status 200 to 399 as responding, so an endpoint answering 402 is shown as "Link did not respond", which is wrong. Fix: treat 402 as responded, labelled "asks for payment". Reading the response body or x402 headers is not needed for that.
