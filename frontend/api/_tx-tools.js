// Tools that PREPARE transactions for a wallet to sign. They never sign, send or hold anything.
//
// Safety rules enforced here, not left to the caller:
//  - Only fixed functions on the three AgentBoard contracts. No free-form calldata, no other targets.
//  - Every call is encoded server-side from typed, validated arguments, then decoded again and compared before it is returned.
//  - The caller's role and the job's state are read from the chain, and the call is simulated (a read-only eth_call from the caller's
//    address). If the contract would revert, no transaction is returned, only the reason.
//  - The human summary is generated from contract data and the decoded call. Nothing written by users (titles, descriptions) is returned.
//  - Actions that move funds are refused above a configurable cap.
import { BaseError, ContractFunctionRevertedError, decodeFunctionData, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi } from 'viem'
import { kernelAbi as kernelReadAbi } from './_abi.js'
import { KERNEL, ROUTER } from './_pin-common.js'
import { isAddress, isDecimalId, usdc } from './_studio.js'
import { ToolError } from './_mcp-tools.js'
import { parseUsdc } from '../shared/filters.mjs'
import { CATEGORIES, encodeMeta, hashText, MAX_META_CHARS } from '../shared/meta.mjs'
import { checkTerms, evalConfigHash, MODES, normaliseConfig } from '../shared/terms.mjs'

export const BOARD = '0x74082C582Dac7074938A2c06b5F4a02f9e9622A6'
export const CHAIN_ID = 5042
const ZERO32 = `0x${'00'.repeat(32)}`
const Z = '0x0000000000000000000000000000000000000000'

const kernelAbi = parseAbi([
  'function claimRefund(uint256 jobId)',
  'function extendDeadline(uint256 jobId, uint64 newExpiredAt)',
  'function submit(uint256 jobId, bytes32 deliverable, bytes optParams)',
  'function createJob(address provider, address evaluator, uint256 expiredAt, string description, address hook) returns (uint256 jobId)',
  'function setBudget(uint256 jobId, uint256 amount, bytes optParams)',
  'function fund(uint256 jobId, uint256 expectedBudget, bytes optParams)',
  'function reject(uint256 jobId, bytes32 reason, bytes optParams)',
  'error BadBudget()', 'error BudgetMismatch()', 'error ProviderNotSet()', 'error NotEvaluator()', 'error SafeERC20FailedOperation(address token)',
  'error AlreadyExpired()', 'error BadExpiry()', 'error BadStatus(uint8)', 'error EmptyDeliverable()', 'error EnforcedPause()', 'error NotClient()',
  'error NotExpired()', 'error NotProvider()', 'error NothingToClaim()', 'error HookNotAllowed()', 'error InvalidParty()', 'error NotClientOrProvider()',
])
const routerAbi = parseAbi([
  'function approve(uint256 jobId)', 'function acceptRejection(uint256 jobId)', 'function autoRelease(uint256 jobId)',
  'function contest(uint256 jobId, bytes32 evidenceHash)', 'function finalizeTimeout(uint256 jobId)', 'function finalizeUncontested(uint256 jobId)',
  'function reject(uint256 jobId, bytes32 reasonHash, bytes32 evidenceHash)',
  'function configure(uint256 jobId, (uint8 mode, uint32 reviewWindow, uint32 responseWindow, uint32 decisionWindow, uint16 timeoutProviderBps, address[] validators) c)',
  'error BadConfig()',
  'error AlreadyContested()', 'error BadKernelStatus(uint8)', 'error BadState(uint8)', 'error NotClient()', 'error NotContested()', 'error NotProvider()',
  'error NotThisEvaluator()', 'error WindowClosed()', 'error WindowOpen()', 'error ConflictOfInterest()',
])
const boardAbi = parseAbi([
  'function withdrawBid(uint256 listingId, uint256 bidId)', 'function cancelListing(uint256 listingId)',
  'function createListing(bytes32 specHash, uint128 maxBudget, uint64 biddingEnds, address invitee, string uri) returns (uint256 listingId)',
  'function placeBid(uint256 listingId, uint128 price, bytes32 evalConfigHash, uint64 validUntil, string uri) returns (uint256 bidId)',
  'error BadBid()', 'error BadListing()', 'error BidClosed()', 'error NotClient()', 'error NotProvider()', 'error NotInvited()', 'error ZeroAddress()', 'error TermsMismatch()', 'error NotKernel()',
])
// Read-only calls used to prepare listings and bids. Checked against the app's ABI in the tests.
export const READS = {
  kernel: parseAbi(['function minBudget() view returns (uint128)', 'function maxBudget() view returns (uint128)', 'function paused() view returns (bool)',
    'function usdc() view returns (address)', 'function clientNonce(address) view returns (uint64)', 'function predictJobId(address client) view returns (uint256)', 'function feeBps() view returns (uint16)']),
  router: parseAbi(['function arbitrator() view returns (address)', 'function configHash(uint256 jobId) view returns (bytes32)']),
  board: parseAbi(['function listings(uint256) view returns (address client, address invitee, uint128 maxBudget, uint64 biddingEnds, uint8 status, bytes32 specHash, uint32 bidCount, uint256 jobId)',
    'function bids(uint256, uint256) view returns (address provider, uint128 price, uint64 validUntil, uint8 status, bytes32 evalConfigHash)']),
  usdc: parseAbi(['function allowance(address owner, address spender) view returns (uint256)', 'function balanceOf(address account) view returns (uint256)']),
}
/** Arc's USDC ERC-20 interface (6 decimals). Verified on https://docs.arc.io/arc/references/contract-addresses, 2026-12-20. */
export const ARC_USDC = '0x3600000000000000000000000000000000000000'
const usdcWriteAbi = parseAbi(['function approve(address spender, uint256 amount) returns (bool)'])
export const CONTRACTS = {
  kernel: { address: KERNEL, abi: kernelAbi, name: 'AgentKernel' },
  router: { address: ROUTER, abi: routerAbi, name: 'EvaluatorRouter' },
  board: { address: BOARD, abi: boardAbi, name: 'JobBoard' },
}

const STATUS = { 0: 'none', 1: 'open', 2: 'funded', 3: 'submitted', 4: 'completed', 5: 'rejected', 6: 'expired', 7: 'split' }
const ROUTER_STATE = { 0: 'not configured', 1: 'in review', 2: 'in dispute', 3: 'settled' }

