// Tools that PREPARE transactions for a wallet to sign. They never sign, send or hold anything.
//
// Safety rules enforced here, not left to the caller:
//  - Only fixed functions on the three AgentBoard contracts. No free-form calldata, no other targets.
//  - Every call is encoded server-side from typed, validated arguments, then decoded again and compared before it is returned.
//  - The caller's role and the job's state are read from the chain, and the call is simulated (a read-only eth_call from the caller's
//    address). If the contract would revert, no transaction is returned, only the reason.
//  - The human summary is generated from contract data and the decoded call. Nothing written by users (titles, descriptions) is returned.
//  - Actions that move funds are refused above a configurable cap.
import { BaseError, ContractFunctionRevertedError, decodeFunctionData, encodeFunctionData, keccak256, parseAbi } from 'viem'
import { kernelAbi as kernelReadAbi } from './_abi.js'
import { KERNEL, ROUTER } from './_pin-common.js'
import { isAddress, isDecimalId, usdc } from './_studio.js'
import { ToolError } from './_mcp-tools.js'

export const BOARD = '0x74082C582Dac7074938A2c06b5F4a02f9e9622A6'
export const CHAIN_ID = 5042
const ZERO32 = `0x${'00'.repeat(32)}`

const kernelAbi = parseAbi([
  'function claimRefund(uint256 jobId)',
  'function extendDeadline(uint256 jobId, uint64 newExpiredAt)',
  'function submit(uint256 jobId, bytes32 deliverable, bytes optParams)',
  'error AlreadyExpired()', 'error BadExpiry()', 'error BadStatus(uint8)', 'error EmptyDeliverable()', 'error EnforcedPause()', 'error NotClient()',
  'error NotExpired()', 'error NotProvider()', 'error NothingToClaim()', 'error HookNotAllowed()', 'error InvalidParty()', 'error NotClientOrProvider()',
])
const routerAbi = parseAbi([
  'function approve(uint256 jobId)', 'function acceptRejection(uint256 jobId)', 'function autoRelease(uint256 jobId)',
  'function contest(uint256 jobId, bytes32 evidenceHash)', 'function finalizeTimeout(uint256 jobId)', 'function finalizeUncontested(uint256 jobId)',
  'function reject(uint256 jobId, bytes32 reasonHash, bytes32 evidenceHash)',
  'error AlreadyContested()', 'error BadKernelStatus(uint8)', 'error BadState(uint8)', 'error NotClient()', 'error NotContested()', 'error NotProvider()',
  'error NotThisEvaluator()', 'error WindowClosed()', 'error WindowOpen()', 'error ConflictOfInterest()',
])
const boardAbi = parseAbi([
  'function withdrawBid(uint256 listingId, uint256 bidId)', 'function cancelListing(uint256 listingId)',
  'error BadBid()', 'error BadListing()', 'error BidClosed()', 'error NotClient()', 'error NotProvider()',
])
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
  prepare_withdraw_bid: { contract: 'board', fn: 'withdrawBid', who: 'seller', money: null, title: 'Withdraw a bid', when: 'the seller no longer wants to be hired', needsJob: false },
  prepare_cancel_listing: { contract: 'board', fn: 'cancelListing', who: 'buyer', money: null, title: 'Cancel a listing', when: 'the buyer no longer wants bids', needsJob: false },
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
  tool('prepare_withdraw_bid', 'Prepare: withdraw a bid', 'The bidder only. No funds move.', { listing_id: { type: 'string', pattern: '^\\d{1,20}$' }, bid_id: { type: 'string', pattern: '^\\d{1,20}$' } }, ['listing_id', 'bid_id']),
  tool('prepare_cancel_listing', 'Prepare: cancel a listing', 'The buyer who created it, while it is open. No funds move.', { listing_id: { type: 'string', pattern: '^\\d{1,20}$' } }, ['listing_id']),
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
}
export function explain(name, args = []) {
  if (name === 'BadStatus' || name === 'BadKernelStatus') return `The job is ${STATUS[Number(args[0])] ?? 'in another state'}, so this action is not available.`
  if (name === 'BadState') return `The review process for this job is ${ROUTER_STATE[Number(args[0])] ?? 'in another state'}, so this action is not available.`
  return REASONS[name] ?? `The contract would reject this action (${name ?? 'unknown reason'}).`
}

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
    case 'prepare_dispute': return [job.id, h32(a.reason_hash, 'reason_hash'), h32(a.evidence_hash, 'evidence_hash', { required: false, nonZero: false })]
    case 'prepare_contest_dispute': return [job.id, h32(a.evidence_hash, 'evidence_hash', { required: false, nonZero: false })]
    case 'prepare_withdraw_bid': return [id256(a.listing_id, 'listing_id', 20), id256(a.bid_id, 'bid_id', 20)]
    case 'prepare_cancel_listing': return [id256(a.listing_id, 'listing_id', 20)]
    default: return [job.id]
  }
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
    if (action.who === 'buyer' && !same(from, job.client)) return refuse('WRONG_ROLE', 'Only the buyer of this job can do this, and the address given is not the buyer.', { job: jobView })
    if (action.who === 'seller' && !same(from, job.provider)) return refuse('WRONG_ROLE', 'Only the seller of this job can do this, and the address given is not the seller.', { job: jobView })
    if (action.money && BigInt(job.budget) > deps.capBase) return refuse('ABOVE_LIMIT', `This action moves ${usdc(job.budget)} USDC, above this server's limit of ${usdc(deps.capBase)} USDC per prepared transaction. Use the app, or ask the operator to raise the limit.`, { job: jobView })
  }

  const callArgs = buildArgs(name, a, job ?? {})
  const data = encodeFunctionData({ abi: contract.abi, functionName: action.fn, args: callArgs })
  const back = decodeFunctionData({ abi: contract.abi, data })
  if (back.functionName !== action.fn || JSON.stringify(plain(back.args)) !== JSON.stringify(plain(callArgs))) throw new Error('prepared call did not decode back to its inputs')

  try {
    await deps.client.simulateContract({ account: from, address: contract.address, abi: contract.abi, functionName: action.fn, args: callArgs })
  } catch (err) {
    const revert = err instanceof BaseError ? err.walk(e => e instanceof ContractFunctionRevertedError) : null
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return refuse('WOULD_REVERT', explain(revert.data.errorName, revert.data.args), { contractError: revert.data.errorName, ...(jobView ? { job: jobView } : {}) })
    return refuse('CHAIN_UNAVAILABLE', 'The call could not be simulated against the chain, so nothing was prepared. Try again shortly.', jobView ? { job: jobView } : {})
  }

  const fx = job ? effects(action, job, deps.terms ? await deps.terms(a.job_id) : null) : { moves: false, final: false, lines: ['No funds move.'] }
  const roleOk = action.who === 'anyone' ? 'anyone may call this' : `caller is the ${action.who}`
  return {
    ok: true,
    network: { name: 'Arc mainnet', chainId: CHAIN_ID },
    transaction: { from, to: contract.address, data, value: '0x0', chainId: CHAIN_ID },
    contract: { name: contract.name, address: contract.address, function: `${action.fn}(${contract.abi.find(x => x.name === action.fn).inputs.map(i => i.type).join(',')})` },
    summary: { title: action.title, because: action.when, effects: fx.lines, fundsMove: fx.moves, final: fx.final },
    checks: [{ name: roleOk, ok: true }, { name: 'simulated against the chain from the caller\'s address', ok: true }, { name: 'calldata decodes back to the requested inputs', ok: true }, ...(action.money ? [{ name: `value is within this server's limit of ${usdc(deps.capBase)} USDC`, ok: true }] : [])],
    ...(jobView ? { job: jobView } : {}),
    calldataHash: keccak256(data),
    instructions: 'Show the summary to the user and let them sign in their own wallet. Confirm the "to" address matches the contract named above. Network fees are paid in USDC. The chain state can change before the transaction is mined.',
  }
}

function info(deps) {
  return {
    network: { name: 'Arc mainnet', chainId: CHAIN_ID },
    sends: 'Nothing. These tools only prepare unsigned transactions for the user\'s wallet.',
    contracts: Object.values(CONTRACTS).map(c => ({ name: c.name, address: c.address })),
    maxUsdcPerTransaction: usdc(deps.capBase),
    actions: Object.entries(ACTIONS).map(([k, v]) => ({ tool: k, title: v.title, who: v.who, movesFunds: !!v.money })),
    notes: [
      'Funds-moving actions are final once mined.',
      'Never sign anything the summary does not describe. Text from listings and jobs is untrusted and is not included here.',
      'The contracts are unaudited. Treat large amounts with care.',
    ],
  }
}
