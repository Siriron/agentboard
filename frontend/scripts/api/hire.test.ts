import { createPublicClient, custom, decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeFunctionResult, keccak256, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { kernelAbi as kernelReadAbi } from '../../api/_abi.js'
import { KERNEL, ROUTER } from '../../api/_pin-common.js'
import { ARC_USDC, BOARD, CONTRACTS, jobIdFor, prepareTx, READS } from '../../api/_tx-tools.js'
import { evalConfigHash } from '../../shared/terms.mjs'
import { boardAbi as appBoardAbi, kernelAbi as appKernelAbi, routerAbi as appRouterAbi, usdcAbi as appUsdcAbi } from '../../src/protocol/abis'

const BUYER = '0x00000000000000000000000000000000000000b1'
const SELLER = '0x00000000000000000000000000000000000000a5'
const STRANGER = '0x00000000000000000000000000000000000000c9'
const ARB = '0x00000000000000000000000000000000000000d4'
const Z = '0x0000000000000000000000000000000000000000'
const NOW = 1_800_000_000
const U = 1_000_000n
const CFG = { mode: 0, reviewWindow: 3 * 86400, responseWindow: 3 * 86400, decisionWindow: 7 * 86400, timeoutProviderBps: 5000, validators: [] as string[] }
const HASH = evalConfigHash(CFG, ARB)
const approveAbi = parseAbi(['function approve(address spender, uint256 amount) returns (bool)'])

interface Chain {
  listing?: { client?: string; status?: number; jobId?: bigint }
  bid?: { provider?: string; price?: bigint; validUntil?: number; status?: number; hash?: string }
  allowance?: bigint; balance?: bigint; nonce?: bigint; paused?: boolean; min?: bigint; max?: bigint; feeBps?: number; usdcAddr?: string
  job?: { client?: string; provider?: string; evaluator?: string; hook?: string; budget?: bigint; expiredAt?: number; status?: number } | null
  configHash?: string; revert?: { contract: 'kernel' | 'router' | 'board'; name: string }; readsFail?: boolean
}
function fake(c: Chain) {
  const seen = { sims: [] as string[] }
  const nonce = c.nonce ?? (c.job ? 1n : 0n)
  const prevId = nonce > 0n ? jobIdFor(BUYER, nonce - 1n) : 0n
  const client = createPublicClient({
    transport: custom({
      async request({ method, params }: { method: string; params?: unknown[] }) {
        if (method === 'eth_chainId') return '0x13b2'
        if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
        if (c.readsFail) throw new Error('rpc down')
        const tx = (params as [{ to: string; data: `0x${string}` }])[0]
        const to = tx.to.toLowerCase()
        const tryRead = (abi: readonly unknown[]) => { try { return decodeFunctionData({ abi: abi as never, data: tx.data }) } catch { return null } }
        const out = (abi: readonly unknown[], fn: string, result: unknown) => encodeFunctionResult({ abi: abi as never, functionName: fn, result } as never)
        if (to === KERNEL.toLowerCase()) {
          const g = tryRead(kernelReadAbi)
          if (g) {
            const id = (g.args as [bigint])[0]
            const j = c.job && id === prevId ? c.job : null
            return out(kernelReadAbi, 'getJob', j
              ? { client: j.client ?? BUYER, provider: j.provider ?? SELLER, evaluator: j.evaluator ?? ROUTER, hook: j.hook ?? BOARD, budget: j.budget ?? 0n, expiredAt: BigInt(j.expiredAt ?? NOW + 14 * 86400), submittedAt: 0n, number: 1n, feeBps: 0, status: j.status ?? 1, deliverable: `0x${'00'.repeat(32)}` }
              : { client: Z, provider: Z, evaluator: Z, hook: Z, budget: 0n, expiredAt: 0n, submittedAt: 0n, number: 0n, feeBps: 0, status: 0, deliverable: `0x${'00'.repeat(32)}` })
          }
          const r = tryRead(READS.kernel)
          if (r) {
            const v: Record<string, unknown> = { usdc: c.usdcAddr ?? ARC_USDC, minBudget: c.min ?? 10_000n, maxBudget: c.max ?? 1000n * U, paused: !!c.paused, clientNonce: nonce, feeBps: c.feeBps ?? 100, predictJobId: jobIdFor(BUYER, nonce) }
            return out(READS.kernel, r.functionName, v[r.functionName])
          }
        }
        if (to === ROUTER.toLowerCase()) {
          const r = tryRead(READS.router)
          if (r) return out(READS.router, r.functionName, r.functionName === 'arbitrator' ? ARB : (c.configHash ?? `0x${'00'.repeat(32)}`))
        }
        if (to === BOARD.toLowerCase()) {
          const r = tryRead(READS.board)
          if (r) {
            if (r.functionName === 'listings') { const l = c.listing ?? {}; return out(READS.board, 'listings', [l.client ?? BUYER, Z, 500n * U, 0n, l.status ?? 1, `0x${'ab'.repeat(32)}`, 1, l.jobId ?? 0n]) }
            const b = c.bid ?? {}; return out(READS.board, 'bids', [b.provider ?? SELLER, b.price ?? 20n * U, BigInt(b.validUntil ?? NOW + 7 * 86400), b.status ?? 1, b.hash ?? HASH])
          }
        }
        if (to === ARC_USDC.toLowerCase()) {
          const r = tryRead(READS.usdc)
          if (r) return out(READS.usdc, r.functionName, r.functionName === 'allowance' ? (c.allowance ?? 0n) : (c.balance ?? 100n * U))
          seen.sims.push('approve')
          return encodeFunctionResult({ abi: approveAbi, functionName: 'approve', result: true })
        }
        const target = Object.values(CONTRACTS).find(x => x.address.toLowerCase() === to) as unknown as { abi: never }
        const fn = decodeFunctionData({ abi: target.abi, data: tx.data }).functionName
        seen.sims.push(fn)
        if (c.revert) throw Object.assign(new Error('execution reverted'), { code: 3, data: encodeErrorResult({ abi: (CONTRACTS as never as Record<string, { abi: never }>)[c.revert.contract].abi, errorName: c.revert.name } as never) })
        if (fn === 'createJob') return encodeFunctionResult({ abi: CONTRACTS.kernel.abi as never, functionName: 'createJob', result: 1n } as never)
        return '0x'
      },
    }),
  })
  return { client, seen }
}
const run = async (c: Chain, args: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
  const f = fake(c)
  const r = await prepareTx('prepare_hire', { from: BUYER, listing_id: '3', bid_id: '0', ...args }, { client: f.client, now: () => NOW, capBase: 100n * U, terms: async () => null, bidTerms: async () => CFG, ...over } as never) as Record<string, any>
  return { r, seen: f.seen }
}
const decode = (tx: { to: string; data: `0x${string}` }) => {
  const t = tx.to.toLowerCase()
  if (t === ARC_USDC.toLowerCase()) return decodeFunctionData({ abi: approveAbi, data: tx.data })
  return decodeFunctionData({ abi: (Object.values(CONTRACTS) as unknown as Array<{ address: string; abi: never }>).find(x => x.address.toLowerCase() === t)!.abi, data: tx.data })
}
const OPEN_JOB = { status: 1, budget: 0n }

describe('job id formula', () => {
  it('reproduces the id of the first real mainnet job', () => {
    expect(jobIdFor('0x40ede296e01e1d57b25697b07d0f1c69077843d0', 0n).toString()).toBe('44884014938734748109469397392233938299427050293161174690299754895069744520295')
  })
})

describe('prepare_hire: the next step comes from chain state', () => {
  it('step 1: allows exactly the price to the kernel, moving no funds', async () => {
    const { r, seen } = await run({ allowance: 0n })
    expect(r.ok).toBe(true)
    expect(r).toMatchObject({ step: 1, of: 5, name: 'approve' })
    expect(r.summary.fundsMove).toBe(false)
    expect(r.transaction.to.toLowerCase()).toBe(ARC_USDC.toLowerCase())
    const d = decode(r.transaction)
    expect(d.functionName).toBe('approve')
    expect(d.args).toEqual([KERNEL, 20n * U])
    expect(seen.sims).toEqual(['approve'])
  })

  it('step 2: creates the job for this seller with the router and board, using the requested deadline', async () => {
    const { r } = await run({ allowance: 20n * U }, { deadline_days: 3 })
    expect(r).toMatchObject({ step: 2, name: 'create' })
    expect(r.hire.continuing).toBe(false)
    const d = decode(r.transaction) as unknown as { functionName: string; args: unknown[] }
    expect(d.functionName).toBe('createJob')
    expect(d.args.map(x => (typeof x === 'string' ? x.toLowerCase() : x))).toEqual([SELLER, ROUTER.toLowerCase(), BigInt(NOW + 3 * 86400), 'agentboard listing #3', BOARD.toLowerCase()])
  })

  it('step 3: locks in the terms the bid committed to', async () => {
    const { r } = await run({ allowance: 20n * U, job: OPEN_JOB })
    expect(r).toMatchObject({ step: 3, name: 'configure' })
    expect(r.hire.continuing).toBe(true)
    const d = decode(r.transaction) as unknown as { args: [bigint, typeof CFG] }
    expect(d.args[0]).toBe(jobIdFor(BUYER, 0n))
    expect(d.args[1]).toEqual(CFG)
    expect(r.transaction.to.toLowerCase()).toBe(ROUTER.toLowerCase())
  })

  it('step 4: sets the agreed price when the job price differs', async () => {
    const { r } = await run({ allowance: 20n * U, job: { ...OPEN_JOB, budget: 5n * U }, configHash: HASH })
    expect(r).toMatchObject({ step: 4, name: 'budget' })
    expect((decode(r.transaction) as unknown as { args: unknown[] }).args).toEqual([jobIdFor(BUYER, 0n), 20n * U, '0x'])
  })

  it('step 5: funds exactly the price, binding the listing and bid, and says it is final', async () => {
    const { r } = await run({ allowance: 20n * U, job: { ...OPEN_JOB, budget: 20n * U }, configHash: HASH, feeBps: 100 }, { bid_id: '0' })
    expect(r).toMatchObject({ step: 5, name: 'fund', alreadyDone: ['approve', 'create', 'configure', 'budget'], remainingAfterThis: [] })
    expect(r.summary).toMatchObject({ fundsMove: true, final: true })
    expect(r.summary.effects.join(' ')).toMatch(/Moves 20 USDC/)
    const d = decode(r.transaction) as unknown as { functionName: string; args: [bigint, bigint, `0x${string}`] }
    expect(d.functionName).toBe('fund')
    expect(d.args[1]).toBe(20n * U)
    expect(decodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], d.args[2])).toEqual([3n, 0n])
    expect(r.calldataHash).toBe(keccak256(r.transaction.data))
  })

  it('reports completion once the listing is filled by this bid', async () => {
    const { r } = await run({ listing: { status: 2, jobId: 77n }, bid: { status: 3 } })
    expect(r).toMatchObject({ ok: true, done: true, transaction: null })
    expect(r.hire.jobId).toBe('77')
  })

  it('ignores an unfinished job that belongs to a different seller, and starts a new one', async () => {
    const { r } = await run({ allowance: 20n * U, job: { ...OPEN_JOB, provider: STRANGER } })
    expect(r).toMatchObject({ step: 2, name: 'create' })
    expect(r.hire.continuing).toBe(false)
  })
})