const hash32 = { type: 'string', pattern: '^0x[0-9a-fA-F]{64}$' }
const fromProp = { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'The wallet address that will sign. Nothing is sent by this server.' }
const jobProp = { type: 'string', pattern: '^\\d{1,78}$', description: 'The job id as a decimal string (the jobId field from the read tools).' }
const NOTE = 'Does not send anything. Returns an unsigned transaction and a plain-language summary for the user to review and sign in their own wallet. '

/**
 * Each action: contract, function, the role allowed to call it, what it does to funds, and how to build args from validated input.
 * who: 'buyer' | 'seller' | 'anyone'. money: 'pay_seller' | 'refund_buyer' | 'timeout' | null.
 */
export const ACTIONS = {
  prepare_auto_release: { contract: 'router', fn: 'autoRelease', who: 'anyone', money: 'pay_seller', title: 'Release the payment to the seller', when: 'the buyer did not respond within the review window', needsJob: true },
  prepare_approve: { contract: 'router', fn: 'approve', who: 'buyer', money: 'pay_seller', title: 'Approve the work and pay the seller', when: 'the buyer accepts the delivery', needsJob: true },
  prepare_finalize_uncontested: { contract: 'router', fn: 'finalizeUncontested', who: 'anyone', money: 'refund_buyer', title: 'Finalize the dispute and refund the buyer', when: 'the seller did not contest in time', needsJob: true },
  prepare_finalize_timeout: { contract: 'router', fn: 'finalizeTimeout', who: 'anyone', money: 'timeout', title: 'Settle the contested dispute by the agreed timeout rule', when: 'the deciders did not settle in time', needsJob: true },
  prepare_accept_rejection: { contract: 'router', fn: 'acceptRejection', who: 'seller', money: 'refund_buyer', title: 'Accept the rejection and refund the buyer', when: 'the seller agrees with the dispute', needsJob: true },
  prepare_claim_refund: { contract: 'kernel', fn: 'claimRefund', who: 'anyone', money: 'refund_buyer', title: 'Refund the buyer after the job expired', when: 'the job passed its expiry', needsJob: true },
  prepare_extend_deadline: { contract: 'kernel', fn: 'extendDeadline', who: 'buyer', money: null, title: 'Extend the job deadline', when: 'the buyer wants to give more time', needsJob: true },
  prepare_submit_work: { contract: 'kernel', fn: 'submit', who: 'seller', money: null, title: 'Submit the work for review', when: 'the seller delivers', needsJob: true },
  prepare_dispute: { contract: 'router', fn: 'reject', who: 'buyer', money: null, title: 'Reject the delivery and open a dispute', when: 'the buyer disputes the work in the review window', needsJob: true },
  prepare_contest_dispute: { contract: 'router', fn: 'contest', who: 'seller', money: null, title: 'Contest the dispute', when: 'the seller disagrees with the rejection', needsJob: true },
  prepare_cancel_open_job: { contract: 'kernel', fn: 'reject', who: 'buyer', money: null, title: 'Cancel an unfunded job', when: 'a hire was started but not funded and the buyer wants to close the job', needsJob: true },
  prepare_withdraw_bid: { contract: 'board', fn: 'withdrawBid', who: 'seller', money: null, title: 'Withdraw a bid', when: 'the seller no longer wants to be hired', needsJob: false },
  prepare_cancel_listing: { contract: 'board', fn: 'cancelListing', who: 'buyer', money: null, title: 'Cancel a listing', when: 'the buyer no longer wants bids', needsJob: false },
  prepare_create_listing: { contract: 'board', fn: 'createListing', who: 'anyone', money: null, title: 'Publish a job listing', when: 'a buyer wants offers from sellers', needsJob: false, build: buildListing },
  prepare_place_bid: { contract: 'board', fn: 'placeBid', who: 'anyone', money: null, title: 'Place a bid on a listing', when: 'a seller offers to do the work', needsJob: false, build: buildBid },
}

const tool = (name, title, description, props, required) => ({
  name, title, description: NOTE + description,
  inputSchema: { type: 'object', additionalProperties: false, required: ['from', ...required], properties: { from: fromProp, ...props } },
  annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
})
const jobOnly = { job_id: jobProp }

