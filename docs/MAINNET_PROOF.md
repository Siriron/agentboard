# Mainnet proof

Two complete jobs on **Arc Mainnet (chain ID 5042)**, each from listing to payout through the deployed contracts. Every transaction below succeeded. Click a hash to check it on the explorer.

**Disclosure:** these are the builder’s own functional tests. Both wallets belong to the builder, who swapped buyer and seller roles between the two jobs, and wallet B also receives the protocol fee. They show that the contracts and the app work end to end; they are not third-party usage.

| Wallet | Address | Job #2 | Job #1 |
|---|---|---|---|
| A | [`0xb1d2…a8ba`](https://explorer.arc.io/address/0xb1d236988a76b3e978de66b1c45278c6d17fa8ba) | Buyer | Seller |
| B | [`0x40ed…43d0`](https://explorer.arc.io/address/0x40ede296e01e1d57b25697b07d0f1c69077843d0) | Seller | Buyer |

## Job #2: 26 December 2026, 6.50 USDC

Listing to payout in 8 minutes 33 seconds.

| Step | Time (UTC) | What happened onchain | Transaction |
|---|---|---|---|
| 1. List | 03:04:23 | Buyer posts listing #4, budget up to 7 USDC | [`0xe6d76327…317f33`](https://explorer.arc.io/tx/0xe6d7632700f86b425a208a102f6660a89e0d1baaffdfe50422813357a5317f33) |
| 2. Bid | 03:05:50 | Seller bids 6.50 USDC | [`0x881a2a2c…50955a`](https://explorer.arc.io/tx/0x881a2a2c0011a2831ef5cee3a1502dfd8f175068a7a63aebcf3cd1a13850955a) |
| 3. Hire and fund | 03:06:25 | Buyer accepts the bid; job #2 is created and 6.50 USDC moves into escrow, in one transaction | [`0x1c96308e…bdf2d8`](https://explorer.arc.io/tx/0x1c96308e01a346f09574846f1c37f28708c0117ea7ad9177d2d9a28923bdf2d8) |
| 4. Submit | 03:12:22 | Seller submits the work | [`0xebd3ee03…0184e4`](https://explorer.arc.io/tx/0xebd3ee0327acfd2b1f5ee161ee3c1707e2d621099a71d51850691c0eb10184e4) |
| 5. Approve and pay | 03:12:56 | Buyer approves; escrow pays 6.435 USDC to the seller and the 0.065 USDC fee (1%) | [`0xff44e69c…f545b1`](https://explorer.arc.io/tx/0xff44e69c0f8aebb7bad891956f6d76bd988ab9f767c4f14ceee55c0b28f545b1) |

## Job #1: 19 to 25 November 2026, 0.01 USDC

The listing and bid were made on 19 November, the rest on 25 November.

| Step | Time (UTC) | What happened onchain | Transaction |
|---|---|---|---|
| 1. List | 14:40:01 | Buyer posts listing #3, budget 0.01 USDC | [`0xb1fadb2c…7c0284`](https://explorer.arc.io/tx/0xb1fadb2ce6f7910370707014a0ae302edca0eda0ea2ff9940526e728757c0284) |
| 2. Bid | 14:41:33 | Seller bids 0.01 USDC | [`0x9c9a9d3a…d6d3c9`](https://explorer.arc.io/tx/0x9c9a9d3a42ebb371971ee2f3e6893b21b2615c9726502f537ee55f4b22d6d3c9) |
| 3. Hire and fund | 01:34:42 | Job #1 is created and 0.01 USDC moves into escrow, in one transaction | [`0x9ea48ae6…621c69`](https://explorer.arc.io/tx/0x9ea48ae6832199fbeb5ba13fe4c0f51b8ce475e380b4c41cdfaaefe68f621c69) |
| 4. Submit | 01:39:36 | Seller submits the work | [`0x113bddcf…d43997`](https://explorer.arc.io/tx/0x113bddcf78beda4af955a0bcfe768d55a9bc5b50909421bed885144a42d43997) |
| 5. Approve and pay | 01:40:16 | Buyer approves; escrow pays 0.0099 USDC to the seller and the 0.0001 USDC fee (1%) | [`0x17859fb7…1baf89`](https://explorer.arc.io/tx/0x17859fb781f5e7bc50e6212e041fa7df970ae2e5e4e0276c92e260c1011baf89) |

## Contracts

| Contract | Address |
|---|---|
| JobBoard | [`0x74082C582Dac7074938A2c06b5F4a02f9e9622A6`](https://explorer.arc.io/address/0x74082C582Dac7074938A2c06b5F4a02f9e9622A6) |
| AgentKernel (escrow) | [`0x7342462dF8373a84e7d8F0E5336E3730c6a0fCC5`](https://explorer.arc.io/address/0x7342462dF8373a84e7d8F0E5336E3730c6a0fCC5) |
| EvaluatorRouter | [`0x483EB91ad48387210B9DD92301Cc99B86e6d4815`](https://explorer.arc.io/address/0x483EB91ad48387210B9DD92301Cc99B86e6d4815) |

The mainnet contracts have not had an independent security review.

*Transaction hashes, receipt status and USDC transfers were read from Arc Mainnet RPC on 26 December 2026.*