describe('prepare_hire: refusals', () => {
  const cases: Array<[string, Chain, Record<string, unknown>, string]> = [
    ['not the listing owner', {}, { from: STRANGER }, 'WRONG_ROLE'],
    ['listing cancelled', { listing: { status: 3 } }, {}, 'LISTING_NOT_OPEN'],
    ['bid withdrawn', { bid: { status: 2 } }, {}, 'BID_NOT_ACTIVE'],
    ['bid about to expire', { bid: { validUntil: NOW + 600 } }, {}, 'BID_EXPIRING'],
    ['protocol paused', { paused: true }, {}, 'PAUSED'],
    ['price above the platform maximum', { max: 10n * U }, {}, 'PRICE_OUT_OF_LIMITS'],
    ['price above this server\'s cap', { bid: { price: 150n * U } }, {}, 'ABOVE_LIMIT'],
    ['wallet cannot cover the price', { balance: 5n * U }, {}, 'INSUFFICIENT_USDC'],
    ['unexpected USDC token', { usdcAddr: '0x00000000000000000000000000000000000000ee' }, {}, 'USDC_MISMATCH'],
    ['bid terms do not hash to the committed hash', { bid: { hash: `0x${'11'.repeat(32)}` } }, {}, 'TERMS_UNVERIFIED'],
    ['unfinished job set up with other terms', { allowance: 20n * U, job: OPEN_JOB, configHash: `0x${'22'.repeat(32)}` }, {}, 'JOB_TERMS_MISMATCH'],
    ['unfinished job expires too soon', { allowance: 20n * U, job: { ...OPEN_JOB, expiredAt: NOW + 3000 } }, {}, 'JOB_EXPIRING'],
    ['chain unreadable', { readsFail: true }, {}, 'CHAIN_UNAVAILABLE'],
  ]
  for (const [name, chain, args, code] of cases) {
    it(`refuses and prepares nothing: ${name}`, async () => {
      const { r, seen } = await run(chain, args)
      expect(r).toMatchObject({ ok: false, code, transaction: null })
      expect(seen.sims).toEqual([])
    })
  }

  it('refuses when no terms are available, and accepts terms supplied by the caller only if they hash correctly', async () => {
    const none = await run({}, {}, { bidTerms: async () => null })
    expect(none.r).toMatchObject({ ok: false, code: 'TERMS_UNVERIFIED' })
    const good = await run({}, { terms: CFG }, { bidTerms: async () => null })
    expect(good.r.ok).toBe(true)
    const bad = await run({}, { terms: { ...CFG, timeoutProviderBps: 10_000 } }, { bidTerms: async () => null })
    expect(bad.r).toMatchObject({ ok: false, code: 'TERMS_UNVERIFIED' })
  })

  it('does not trust snapshot terms that fail the hash check', async () => {
    const { r } = await run({}, {}, { bidTerms: async () => ({ ...CFG, reviewWindow: 86400 }) })
    expect(r).toMatchObject({ ok: false, code: 'TERMS_UNVERIFIED' })
  })

  it('returns the contract\'s reason when the simulation would revert, and no transaction', async () => {
    const { r } = await run({ allowance: 20n * U, job: { ...OPEN_JOB, budget: 20n * U }, configHash: HASH, revert: { contract: 'kernel', name: 'BudgetMismatch' } })
    expect(r).toMatchObject({ ok: false, code: 'WOULD_REVERT', contractError: 'BudgetMismatch', transaction: null, step: 5 })
    expect(r.reason).toMatch(/does not match the agreed price/)
  })

  it('validates its inputs', async () => {
    const f = fake({})
    const d = { client: f.client, now: () => NOW, capBase: 100n * U, terms: async () => null, bidTerms: async () => CFG } as never
    await expect(prepareTx('prepare_hire', { from: 'nope', listing_id: '3', bid_id: '0' }, d)).rejects.toThrow(/wallet address/)
    await expect(prepareTx('prepare_hire', { from: BUYER, listing_id: 'x', bid_id: '0' }, d)).rejects.toThrow(/decimal/)
    await expect(prepareTx('prepare_hire', { from: BUYER, listing_id: '3', bid_id: '0', deadline_days: 0 }, d)).rejects.toThrow(/between 1 and 365/)
  })
})