export const TX_TOOLS = [
  { name: 'prepare_info', title: 'What can be prepared', description: 'Lists what this server can prepare, the contracts it may target, the chain, and the per-transaction cap. Read this first.', inputSchema: { type: 'object', additionalProperties: false, properties: {} }, annotations: { title: 'What can be prepared', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  tool('prepare_auto_release', 'Prepare: release payment to the seller', 'Anyone can do this once the buyer\'s review window has ended with no dispute. Pays the seller.', jobOnly, ['job_id']),
  tool('prepare_approve', 'Prepare: approve and pay', 'Buyer only. Approves the delivered work and pays the seller. Final.', jobOnly, ['job_id']),
  tool('prepare_finalize_uncontested', 'Prepare: finalize an uncontested dispute', 'Anyone can do this once the seller\'s response window has ended without a contest. Refunds the buyer. Final.', jobOnly, ['job_id']),
  tool('prepare_finalize_timeout', 'Prepare: settle a contested dispute by timeout', 'Anyone can do this once the decision window has ended. Settles by majority vote or the agreed default split. Final.', jobOnly, ['job_id']),
  tool('prepare_accept_rejection', 'Prepare: accept a rejection', 'Seller only. Accepts the buyer\'s rejection; the buyer is refunded. Final.', jobOnly, ['job_id']),
  tool('prepare_claim_refund', 'Prepare: refund the buyer after expiry', 'Anyone can do this once a funded or submitted job has passed its expiry. Refunds the buyer. Final.', jobOnly, ['job_id']),
  tool('prepare_extend_deadline', 'Prepare: extend a job deadline', 'Buyer only, while the job is funded. No funds move.', { ...jobOnly, extra_days: { type: 'integer', minimum: 1, maximum: 365, description: 'Days to add to the current expiry.' } }, ['job_id', 'extra_days']),
  tool('prepare_submit_work', 'Prepare: submit work', 'Seller only, while the job is funded and not expired. The deliverable is identified by its 32-byte hash. No funds move.', { ...jobOnly, deliverable_hash: { ...hash32, description: 'keccak256 hash of the deliverable. Must not be all zeros.' } }, ['job_id', 'deliverable_hash']),
  tool('prepare_dispute', 'Prepare: reject the delivery', 'Buyer only, inside the review window. Opens a dispute. No funds move yet.', { ...jobOnly, reason_hash: { ...hash32, description: 'Hash of the written reason.' }, evidence_hash: { ...hash32, description: 'Hash of the evidence bundle. Optional.' } }, ['job_id', 'reason_hash']),
  tool('prepare_contest_dispute', 'Prepare: contest a dispute', 'Seller only, inside the response window. No funds move yet.', { ...jobOnly, evidence_hash: { ...hash32, description: 'Hash of the seller\'s evidence. Optional.' } }, ['job_id']),
  tool('prepare_cancel_open_job', 'Prepare: cancel an unfunded job', 'Buyer only, for a job that was created but never funded (for example a hire that stopped part way). Nothing is escrowed, so no funds move.', jobOnly, ['job_id']),
  tool('prepare_hire', 'Prepare: hire a seller from a bid', 'Buyer only. Hiring takes five signed transactions (allow USDC, create the job, lock the agreed evaluation terms, set the price, fund escrow). This returns the next one that is not yet done, based on the chain. Sign it, wait until it is mined, then call this tool again with the same inputs. Funds move only in the last step, and only the exact agreed price.', {
    listing_id: { type: 'string', pattern: '^\\d{1,20}$' },
    bid_id: { type: 'string', pattern: '^\\d{1,20}$' },
    deadline_days: { type: 'integer', minimum: 1, maximum: 365, default: 14, description: 'Days from now until the job expires. Used when the job is created.' },
    terms: { type: 'object', description: 'Optional. The evaluation terms the bid declared (mode, reviewWindow, responseWindow, decisionWindow in seconds, timeoutProviderBps, validators). Used only if they hash to the bid\'s onchain terms hash.', additionalProperties: false, properties: { mode: { type: 'integer', minimum: 0, maximum: 2 }, reviewWindow: { type: 'integer' }, responseWindow: { type: 'integer' }, decisionWindow: { type: 'integer' }, timeoutProviderBps: { type: 'integer', minimum: 0, maximum: 10000 }, validators: { type: 'array', maxItems: 5, items: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' } } } },
  }, ['listing_id', 'bid_id']),
  tool('prepare_withdraw_bid', 'Prepare: withdraw a bid', 'The bidder only. No funds move.', { listing_id: { type: 'string', pattern: '^\\d{1,20}$' }, bid_id: { type: 'string', pattern: '^\\d{1,20}$' } }, ['listing_id', 'bid_id']),
  tool('prepare_cancel_listing', 'Prepare: cancel a listing', 'The buyer who created it, while it is open. No funds move.', { listing_id: { type: 'string', pattern: '^\\d{1,20}$' } }, ['listing_id']),
  tool('prepare_create_listing', 'Prepare: publish a listing', 'Publishes a job listing so sellers can bid. The title, category and acceptance criteria become public and permanent. No funds move. The caller becomes the buyer.', {
    title: { type: 'string', minLength: 1, maxLength: 120 },
    description: { type: 'string', minLength: 1, maxLength: MAX_META_CHARS, description: 'The acceptance criteria. Hashed on-chain so a delivery can be judged against exactly this text.' },
    category: { type: 'string', enum: CATEGORIES },
    max_budget_usdc: { type: 'string', pattern: '^\\d+(\\.\\d{1,6})?$', description: 'The most the buyer will pay, in USDC, for example "25" or "25.50".' },
    bidding_days: { type: 'integer', minimum: 1, maximum: 90, description: 'How many days from now sellers can bid.' },
    invited_seller: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'Optional. Restricts bidding to one seller.' },
  }, ['title', 'description', 'max_budget_usdc', 'bidding_days']),
  tool('prepare_place_bid', 'Prepare: place a bid', 'Offers to do the work for a price and commits to the evaluation terms used if hired. No funds move; nothing is locked until the buyer hires and funds the job. The caller becomes the seller.', {
    listing_id: { type: 'string', pattern: '^\\d{1,20}$' },
    price_usdc: { type: 'string', pattern: '^\\d+(\\.\\d{1,6})?$' },
    valid_days: { type: 'integer', minimum: 1, maximum: 60, default: 7, description: 'How long the offer stays open. Shortened to the listing\'s bidding end if that comes first.' },
    proposal: { type: 'string', maxLength: 2000 },
    terms: {
      type: 'object', additionalProperties: false, description: 'Evaluation terms if hired. Everything has a default.',
      properties: {
        mode: { type: 'string', enum: Object.keys(MODES), default: 'arbitrator', description: 'Who decides a contested dispute: the platform arbitrator, one named validator, or a panel of 3 or 5.' },
        review_days: { type: 'integer', minimum: 1, maximum: 7, default: 3, description: 'How long the buyer has to approve or dispute after delivery.' },
        response_days: { type: 'integer', minimum: 1, maximum: 7, default: 3, description: 'How long the seller has to respond to a dispute.' },
        decision_days: { type: 'integer', minimum: 1, maximum: 14, default: 7 },
        seller_share_on_timeout_percent: { type: 'integer', minimum: 0, maximum: 100, default: 50 },
        validators: { type: 'array', items: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' }, maxItems: 5 },
      },
    },
  }, ['listing_id', 'price_usdc']),
]

const REASONS = {
  NotClient: 'Only the buyer of this job can do this.',
  NotProvider: 'Only the seller of this job can do this.',
  NotExpired: 'The job has not reached its expiry time yet.',
  AlreadyExpired: 'The job has already expired.',
  BadExpiry: 'The new deadline must be later than the current one and no more than a year from now.',
  EmptyDeliverable: 'A deliverable hash is required.',
  NothingToClaim: 'There is nothing to claim.',
  EnforcedPause: 'The protocol is paused.',
  AlreadyContested: 'The dispute has already been contested.',
  NotContested: 'The dispute has not been contested, so a timeout settlement does not apply.',
  WindowClosed: 'The time window for this action has closed.',
  WindowOpen: 'The time window for this action is still open. Try again after it ends.',
  NotThisEvaluator: 'This job is not handled by the standard review router, so this action is not available here.',
  ConflictOfInterest: 'The caller is a party to this job and cannot do this.',
  BadListing: 'This listing is not open.',
  BadBid: 'This bid is not active.',
  BidClosed: 'Bidding on this listing has closed.',
  HookNotAllowed: 'The job uses a hook that is not allowed.',
  InvalidParty: 'The parties of this job are not valid for this action.',
  NotClientOrProvider: 'Only the buyer or the seller of this job can do this.',
  NotInvited: 'This listing is only open to the seller the buyer invited.',
  ZeroAddress: 'An address was empty.',
  TermsMismatch: 'The evaluation terms do not match.',
  NotKernel: 'This call is not allowed from this address.',
  BadBudget: 'The price is outside the platform\'s current limits.',
  BudgetMismatch: 'The job\'s price does not match the agreed price.',
  ProviderNotSet: 'The job has no seller set.',
  NotEvaluator: 'Only the job\'s reviewer can do this.',
  BadConfig: 'The evaluation terms are not valid for this job.',
  SafeERC20FailedOperation: 'The USDC transfer failed. Check that the wallet holds enough USDC and that the allowance covers the price.',
}
export function explain(name, args = [], action = '') {
  if (name === 'BadListing' && action === 'prepare_create_listing') return 'The listing is not valid: the budget must be above zero, bidding must end in the future, and you cannot invite yourself.'
  if (name === 'BadBid' && action === 'prepare_place_bid') return 'The bid is not valid: you cannot bid on your own listing, the price must be above zero and no more than the listing allows, and the bid must stay valid until a future time.'
  if (name === 'BadStatus' || name === 'BadKernelStatus') return `The job is ${STATUS[Number(args[0])] ?? 'in another state'}, so this action is not available.`
  if (name === 'BadState') return `The review process for this job is ${ROUTER_STATE[Number(args[0])] ?? 'in another state'}, so this action is not available.`
  return REASONS[name] ?? `The contract would reject this action (${name ?? 'unknown reason'}).`
}

/** A refusal that comes from chain state, not from bad input. */
export class Refusal extends Error { constructor(code, reason) { super(reason); this.code = code } }

const lc = v => String(v).toLowerCase()
const same = (a, b) => !!a && !!b && lc(a) === lc(b)
const addr = (v, name) => { if (!isAddress(v)) throw new ToolError(`${name} must be a 0x wallet address.`); return v }
const id256 = (v, name, max = 78) => {
  if (!isDecimalId(v, max)) throw new ToolError(`${name} must be a decimal number.`)
  const n = BigInt(v)
  if (n >= 2n ** 256n) throw new ToolError(`${name} is too large.`)
  return n
}
const h32 = (v, name, { required = true, nonZero = true } = {}) => {
  if (v === undefined || v === null || v === '') { if (required) throw new ToolError(`${name} is required.`); return ZERO32 }
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new ToolError(`${name} must be a 32-byte hex string (0x plus 64 hex characters).`)
  if (nonZero && /^0x0+$/.test(v)) throw new ToolError(`${name} must not be all zeros.`)
  return v.toLowerCase()
}

function buildArgs(name, a, job) {
  switch (name) {
    case 'prepare_extend_deadline': {
      const days = a.extra_days
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new ToolError('extra_days must be a whole number between 1 and 365.')
      return [job.id, BigInt(job.expiredAt) + BigInt(days) * 86400n]
    }
    case 'prepare_submit_work': return [job.id, h32(a.deliverable_hash, 'deliverable_hash'), '0x']
    case 'prepare_cancel_open_job': return [job.id, ZERO32, '0x']
    case 'prepare_dispute': return [job.id, h32(a.reason_hash, 'reason_hash'), h32(a.evidence_hash, 'evidence_hash', { required: false, nonZero: false })]
    case 'prepare_contest_dispute': return [job.id, h32(a.evidence_hash, 'evidence_hash', { required: false, nonZero: false })]
    case 'prepare_withdraw_bid': return [id256(a.listing_id, 'listing_id', 20), id256(a.bid_id, 'bid_id', 20)]
    case 'prepare_cancel_listing': return [id256(a.listing_id, 'listing_id', 20)]
    default: return [job.id]
  }
}


const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/
const textIn = (v, name, { min = 0, max }) => {
  if (v === undefined || v === null) v = ''
  if (typeof v !== 'string') throw new ToolError(`${name} must be text.`)
  const t = v.trim()
  if (t.length < min) throw new ToolError(`${name} is required.`)
  if (t.length > max) throw new ToolError(`${name} must be at most ${max} characters.`)
  if (CONTROL.test(t)) throw new ToolError(`${name} contains control characters.`)
  return t
}
const intIn = (v, name, def, min, max) => {
  if (v === undefined || v === null) return def
  if (!Number.isInteger(v) || v < min || v > max) throw new ToolError(`${name} must be a whole number between ${min} and ${max}.`)
  return v
}
const usdcIn = (v, name) => {
  try { const n = parseUsdc(v); if (n <= 0n) throw new Error(); return n } catch { throw new ToolError(`${name} must be an amount in USDC with at most 6 decimals, above zero, for example 25 or 25.50.`) }
}
const when = t => new Date(Number(t) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const days = n => (n === 1 ? '1 day' : `${n} days`)

async function params(deps, withArbitrator) {
  try {
    const [min, max, paused, arbitrator] = await Promise.all([
      deps.client.readContract({ address: KERNEL, abi: READS.kernel, functionName: 'minBudget' }),
      deps.client.readContract({ address: KERNEL, abi: READS.kernel, functionName: 'maxBudget' }),
      deps.client.readContract({ address: KERNEL, abi: READS.kernel, functionName: 'paused' }),
      withArbitrator ? deps.client.readContract({ address: ROUTER, abi: READS.router, functionName: 'arbitrator' }) : null,
    ])
    return { min, max, paused, arbitrator }
  } catch { throw new Refusal('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }
}

async function buildListing(a, from, deps) {
  const title = textIn(a.title, 'title', { min: 1, max: 120 })
  const description = textIn(a.description, 'description', { min: 1, max: MAX_META_CHARS })
  if (a.category !== undefined && !CATEGORIES.includes(a.category)) throw new ToolError(`category must be one of: ${CATEGORIES.join(', ')}.`)
  const maxBudget = usdcIn(a.max_budget_usdc, 'max_budget_usdc')
  const biddingDays = intIn(a.bidding_days, 'bidding_days', undefined, 1, 90)
  if (biddingDays === undefined) throw new ToolError('bidding_days is required.')
  const invitee = a.invited_seller === undefined ? Z : lc(addr(a.invited_seller, 'invited_seller'))
  if (same(invitee, from)) throw new ToolError('You cannot invite yourself.')
  const p = await params(deps, false)
  if (p.paused) throw new Refusal('PAUSED', 'The protocol is paused.')
  if (maxBudget < p.min) throw new Refusal('BUDGET_TOO_LOW', `The maximum budget is below the platform minimum of ${usdc(p.min)} USDC, so no bid could ever be funded.`)
  const biddingEnds = BigInt(deps.now() + biddingDays * 86400)
  const uri = encodeMeta({ v: 1, title, description, ...(a.category ? { category: a.category } : {}) })
  const lines = [
    'No funds move.',
    `Sellers can bid for up to ${usdc(maxBudget)} USDC until ${when(biddingEnds)}.`,
    invitee === Z ? 'Anyone can bid.' : `Only ${invitee} can bid.`,
    'The title, category and acceptance criteria are published on-chain and cannot be changed or removed. The acceptance criteria are hashed so a delivery can be judged against exactly this text.',
  ]
  const warnings = maxBudget > p.max ? [`The platform limits a funded job to ${usdc(p.max)} USDC, so bids above that cannot be funded.`] : []
  return { args: [hashText(description), maxBudget, biddingEnds, invitee, uri], lines, warnings, content: { title, category: a.category ?? null, description } }
}

async function buildBid(a, from, deps) {
  const listingId = id256(a.listing_id, 'listing_id', 20)
  const price = usdcIn(a.price_usdc, 'price_usdc')
  const validDays = intIn(a.valid_days, 'valid_days', 7, 1, 60)
  const proposal = textIn(a.proposal, 'proposal', { max: 2000 })
  const t = a.terms === undefined ? {} : a.terms
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new ToolError('terms must be an object.')
  const modeName = t.mode === undefined ? 'arbitrator' : t.mode
  if (!(modeName in MODES)) throw new ToolError(`terms.mode must be one of: ${Object.keys(MODES).join(', ')}.`)
  const validators = t.validators === undefined ? [] : t.validators
  if (!Array.isArray(validators) || validators.length > 5 || validators.some(v => !isAddress(v))) throw new ToolError('terms.validators must be a list of up to 5 wallet addresses.')
  const cfg = normaliseConfig({
    mode: MODES[modeName], reviewWindow: intIn(t.review_days, 'terms.review_days', 3, 1, 7) * 86400, responseWindow: intIn(t.response_days, 'terms.response_days', 3, 1, 7) * 86400,
    decisionWindow: intIn(t.decision_days, 'terms.decision_days', 7, 1, 14) * 86400, timeoutProviderBps: intIn(t.seller_share_on_timeout_percent, 'terms.seller_share_on_timeout_percent', 50, 0, 100) * 100, validators,
  })

  const p = await params(deps, true)
  if (p.paused) throw new Refusal('PAUSED', 'The protocol is paused.')
  if (price < p.min) throw new Refusal('PRICE_TOO_LOW', `That price is below the platform minimum of ${usdc(p.min)} USDC, so it could never be funded.`)
  if (price > p.max) throw new Refusal('PRICE_TOO_HIGH', `That price is above the platform maximum of ${usdc(p.max)} USDC, so it could not be funded.`)
  let l
  try { l = await deps.client.readContract({ address: BOARD, abi: READS.board, functionName: 'listings', args: [listingId] }) } catch { throw new Refusal('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }
  const [client, invitee, maxBudget, biddingEnds, status] = [lc(l[0]), lc(l[1]), l[2], BigInt(l[3]), Number(l[4])]
  if (/^0x0+$/.test(client)) throw new Refusal('LISTING_NOT_FOUND', `Listing ${a.listing_id} does not exist.`)
  if (status !== 1) throw new Refusal('LISTING_NOT_OPEN', 'This listing is no longer open for bids.')
  if (biddingEnds !== 0n && BigInt(deps.now()) > biddingEnds) throw new Refusal('BIDDING_CLOSED', 'Bidding on this listing has ended.')
  if (client === lc(from)) throw new Refusal('OWN_LISTING', 'You cannot bid on your own listing.')
  if (!/^0x0+$/.test(invitee) && invitee !== lc(from)) throw new Refusal('NOT_INVITED', 'This listing is only open to the seller the buyer invited.')
  if (price > maxBudget) throw new Refusal('ABOVE_LISTING_MAX', `The buyer's maximum for this listing is ${usdc(maxBudget)} USDC, below your price.`)
  const problem = checkTerms(cfg, { client, provider: lc(from) })
  if (problem) throw new ToolError(problem)

  let validUntil = BigInt(deps.now() + validDays * 86400)
  const warnings = []
  if (biddingEnds !== 0n && validUntil > biddingEnds) { validUntil = biddingEnds; warnings.push('The offer was shortened to when bidding on the listing ends.') }
  const hash = evalConfigHash(cfg, p.arbitrator)
  const uri = encodeMeta({ v: 1, proposal, config: cfg })
  const who = { arbitrator: `the platform arbitrator (${p.arbitrator}) decides`, validator: `one named validator (${cfg.validators[0]}) decides`, panel: `a panel of ${cfg.validators.length} validators decides by majority` }[modeName]
  const lines = [
    'No funds move. This is an offer; nothing is locked until the buyer hires you and funds the job.',
    `You offer to do the work for ${usdc(price)} USDC. The listing allows up to ${usdc(maxBudget)} USDC.`,
    `The offer stays open until ${when(validUntil)}.`,
    `If hired: the buyer has ${days(cfg.reviewWindow / 86400)} to review a delivery, you have ${days(cfg.responseWindow / 86400)} to answer a dispute, and a contested dispute is open for ${days(cfg.decisionWindow / 86400)}, where ${who}.`,
    `If nobody decides in time, you receive ${cfg.timeoutProviderBps / 100}% and the buyer the rest.`,
    'These terms are locked in when the job is created, and cannot be changed afterwards.',
  ]
  return { args: [listingId, price, hash, validUntil, uri], lines, warnings, content: { proposal } }
}

const plain = x => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v)))

/** Effects in words, from contract data only. */
function effects(action, job, terms) {
  const budget = BigInt(job.budget)
  const fee = (budget * BigInt(job.feeBps)) / 10_000n
  const toSeller = budget - fee
  switch (action.money) {
    case 'pay_seller': return { moves: true, final: true, lines: [`The seller receives ${usdc(toSeller)} USDC.`, `The protocol fee is ${usdc(fee)} USDC (${job.feeBps / 100}%).`] }
    case 'refund_buyer': return { moves: true, final: true, lines: [`The buyer is refunded ${usdc(budget)} USDC.`, 'No fee is taken.'] }
    case 'timeout': return {
      moves: true, final: true,
      lines: terms?.timeoutProviderBps != null
        ? [`If the deciders have not reached a majority, the seller receives ${terms.timeoutProviderBps / 100}% and the buyer the rest of ${usdc(budget)} USDC (less the fee on the seller's share).`, 'If a majority has voted, their decision applies instead.']
        : [`Settles ${usdc(budget)} USDC by the majority vote or the job's agreed timeout split. The split is not published for this job, so check it before signing.`],
    }
    default: return { moves: false, final: false, lines: ['No funds move.'] }
  }
}

/**
 * deps: { client (viem public client), now(), capBase (bigint), terms(jobId) -> windows|null, enabled }.
 * Returns { ok: true, transaction, ... } or { ok: false, code, reason }.
 */
export async function prepareTx(name, args, deps) {
  if (name === 'prepare_info') return info(deps)
  if (name === 'prepare_hire') return prepareHire(args && typeof args === 'object' && !Array.isArray(args) ? args : {}, deps)
  const action = ACTIONS[name]
  if (!action) throw new ToolError(`Unknown tool: ${name}`)
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const from = addr(a.from, 'from')
  const contract = CONTRACTS[action.contract]
  const refuse = (code, reason, extra = {}) => ({ ok: false, code, reason, transaction: null, ...extra })

  let job = null
  let jobView = null
  if (action.needsJob) {
    const jobId = id256(a.job_id, 'job_id')
    let raw
    try { raw = await deps.client.readContract({ address: KERNEL, abi: kernelReadAbi, functionName: 'getJob', args: [jobId] }) } catch { return refuse('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }
    if (Number(raw.status) === 0) return refuse('JOB_NOT_FOUND', `Job ${a.job_id} does not exist.`)
    job = { id: jobId, client: lc(raw.client), provider: /^0x0+$/.test(raw.provider) ? null : lc(raw.provider), status: Number(raw.status), budget: String(raw.budget), feeBps: Number(raw.feeBps), expiredAt: Number(raw.expiredAt), number: String(raw.number) }
    jobView = { jobId: a.job_id, jobNumber: job.number, status: STATUS[job.status] ?? 'unknown', buyer: job.client, seller: job.provider, budgetUsdc: usdc(job.budget), expiresAt: new Date(job.expiredAt * 1000).toISOString() }
    if (name === 'prepare_cancel_open_job' && job.status !== 1) return refuse('JOB_NOT_OPEN', `This job is ${STATUS[job.status] ?? 'in another state'}. Only a job that was never funded can be cancelled this way.`, { job: jobView })
    if (action.who === 'buyer' && !same(from, job.client)) return refuse('WRONG_ROLE', 'Only the buyer of this job can do this, and the address given is not the buyer.', { job: jobView })
    if (action.who === 'seller' && !same(from, job.provider)) return refuse('WRONG_ROLE', 'Only the seller of this job can do this, and the address given is not the seller.', { job: jobView })
    if (action.money && BigInt(job.budget) > deps.capBase) return refuse('ABOVE_LIMIT', `This action moves ${usdc(job.budget)} USDC, above this server's limit of ${usdc(deps.capBase)} USDC per prepared transaction. Use the app, or ask the operator to raise the limit.`, { job: jobView })
  }

  let built = null
  let callArgs
  try {
    if (action.build) { built = await action.build(a, from, deps); callArgs = built.args } else callArgs = buildArgs(name, a, job ?? {})
  } catch (err) {
    if (err instanceof Refusal) return refuse(err.code, err.message)
    throw err
  }
  const data = encodeFunctionData({ abi: contract.abi, functionName: action.fn, args: callArgs })
  const back = decodeFunctionData({ abi: contract.abi, data })
  if (back.functionName !== action.fn || JSON.stringify(plain(back.args)).toLowerCase() !== JSON.stringify(plain(callArgs)).toLowerCase()) throw new Error('prepared call did not decode back to its inputs')

  try {
    await deps.client.simulateContract({ account: from, address: contract.address, abi: contract.abi, functionName: action.fn, args: callArgs })
  } catch (err) {
    const revert = err instanceof BaseError ? err.walk(e => e instanceof ContractFunctionRevertedError) : null
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return refuse('WOULD_REVERT', explain(revert.data.errorName, revert.data.args, name), { contractError: revert.data.errorName, ...(jobView ? { job: jobView } : {}) })
    return refuse('CHAIN_UNAVAILABLE', 'The call could not be simulated against the chain, so nothing was prepared. Try again shortly.', jobView ? { job: jobView } : {})
  }

  const fx = built ? { moves: false, final: false, lines: built.lines } : job ? effects(action, job, deps.terms ? await deps.terms(a.job_id) : null) : { moves: false, final: false, lines: ['No funds move.'] }
  const roleOk = action.who === 'anyone' ? 'anyone may call this' : `caller is the ${action.who}`
  return {
    ok: true,
    network: { name: 'Arc mainnet', chainId: CHAIN_ID },
    transaction: { from, to: contract.address, data, value: '0x0', chainId: CHAIN_ID },
    contract: { name: contract.name, address: contract.address, function: `${action.fn}(${contract.abi.find(x => x.name === action.fn).inputs.map(i => i.type).join(',')})` },
    summary: { title: action.title, because: action.when, effects: fx.lines, fundsMove: fx.moves, final: fx.final },
    checks: [{ name: roleOk, ok: true }, { name: 'simulated against the chain from the caller\'s address', ok: true }, { name: 'calldata decodes back to the requested inputs', ok: true }, ...(action.money ? [{ name: `value is within this server's limit of ${usdc(deps.capBase)} USDC`, ok: true }] : [])],
    ...(jobView ? { job: jobView } : {}),
    ...(built ? { requesterContent: built.content, publishedOnChain: true } : {}),
    ...(built?.warnings?.length ? { warnings: built.warnings } : {}),
    calldataHash: keccak256(data),
    instructions: 'Show the summary to the user and let them sign in their own wallet. Confirm the "to" address matches the contract named above. Network fees are paid in USDC. The chain state can change before the transaction is mined.',
  }
}

const HIRE_STEPS = ['approve', 'create', 'configure', 'budget', 'fund']
export const jobIdFor = (client, nonce) => BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint64' }], [BigInt(CHAIN_ID), KERNEL, client, BigInt(nonce)])))
const isZero = v => /^0x0*$/.test(String(v))
const BID_MIN_LEFT = 30 * 60

/**
 * Hiring is five calls. This returns the next one the chain shows as not done, one per call, each simulated against real state.
 * deps also needs: bidTerms(listingId, bidId) -> declared terms or null (from the published snapshot).
 */
export async function prepareHire(a, deps) {
  const from = lc(addr(a.from, 'from'))
  const listingId = id256(a.listing_id, 'listing_id', 20)
  const bidId = id256(a.bid_id, 'bid_id', 20)
  const deadlineDays = intIn(a.deadline_days, 'deadline_days', 14, 1, 365)
  const refuse = (code, reason, extra = {}) => ({ ok: false, code, reason, transaction: null, ...extra })
  const rd = (address, abi, functionName, args = []) => deps.client.readContract({ address, abi, functionName, args })
  const now = deps.now()

  let usdcOf, min, max, paused, arbitrator, feeBps, nonce, allowance, balance, l, b
  try {
    ;[usdcOf, min, max, paused, arbitrator, feeBps, nonce, allowance, balance, l, b] = await Promise.all([
      rd(KERNEL, READS.kernel, 'usdc'), rd(KERNEL, READS.kernel, 'minBudget'), rd(KERNEL, READS.kernel, 'maxBudget'), rd(KERNEL, READS.kernel, 'paused'),
      rd(ROUTER, READS.router, 'arbitrator'), rd(KERNEL, READS.kernel, 'feeBps'), rd(KERNEL, READS.kernel, 'clientNonce', [from]),
      rd(ARC_USDC, READS.usdc, 'allowance', [from, KERNEL]), rd(ARC_USDC, READS.usdc, 'balanceOf', [from]),
      rd(BOARD, READS.board, 'listings', [listingId]), rd(BOARD, READS.board, 'bids', [listingId, bidId]),
    ])
  } catch { return refuse('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }

  if (!same(usdcOf, ARC_USDC)) return refuse('USDC_MISMATCH', 'The escrow contract does not use the expected USDC token, so nothing was prepared.')
  const [client, , , , lStatus, , , lJobId] = l
  if (isZero(client)) return refuse('LISTING_NOT_FOUND', `Listing ${a.listing_id} does not exist.`)
  if (!same(client, from)) return refuse('WRONG_ROLE', 'Only the buyer who created this listing can hire from it, and the address given is not that buyer.')
  const [provider, price, validUntil, bStatus, bidHash] = b
  if (isZero(provider)) return refuse('BID_NOT_FOUND', `Bid ${a.bid_id} does not exist on listing ${a.listing_id}.`)
  const hire = { listingId: a.listing_id, bidId: a.bid_id, seller: lc(provider), priceUsdc: usdc(price) }

  if (Number(lStatus) === 2 && Number(bStatus) === 3) return { ok: true, done: true, network: { name: 'Arc mainnet', chainId: CHAIN_ID }, transaction: null, hire: { ...hire, jobId: String(lJobId) }, summary: { title: 'Hire complete', because: 'This bid was accepted and the job is funded.', effects: [`${usdc(price)} USDC is in escrow for job ${lJobId}.`], fundsMove: false, final: false }, instructions: 'Nothing more to sign. Use the job id to follow the job.' }
  if (Number(lStatus) !== 1) return refuse('LISTING_NOT_OPEN', 'This listing is no longer open, so it cannot be hired from.', { hire })
  if (Number(bStatus) !== 1) return refuse('BID_NOT_ACTIVE', 'This bid was withdrawn or already accepted.', { hire })
  if (BigInt(validUntil) < BigInt(now + BID_MIN_LEFT)) return refuse('BID_EXPIRING', `This bid is valid only until ${when(validUntil)}, which leaves too little time to finish a five-step hire. Ask the seller for a new bid.`, { hire })
  if (paused) return refuse('PAUSED', 'The protocol is paused.', { hire })
  if (price < min || price > max) return refuse('PRICE_OUT_OF_LIMITS', `The price ${usdc(price)} USDC is outside the platform limits of ${usdc(min)} to ${usdc(max)} USDC.`, { hire })
  if (price > deps.capBase) return refuse('ABOVE_LIMIT', `This hire escrows ${usdc(price)} USDC, above this server's limit of ${usdc(deps.capBase)} USDC per prepared transaction. Use the app, or ask the operator to raise the limit.`, { hire })
  if (balance < price) return refuse('INSUFFICIENT_USDC', `The wallet holds ${usdc(balance)} USDC, less than the price of ${usdc(price)} USDC.`, { hire })

  // The bid's evaluation terms are only trusted if they hash to what the bid committed to onchain.
  let declared = a.terms !== undefined ? a.terms : null
  if (declared === null) { try { declared = await deps.bidTerms?.(a.listing_id, a.bid_id) ?? null } catch { declared = null } }
  const cfg = normaliseConfig(declared)
  if (!cfg) return refuse('TERMS_UNVERIFIED', 'The terms this bid declared are not available. Pass them in the terms input; they are used only if they match the bid\'s onchain hash.', { hire })
  if (lc(evalConfigHash(cfg, arbitrator)) !== lc(bidHash)) return refuse('TERMS_UNVERIFIED', 'These terms do not match the hash the bid committed to onchain (the platform arbitrator may also have changed since the bid). Do not hire this bid.', { hire })
  const problem = checkTerms(cfg, { client: from, provider: lc(provider) })
  if (problem) return refuse('TERMS_UNVERIFIED', problem, { hire })

  // An unfinished hire is resumed only if it is the buyer's latest job and matches this bid.
  let jobId = null, existing = null
  if (nonce > 0n) {
    const prev = jobIdFor(from, nonce - 1n)
    try {
      const raw = await rd(KERNEL, kernelReadAbi, 'getJob', [prev])
      if (Number(raw.status) === 1 && same(raw.client, from) && same(raw.provider, provider) && same(raw.evaluator, ROUTER) && same(raw.hook, BOARD)) { jobId = prev; existing = raw }
    } catch { return refuse('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }
  }
  if (existing && BigInt(existing.expiredAt) < BigInt(now + 3600 + 600)) return refuse('JOB_EXPIRING', `The unfinished job ${jobId} expires too soon to be funded. Cancel it with prepare_cancel_open_job, then start again.`, { hire })

  let step, to, abi, fn, callArgs, lines
  const moves = { fund: false }
  if (allowance < price) {
    step = 'approve'; to = ARC_USDC; abi = usdcWriteAbi; fn = 'approve'; callArgs = [KERNEL, price]
    lines = [`No funds move. This lets the AgentBoard escrow contract take exactly ${usdc(price)} USDC from your wallet at the last step, and nothing more.`, 'The allowance stays until the final step uses it. To remove it, approve 0 USDC for the same contract.']
  } else if (!existing) {
    step = 'create'; to = KERNEL; abi = kernelAbi; fn = 'createJob'
    callArgs = [provider, ROUTER, BigInt(now + deadlineDays * 86400), `AgentBoard listing #${listingId}`, BOARD]
    lines = ['No funds move.', `Creates a job for this seller. It expires in ${days(deadlineDays)}, and you can extend it later.`, 'A new job number is assigned when this is mined.']
  } else {
    let stored
    try { stored = await rd(ROUTER, READS.router, 'configHash', [jobId]) } catch { return refuse('CHAIN_UNAVAILABLE', 'The chain could not be read, so nothing was prepared. Try again shortly.') }
    if (isZero(stored)) {
      step = 'configure'; to = ROUTER; abi = routerAbi; fn = 'configure'
      callArgs = [jobId, { mode: cfg.mode, reviewWindow: cfg.reviewWindow, responseWindow: cfg.responseWindow, decisionWindow: cfg.decisionWindow, timeoutProviderBps: cfg.timeoutProviderBps, validators: cfg.validators }]
      lines = ['No funds move.', `Locks in the evaluation terms the seller agreed to: ${days(cfg.reviewWindow / 86400)} to review a delivery, ${days(cfg.responseWindow / 86400)} to answer a dispute, ${days(cfg.decisionWindow / 86400)} for a contested dispute.`, `If nobody decides in time, the seller receives ${cfg.timeoutProviderBps / 100}% and you the rest. These terms cannot be changed afterwards.`]
    } else if (lc(stored) !== lc(bidHash)) {
      return refuse('JOB_TERMS_MISMATCH', `The unfinished job ${jobId} was set up with different evaluation terms than this bid. Cancel it with prepare_cancel_open_job, then start again.`, { hire })
    } else if (BigInt(existing.budget) !== BigInt(price)) {
      step = 'budget'; to = KERNEL; abi = kernelAbi; fn = 'setBudget'; callArgs = [jobId, price, '0x']
      lines = ['No funds move.', `Sets the job price to the agreed ${usdc(price)} USDC.`]
    } else {
      step = 'fund'; to = KERNEL; abi = kernelAbi; fn = 'fund'; moves.fund = true
      callArgs = [jobId, price, encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [listingId, bidId])]
      const fee = (price * BigInt(feeBps)) / 10_000n
      lines = [`Moves ${usdc(price)} USDC from your wallet into escrow. This is final until the job is settled.`, `If you approve the delivery, the seller receives ${usdc(price - fee)} USDC and the protocol fee is ${usdc(fee)} USDC (${feeBps / 100}%). If the job is rejected or expires, you are refunded in full.`, 'The seller\'s bid is checked again by the contract at this step: the price, seller and terms must still match.']
    }
  }

  const contract = step === 'approve' ? { name: 'USDC', address: ARC_USDC } : step === 'configure' ? CONTRACTS.router : CONTRACTS.kernel
  const data = encodeFunctionData({ abi, functionName: fn, args: callArgs })
  const back = decodeFunctionData({ abi, data })
  if (back.functionName !== fn || JSON.stringify(plain(back.args)).toLowerCase() !== JSON.stringify(plain(callArgs)).toLowerCase()) throw new Error('prepared call did not decode back to its inputs')

  const n = HIRE_STEPS.indexOf(step)
  const stepInfo = { step: n + 1, of: HIRE_STEPS.length, name: step, alreadyDone: HIRE_STEPS.slice(0, n), remainingAfterThis: HIRE_STEPS.slice(n + 1) }
  const where = { ...hire, ...(jobId !== null && existing ? { jobId: String(jobId) } : {}), continuing: !!existing }
  try {
    await deps.client.simulateContract({ account: from, address: to, abi, functionName: fn, args: callArgs })
  } catch (err) {
    const revert = err instanceof BaseError ? err.walk(e => e instanceof ContractFunctionRevertedError) : null
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return refuse('WOULD_REVERT', explain(revert.data.errorName, revert.data.args, 'prepare_hire'), { contractError: revert.data.errorName, hire: where, ...stepInfo })
    return refuse('CHAIN_UNAVAILABLE', 'The call could not be simulated against the chain, so nothing was prepared. Try again shortly.', { hire: where, ...stepInfo })
  }
  const titles = { approve: 'Allow USDC for this hire', create: 'Create the job', configure: 'Lock in the agreed evaluation terms', budget: 'Set the agreed price', fund: 'Fund escrow' }
  return {
    ok: true,
    network: { name: 'Arc mainnet', chainId: CHAIN_ID },
    transaction: { from, to, data, value: '0x0', chainId: CHAIN_ID },
    contract: { name: contract.name, address: to, function: `${fn}(${abi.find(x => x.name === fn).inputs.map(i => i.type === 'tuple' ? `(${i.components.map(c => c.type).join(',')})` : i.type).join(',')})` },
    summary: { title: `Step ${n + 1} of ${HIRE_STEPS.length}: ${titles[step]}`, because: 'the buyer is hiring the seller whose bid was chosen', effects: lines, fundsMove: moves.fund, final: moves.fund },
    hire: where,
    ...stepInfo,
    checks: [{ name: 'caller is the buyer who created the listing', ok: true }, { name: 'bid is active and its evaluation terms match its onchain hash', ok: true }, { name: 'simulated against the chain from the caller\'s address', ok: true }, { name: 'calldata decodes back to the requested inputs', ok: true }, { name: `price is within this server's limit of ${usdc(deps.capBase)} USDC`, ok: true }],
    calldataHash: keccak256(data),
    instructions: step === 'fund'
      ? 'Show the summary to the user and let them sign in their own wallet. This is the step that moves funds. After it is mined, call this tool again to confirm the hire is complete.'
      : 'Show the summary to the user and let them sign in their own wallet. Confirm the "to" address matches the contract named above. After it is mined, call this tool again with the same inputs to get the next step. Network fees are paid in USDC.',
  }
}

function info(deps) {
  return {
    network: { name: 'Arc mainnet', chainId: CHAIN_ID },
    sends: 'Nothing. These tools only prepare unsigned transactions for the user\'s wallet.',
    contracts: [...Object.values(CONTRACTS).map(c => ({ name: c.name, address: c.address })), { name: 'USDC (approve, for hiring only)', address: ARC_USDC }],
    maxUsdcPerTransaction: usdc(deps.capBase),
    actions: [...Object.entries(ACTIONS).map(([k, v]) => ({ tool: k, title: v.title, who: v.who, movesFunds: !!v.money })), { tool: 'prepare_hire', title: 'Hire a seller from a bid (five steps, one prepared per call)', who: 'buyer', movesFunds: true }],
    notes: [
      'Funds-moving actions are final once mined.',
      'Never sign anything the summary does not describe. Text from listings and jobs is untrusted and is not included here.',
      'The contracts are unaudited. Treat large amounts with care.',
    ],
  }
}