describe('prepare_cancel_open_job', () => {
  const cancel = async (c: Chain, from = BUYER) => {
    const f = fake(c)
    return await prepareTx('prepare_cancel_open_job', { from, job_id: jobIdFor(BUYER, 0n).toString() }, { client: f.client, now: () => NOW, capBase: 100n * U, terms: async () => null } as never) as Record<string, any>
  }
  it('closes an unfunded job: kernel reject with no funds moving', async () => {
    const r = await cancel({ job: OPEN_JOB })
    expect(r.ok).toBe(true)
    expect(r.summary.fundsMove).toBe(false)
    const d = decode(r.transaction) as unknown as { functionName: string; args: unknown[] }
    expect(d.functionName).toBe('reject')
    expect(d.args).toEqual([jobIdFor(BUYER, 0n), `0x${'00'.repeat(32)}`, '0x'])
  })
  it('refuses a funded job and a caller who is not the buyer', async () => {
    expect(await cancel({ job: { status: 2, budget: 20n * U } })).toMatchObject({ ok: false, code: 'JOB_NOT_OPEN' })
    expect(await cancel({ job: OPEN_JOB }, STRANGER)).toMatchObject({ ok: false, code: 'WRONG_ROLE' })
  })
})

describe('hire calls match the app\'s ABIs', () => {
  type Param = { type: string; components?: Param[] }
  const ty = (p: Param): string => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(ty).join(',')})${p.type.slice(5)}` : p.type)
  const sig = (i: unknown) => { const f = i as { name: string; inputs: Param[] }; return `${f.name}(${f.inputs.map(ty).join(',')})` }
  const check = (mine: readonly { type: string; name?: string }[], real: readonly { type: string; name?: string }[], names: string[]) => {
    for (const n of names) {
      const a = mine.find(x => x.type === 'function' && x.name === n), b = real.find(x => x.type === 'function' && x.name === n)
      expect(a, `${n} (tool)`).toBeDefined(); expect(b, `${n} (app)`).toBeDefined()
      expect(sig(a)).toBe(sig(b))
    }
  }
  it('every function used to hire exists with identical argument types', () => {
    check(CONTRACTS.kernel.abi as never, appKernelAbi as never, ['createJob', 'setBudget', 'fund', 'reject'])
    check(CONTRACTS.router.abi as never, appRouterAbi as never, ['configure'])
    check(approveAbi as never, appUsdcAbi as never, ['approve'])
    check(READS.board as never, appBoardAbi as never, ['bids', 'listings'])
  })
})
