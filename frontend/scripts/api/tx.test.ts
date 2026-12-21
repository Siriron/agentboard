import { createPublicClient, custom, decodeFunctionData, encodeErrorResult, encodeFunctionResult, keccak256 } from 'viem'
import { describe, expect, it } from 'vitest'
import { kernelAbi as kernelReadAbi } from '../../api/_abi.js'
import { boardAbi as appBoardAbi, kernelAbi as appKernelAbi, routerAbi as appRouterAbi, usdcAbi as appUsdcAbi } from '../../src/protocol/abis'
import { KERNEL, ROUTER } from '../../api/_pin-common.js'
import { ACTIONS, ARC_USDC, BOARD, CONTRACTS, explain, prepareTx, READS, TX_TOOLS } from '../../api/_tx-tools.js'
import { encodeMeta as appEncodeMeta, hashText as appHashText } from '../../src/protocol/hashing'
import { evalConfigHash } from '../../shared/terms.mjs'
import { handleMcpTx, capFromEnv, prepareEnabled } from '../../api/mcp-tx.js'
import default_ from '../../api/mcp-tx.js'
import { resetRateLimits } from '../../api/mcp.js'

const BUYER = '0x00000000000000000000000000000000000000b1'
const SELLER = '0x00000000000000000000000000000000000000a5'
const STRANGER = '0x00000000000000000000000000000000000000c9'
const Z = '0x0000000000000000000000000000000000000000'
const H = `0x${'ab'.repeat(32)}`
const NOW = 1_800_000_000
const ARB = '0x00000000000000000000000000000000000000d4'
const USDC = 1_000_000n

interface Chain { listing?: { client?: string; invitee?: string; maxBudget?: bigint; biddingEnds?: number; status?: number }; paused?: boolean; min?: bigint; max?: bigint; arbitrator?: string; status: number; budget?: bigint; feeBps?: number; expiredAt?: number; revert?: { contract: 'kernel' | 'router' | 'board'; name: string; args?: unknown[] }; getJobFails?: boolean; simFails?: boolean }
function fake(c: Chain) {
  const seen = { calls: [] as string[], from: '' as string, to: '' as string }
  const byAddress = Object.values(CONTRACTS) as Array<{ address: string; abi: readonly unknown[]; name: string }>
  const client = createPublicClient({
    transport: custom({
      async request({ method, params }: { method: string; params?: unknown[] }) {
        if (method === 'eth_chainId') return '0x13b2'
        if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
        const tx = (params as [{ to: string; from?: string; data: `0x${string}` }])[0]
        const target = byAddress.find(x => x.address.toLowerCase() === tx.to.toLowerCase())
        const readAbi = tx.to.toLowerCase() === KERNEL.toLowerCase() ? READS.kernel : tx.to.toLowerCase() === ROUTER.toLowerCase() ? READS.router : READS.board
        const asRead = (() => { try { return decodeFunctionData({ abi: readAbi as never, data: tx.data }) } catch { return null } })()
        if (asRead) {
          seen.calls.push(`read:${asRead.functionName}`)
          const r = (abi: unknown) => encodeFunctionResult({ abi: abi as never, functionName: asRead.functionName, result: undefined } as never)
          void r
          switch (asRead.functionName) {
            case 'minBudget': return encodeFunctionResult({ abi: READS.kernel, functionName: 'minBudget', result: c.min ?? 10_000n })
            case 'maxBudget': return encodeFunctionResult({ abi: READS.kernel, functionName: 'maxBudget', result: c.max ?? 1000n * USDC })
            case 'paused': return encodeFunctionResult({ abi: READS.kernel, functionName: 'paused', result: !!c.paused })
            case 'arbitrator': return encodeFunctionResult({ abi: READS.router, functionName: 'arbitrator', result: (c.arbitrator ?? ARB) as `0x${string}` })
            case 'listings': {
              const l = c.listing ?? {}
              return encodeFunctionResult({ abi: READS.board, functionName: 'listings', result: [(l.client ?? BUYER) as `0x${string}`, (l.invitee ?? Z) as `0x${string}`, l.maxBudget ?? 50n * USDC, BigInt(l.biddingEnds ?? NOW + 5 * 86400), l.status ?? 1, H as `0x${string}`, 0, 0n] } as never)
            }
          }
        }
        if (tx.to.toLowerCase() === KERNEL.toLowerCase() && tx.data.startsWith('0x')) {
          try {
            const read = decodeFunctionData({ abi: kernelReadAbi, data: tx.data })
            if (read.functionName === 'getJob') {
              seen.calls.push('getJob')
              if (c.getJobFails) throw new Error('rpc down')
              return encodeFunctionResult({ abi: kernelReadAbi, functionName: 'getJob', result: { client: BUYER, provider: c.status === 1 ? Z : SELLER, evaluator: ROUTER, hook: Z, budget: c.budget ?? 10n * USDC, expiredAt: BigInt(c.expiredAt ?? NOW + 86400 * 30), submittedAt: 0n, number: 4n, feeBps: c.feeBps ?? 100, status: c.status, deliverable: `0x${'00'.repeat(32)}` } } as never)
            }
          } catch (e) { if ((e as Error).message === 'rpc down') throw e }
        }
        const fn = decodeFunctionData({ abi: target!.abi as never, data: tx.data }).functionName
        seen.calls.push(`sim:${fn}`); seen.from = tx.from ?? ''; seen.to = tx.to
        if (c.simFails) throw new Error('node exploded')
        if (c.revert) {
          const abi = (CONTRACTS as Record<string, { abi: readonly unknown[] }>)[c.revert.contract].abi
          throw Object.assign(new Error('execution reverted'), { code: 3, data: encodeErrorResult({ abi, errorName: c.revert.name, args: c.revert.args } as never) })
        }
        if (fn === 'createListing' || fn === 'placeBid') return encodeFunctionResult({ abi: CONTRACTS.board.abi as never, functionName: fn, result: 1n } as never) // these return the new id
        return '0x'
      },
    }),
  })
  return { client, seen }
}
const deps = (c: Chain, over: Record<string, unknown> = {}) => { const f = fake(c); return { ...f, deps: { client: f.client, now: () => NOW, capBase: 100n * USDC, terms: async () => null, ...over } } }
const decodeTx = (to: string, data: `0x${string}`) => decodeFunctionData({ abi: (Object.values(CONTRACTS) as unknown as Array<{ address: string; abi: never }>).find(x => x.address.toLowerCase() === to.toLowerCase())!.abi, data })

describe('prepared transactions', () => {
  it('prepares a release of payment with the right target, calldata, effects and checks', async () => {
    const { deps: d, seen } = deps({ status: 3 })
    const r = await prepareTx('prepare_auto_release', { from: STRANGER, job_id: '123' }, d) as Record<string, any>
    expect(r.ok).toBe(true)
    expect(r.network).toEqual({ name: 'Arc mainnet', chainId: 5042 })
    expect(r.transaction).toMatchObject({ from: STRANGER, to: ROUTER, value: '0x0', chainId: 5042 })
    expect(decodeTx(r.transaction.to, r.transaction.data)).toMatchObject({ functionName: 'autoRelease', args: [123n] })
    expect(r.calldataHash).toBe(keccak256(r.transaction.data))
    expect(r.summary).toMatchObject({ fundsMove: true, final: true })
    expect(r.summary.effects.join(' ')).toMatch(/seller receives 9\.9 USDC/)
    expect(r.summary.effects.join(' ')).toMatch(/fee is 0\.1 USDC/)
    expect(r.checks.every((c: { ok: boolean }) => c.ok)).toBe(true)
    expect(seen.from.toLowerCase()).toBe(STRANGER); expect(seen.to.toLowerCase()).toBe(ROUTER.toLowerCase())
    expect(r.job).toMatchObject({ jobNumber: '4', status: 'submitted', buyer: BUYER, seller: SELLER, budgetUsdc: '10' })
  })

  it('refunds go to the buyer with no fee', async () => {
    const r = await prepareTx('prepare_claim_refund', { from: STRANGER, job_id: '9' }, deps({ status: 2 }).deps) as Record<string, any>
    expect(r.contract.name).toBe('AgentKernel')
    expect(r.summary.effects[0]).toBe('The buyer is refunded 10 USDC.')
    expect(r.summary.effects[1]).toMatch(/No fee/)
  })

  it('states the agreed split for a timeout settlement when the terms are published, and says when they are not', async () => {
    const withTerms = await prepareTx('prepare_finalize_timeout', { from: STRANGER, job_id: '9' }, deps({ status: 3 }, { terms: async () => ({ timeoutProviderBps: 5000 }) }).deps) as Record<string, any>
    expect(withTerms.summary.effects[0]).toMatch(/seller receives 50%/)
    const without = await prepareTx('prepare_finalize_timeout', { from: STRANGER, job_id: '9' }, deps({ status: 3 }).deps) as Record<string, any>
    expect(without.summary.effects[0]).toMatch(/not published for this job/)
  })

  it('refuses a caller who is not the right party, without simulating or returning a transaction', async () => {
    const { deps: d, seen } = deps({ status: 3 })
    const approve = await prepareTx('prepare_approve', { from: SELLER, job_id: '5' }, d) as Record<string, any>
    expect(approve).toMatchObject({ ok: false, code: 'WRONG_ROLE', transaction: null })
    const submit = await prepareTx('prepare_submit_work', { from: BUYER, job_id: '5', deliverable_hash: H }, d) as Record<string, any>
    expect(submit.code).toBe('WRONG_ROLE')
    expect(seen.calls.some(c => c.startsWith('sim:'))).toBe(false)
  })

  it('returns the contract\'s reason when the call would revert, and no transaction', async () => {
    const r = await prepareTx('prepare_auto_release', { from: STRANGER, job_id: '5' }, deps({ status: 3, revert: { contract: 'router', name: 'WindowOpen' } }).deps) as Record<string, any>
    expect(r).toMatchObject({ ok: false, code: 'WOULD_REVERT', contractError: 'WindowOpen', transaction: null })
    expect(r.reason).toMatch(/still open/)
    const status = await prepareTx('prepare_claim_refund', { from: STRANGER, job_id: '5' }, deps({ status: 4, revert: { contract: 'kernel', name: 'BadStatus', args: [4] } }).deps) as Record<string, any>
    expect(status.reason).toBe('The job is completed, so this action is not available.')
  })

  it('refuses amounts above the cap before simulating', async () => {
    const { deps: d, seen } = deps({ status: 3, budget: 500n * USDC })
    const r = await prepareTx('prepare_auto_release', { from: STRANGER, job_id: '5' }, d) as Record<string, any>
    expect(r).toMatchObject({ ok: false, code: 'ABOVE_LIMIT' })
    expect(r.reason).toMatch(/500 USDC.*100 USDC/)
    expect(seen.calls.some(c => c.startsWith('sim:'))).toBe(false)
    const fine = await prepareTx('prepare_extend_deadline', { from: BUYER, job_id: '5', extra_days: 3 }, deps({ status: 2, budget: 500n * USDC }).deps) as Record<string, any>
    expect(fine.ok).toBe(true) // the cap only applies to actions that move funds
  })

  it('handles a missing job and an unreachable chain without inventing a transaction', async () => {
    expect(await prepareTx('prepare_approve', { from: BUYER, job_id: '5' }, deps({ status: 0 }).deps)).toMatchObject({ ok: false, code: 'JOB_NOT_FOUND' })
    expect(await prepareTx('prepare_approve', { from: BUYER, job_id: '5' }, deps({ status: 3, getJobFails: true }).deps)).toMatchObject({ ok: false, code: 'CHAIN_UNAVAILABLE', transaction: null })
    expect(await prepareTx('prepare_approve', { from: BUYER, job_id: '5' }, deps({ status: 3, simFails: true }).deps)).toMatchObject({ ok: false, code: 'CHAIN_UNAVAILABLE', transaction: null })
  })

  it('encodes each action\'s arguments exactly', async () => {
    const ext = await prepareTx('prepare_extend_deadline', { from: BUYER, job_id: '5', extra_days: 3 }, deps({ status: 2, expiredAt: NOW + 1000 }).deps) as Record<string, any>
    expect(decodeTx(ext.transaction.to, ext.transaction.data)).toMatchObject({ functionName: 'extendDeadline', args: [5n, BigInt(NOW + 1000 + 3 * 86400)] })
    const sub = await prepareTx('prepare_submit_work', { from: SELLER, job_id: '5', deliverable_hash: H.toUpperCase().replace('0X', '0x') }, deps({ status: 2 }).deps) as Record<string, any>
    expect(decodeTx(sub.transaction.to, sub.transaction.data)).toMatchObject({ functionName: 'submit', args: [5n, H, '0x'] })
    const dis = await prepareTx('prepare_dispute', { from: BUYER, job_id: '5', reason_hash: H }, deps({ status: 3 }).deps) as Record<string, any>
    expect(decodeTx(dis.transaction.to, dis.transaction.data)).toMatchObject({ functionName: 'reject', args: [5n, H, `0x${'00'.repeat(32)}`] })
    const con = await prepareTx('prepare_contest_dispute', { from: SELLER, job_id: '5', evidence_hash: H }, deps({ status: 3 }).deps) as Record<string, any>
    expect(decodeTx(con.transaction.to, con.transaction.data)).toMatchObject({ functionName: 'contest', args: [5n, H] })
  })

  it('board actions target the board and do not read a job', async () => {
    const { deps: d, seen } = deps({ status: 2 })
    const w = await prepareTx('prepare_withdraw_bid', { from: SELLER, listing_id: '3', bid_id: '0' }, d) as Record<string, any>
    expect(w.transaction.to).toBe(BOARD)
    expect(decodeTx(BOARD, w.transaction.data)).toMatchObject({ functionName: 'withdrawBid', args: [3n, 0n] })
    const c = await prepareTx('prepare_cancel_listing', { from: BUYER, listing_id: '3' }, d) as Record<string, any>
    expect(decodeTx(BOARD, c.transaction.data)).toMatchObject({ functionName: 'cancelListing', args: [3n] })
    expect(seen.calls).not.toContain('getJob')
    const bad = await prepareTx('prepare_cancel_listing', { from: STRANGER, listing_id: '3' }, deps({ status: 2, revert: { contract: 'board', name: 'NotClient' } }).deps) as Record<string, any>
    expect(bad.reason).toBe('Only the buyer of this job can do this.')
  })

  it('rejects bad input with an explanation instead of preparing anything', async () => {
    const d = deps({ status: 2 }).deps
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['prepare_approve', { from: '0x123', job_id: '5' }, /from/],
      ['prepare_approve', { from: BUYER, job_id: 'abc' }, /job_id/],
      ['prepare_approve', { from: BUYER, job_id: '9'.repeat(79) }, /job_id/],
      ['prepare_submit_work', { from: SELLER, job_id: '5', deliverable_hash: '0x1234' }, /32-byte/],
      ['prepare_submit_work', { from: SELLER, job_id: '5', deliverable_hash: `0x${'00'.repeat(32)}` }, /zeros/],
      ['prepare_submit_work', { from: SELLER, job_id: '5' }, /required/],
      ['prepare_dispute', { from: BUYER, job_id: '5', reason_hash: H, evidence_hash: 'nope' }, /evidence_hash/],
      ['prepare_extend_deadline', { from: BUYER, job_id: '5', extra_days: 0 }, /extra_days/],
      ['prepare_extend_deadline', { from: BUYER, job_id: '5', extra_days: 400 }, /extra_days/],
      ['prepare_extend_deadline', { from: BUYER, job_id: '5', extra_days: 1.5 }, /extra_days/],
      ['prepare_withdraw_bid', { from: SELLER, listing_id: '1', bid_id: 'x' }, /bid_id/],
      ['prepare_sweep_everything', { from: BUYER }, /Unknown tool/],
    ]
    for (const [name, args, re] of cases) await expect(prepareTx(name, args, d)).rejects.toThrow(re)
  })

  it('explains each contract error in plain language', () => {
    for (const name of ['NotClient', 'NotProvider', 'NotExpired', 'AlreadyExpired', 'BadExpiry', 'WindowClosed', 'WindowOpen', 'AlreadyContested', 'NotContested', 'EnforcedPause', 'BadListing', 'BadBid']) expect(explain(name)).not.toMatch(/contract would reject/)
    expect(explain('SomethingNew')).toMatch(/SomethingNew/)
    expect(explain('BadState', [2])).toMatch(/in dispute/)
  })
})

describe('listings and bids', () => {
  const LISTING = { title: 'Audit a token contract', description: 'Find issues in the 300-line contract.\nReport severity.', category: 'Audit', max_budget_usdc: '25.5', bidding_days: 7 }
  const decodeBoard = (data: `0x${string}`) => decodeFunctionData({ abi: CONTRACTS.board.abi as never, data })
  const run = (name: string, args: Record<string, unknown>, c: Chain = { status: 3 }) => prepareTx(name, args, deps(c).deps) as Promise<Record<string, any>>

  it('publishes a listing exactly as the app would encode it', async () => {
    const r = await run('prepare_create_listing', { from: BUYER, ...LISTING })
    expect(r.ok).toBe(true)
    expect(r.transaction.to).toBe(BOARD)
    const d = decodeBoard(r.transaction.data) as unknown as { functionName: string; args: unknown[] }
    expect(d.functionName).toBe('createListing')
    const expectedUri = appEncodeMeta({ v: 1, title: LISTING.title, description: LISTING.description, category: 'Audit' })
    expect(d.args).toEqual([appHashText(LISTING.description), 25_500_000n, BigInt(NOW + 7 * 86400), Z, expectedUri])
    expect(r.requesterContent).toEqual({ title: LISTING.title, category: 'Audit', description: LISTING.description })
    expect(r.publishedOnChain).toBe(true)
    expect(r.summary.effects.join(' ')).toMatch(/published on-chain and cannot be changed/)
    expect(r.summary.fundsMove).toBe(false)
  })

  it('matches the app for unicode text, surrounding whitespace and a missing category', async () => {
    const r = await run('prepare_create_listing', { from: BUYER, title: '  مراجعة عقد 🔒  ', description: '\n  Naïve “quotes” and 日本語  \n', max_budget_usdc: '1', bidding_days: 1, invited_seller: SELLER.toUpperCase().replace('0X', '0x') })
    const d = decodeBoard(r.transaction.data) as unknown as { args: unknown[] }
    expect(d.args[4]).toBe(appEncodeMeta({ v: 1, title: 'مراجعة عقد 🔒', description: 'Naïve “quotes” and 日本語' }))
    expect(d.args[0]).toBe(appHashText('Naïve “quotes” and 日本語'))
    expect((d.args[3] as string).toLowerCase()).toBe(SELLER)
    expect(r.summary.effects.join(' ')).toContain(`Only ${SELLER} can bid`)
  })

  it('rejects bad listing input and refuses what the chain state does not allow', async () => {
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ ...LISTING, title: '   ' }, /title is required/], [{ ...LISTING, description: '' }, /description is required/], [{ ...LISTING, title: 'x'.repeat(121) }, /at most 120/],
      [{ ...LISTING, description: 'x'.repeat(4001) }, /at most 4000/], [{ ...LISTING, category: 'Magic' }, /category must be one of/], [{ ...LISTING, max_budget_usdc: '0' }, /above zero/],
      [{ ...LISTING, max_budget_usdc: '1.1234567' }, /6 decimals/], [{ ...LISTING, max_budget_usdc: '-5' }, /USDC/], [{ ...LISTING, bidding_days: 0 }, /bidding_days/], [{ ...LISTING, bidding_days: 91 }, /bidding_days/],
      [{ ...LISTING, bidding_days: undefined }, /bidding_days is required/], [{ ...LISTING, invited_seller: BUYER }, /invite yourself/], [{ ...LISTING, title: 'bad\u0000title' }, /control characters/],
    ]
    for (const [args, re] of bad) await expect(prepareTx('prepare_create_listing', { from: BUYER, ...args }, deps({ status: 3 }).deps)).rejects.toThrow(re)
    expect(await run('prepare_create_listing', { from: BUYER, ...LISTING }, { status: 3, paused: true })).toMatchObject({ ok: false, code: 'PAUSED' })
    expect(await run('prepare_create_listing', { from: BUYER, ...LISTING, max_budget_usdc: '0.001' }, { status: 3, min: 10_000n })).toMatchObject({ ok: false, code: 'BUDGET_TOO_LOW' })
    const high = await run('prepare_create_listing', { from: BUYER, ...LISTING, max_budget_usdc: '5000' }, { status: 3, max: 1000n * USDC })
    expect(high.ok).toBe(true); expect(high.warnings[0]).toMatch(/limits a funded job to 1000 USDC/)
  })

  it('explains a revert on listing creation in terms of the listing', async () => {
    const r = await run('prepare_create_listing', { from: BUYER, ...LISTING }, { status: 3, revert: { contract: 'board', name: 'BadListing' } })
    expect(r).toMatchObject({ ok: false, code: 'WOULD_REVERT', transaction: null })
    expect(r.reason).toMatch(/bidding must end in the future/)
  })

  const BID = { listing_id: '3', price_usdc: '20', proposal: 'I will audit it in 3 days.' }
  it('places a bid with the same metadata and terms hash the app produces', async () => {
    const r = await run('prepare_place_bid', { from: SELLER, ...BID })
    expect(r.ok).toBe(true)
    const cfg = { mode: 0, reviewWindow: 3 * 86400, responseWindow: 3 * 86400, decisionWindow: 7 * 86400, timeoutProviderBps: 5000, validators: [] }
    const d = decodeBoard(r.transaction.data) as unknown as { functionName: string; args: unknown[] }
    expect(d.functionName).toBe('placeBid')
    expect(d.args).toEqual([3n, 20_000_000n, evalConfigHash(cfg, ARB), BigInt(NOW + 5 * 86400), appEncodeMeta({ v: 1, proposal: 'I will audit it in 3 days.', config: cfg })])
    expect(r.warnings).toEqual([expect.stringMatching(/shortened to when bidding/)]) // the default listing closes in 5 days, the default offer lasts 7
    const text = r.summary.effects.join(' ')
    expect(text).toMatch(/offer to do the work for 20 USDC/); expect(text.toLowerCase()).toContain(`platform arbitrator (${ARB})`); expect(text).toMatch(/you receive 50%/)
    expect(r.requesterContent).toEqual({ proposal: 'I will audit it in 3 days.' })
  })

  it('encodes custom terms: validator and panel modes, windows and the timeout split', async () => {
    const V1 = '0x00000000000000000000000000000000000000e1', V2 = '0x00000000000000000000000000000000000000e2', V3 = '0x00000000000000000000000000000000000000e3'
    const one = await run('prepare_place_bid', { from: SELLER, ...BID, valid_days: 2, terms: { mode: 'validator', validators: [V1], review_days: 1, response_days: 2, decision_days: 14, seller_share_on_timeout_percent: 0 } })
    const cfg = JSON.parse(Buffer.from((decodeBoard(one.transaction.data).args as string[])[4].split(',')[1], 'base64').toString()).config
    expect(cfg).toEqual({ mode: 1, reviewWindow: 86400, responseWindow: 2 * 86400, decisionWindow: 14 * 86400, timeoutProviderBps: 0, validators: [V1] })
    expect(one.summary.effects.join(' ')).toMatch(/one named validator/)
    const panel = await run('prepare_place_bid', { from: SELLER, ...BID, terms: { mode: 'panel', validators: [V1, V2, V3] } })
    expect(panel.ok).toBe(true); expect(panel.summary.effects.join(' ')).toMatch(/panel of 3 validators/)
  })

  it('refuses terms the router would reject, before anything is prepared', async () => {
    const V1 = '0x00000000000000000000000000000000000000e1', V2 = '0x00000000000000000000000000000000000000e2'
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ mode: 'validator' }, /exactly one validator/], [{ mode: 'panel', validators: [V1, V2] }, /3 or 5/], [{ mode: 'arbitrator', validators: [V1] }, /no validators/],
      [{ mode: 'validator', validators: [BUYER] }, /buyer cannot be a validator/], [{ mode: 'validator', validators: [SELLER] }, /seller cannot be a validator/],
      [{ mode: 'panel', validators: [V1, V1, V2] }, /different/], [{ response_days: 7, decision_days: 2 }, /response window cannot be longer/], [{ review_days: 8 }, /terms.review_days/],
      [{ mode: 'sideways' }, /terms.mode/], [{ validators: ['nope'] }, /validators/], [{ seller_share_on_timeout_percent: 101 }, /seller_share/],
    ]
    for (const [terms, re] of cases) await expect(prepareTx('prepare_place_bid', { from: SELLER, ...BID, terms }, deps({ status: 3 }).deps)).rejects.toThrow(re)
  })

  it('refuses a bid the listing or the platform would not take', async () => {
    const cases: Array<[Chain, Record<string, unknown>, string]> = [
      [{ status: 3, listing: { client: Z } }, BID, 'LISTING_NOT_FOUND'], [{ status: 3, listing: { status: 2 } }, BID, 'LISTING_NOT_OPEN'], [{ status: 3, listing: { biddingEnds: NOW - 1 } }, BID, 'BIDDING_CLOSED'],
      [{ status: 3, listing: { client: SELLER } }, BID, 'OWN_LISTING'], [{ status: 3, listing: { invitee: STRANGER } }, BID, 'NOT_INVITED'], [{ status: 3, listing: { maxBudget: 10n * USDC } }, BID, 'ABOVE_LISTING_MAX'],
      [{ status: 3, min: 1n * USDC }, { ...BID, price_usdc: '0.5' }, 'PRICE_TOO_LOW'], [{ status: 3, max: 10n * USDC }, BID, 'PRICE_TOO_HIGH'], [{ status: 3, paused: true }, BID, 'PAUSED'],
    ]
    for (const [chain, args, code] of cases) expect(await run('prepare_place_bid', { from: SELLER, ...args }, chain), code).toMatchObject({ ok: false, code, transaction: null })
    expect(await run('prepare_place_bid', { from: STRANGER, ...BID }, { status: 3, listing: { invitee: STRANGER } })).toMatchObject({ ok: true })
  })

  it('validates bid input and uses the contract\'s reason for a revert', async () => {
    const bad: Array<[Record<string, unknown>, RegExp]> = [[{ ...BID, price_usdc: 'free' }, /price_usdc/], [{ ...BID, price_usdc: '0' }, /above zero/], [{ ...BID, listing_id: 'x' }, /listing_id/], [{ ...BID, valid_days: 0 }, /valid_days/], [{ ...BID, proposal: 'x'.repeat(2001) }, /at most 2000/], [{ ...BID, terms: 'strict' }, /terms must be an object/]]
    for (const [args, re] of bad) await expect(prepareTx('prepare_place_bid', { from: SELLER, ...args }, deps({ status: 3 }).deps)).rejects.toThrow(re)
    const r = await run('prepare_place_bid', { from: SELLER, ...BID }, { status: 3, revert: { contract: 'board', name: 'BadBid' } })
    expect(r.reason).toMatch(/cannot bid on your own listing/)
  })
})

describe('read calls match the app\'s ABI', () => {
  type Param = { type: string; components?: Param[] }
  const ty = (p: Param): string => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(ty).join(',')})${p.type.slice(5)}` : p.type)
  const sig = (item: unknown) => { const i = item as { name: string; inputs: Param[]; outputs: Param[]; stateMutability: string }; return `${i.name}(${i.inputs.map(ty).join(',')}) ${i.stateMutability} -> ${i.outputs.map(ty).join(',')}` }
  it('every read used to prepare listings and bids exists unchanged', () => {
    const app = { kernel: appKernelAbi, router: appRouterAbi, board: appBoardAbi, usdc: appUsdcAbi } as Record<string, readonly { type: string; name?: string }[]>
    for (const [c, abi] of Object.entries(READS) as Array<[string, readonly { type: string; name?: string }[]]>) {
      for (const f of abi.filter(x => x.type === 'function')) {
        const real = app[c].find(x => x.type === 'function' && x.name === f.name)
        expect(real, `${c}.${f.name}`).toBeDefined()
        expect(sig(f)).toBe(sig(real))
      }
    }
  })
})

describe('signatures match the deployed contracts\' ABIs', () => {
  const app = { kernel: appKernelAbi, router: appRouterAbi, board: appBoardAbi } as Record<string, readonly { type: string; name?: string }[]>
  type Param = { type: string; components?: Param[] }
  const ty = (p: Param): string => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(ty).join(',')})${p.type.slice(5)}` : p.type)
  const sig = (item: unknown) => { const i = item as { type: string; name: string; inputs: Param[]; stateMutability?: string }; return `${i.type} ${i.name}(${i.inputs.map(ty).join(',')})` }
  it('every function a tool can call exists, with identical argument types, in the app\'s ABI', () => {
    for (const [tool, a] of Object.entries(ACTIONS) as Array<[string, { contract: string; fn: string }]>) {
      const mine = (CONTRACTS as Record<string, { abi: readonly { type: string; name?: string }[] }>)[a.contract].abi.find(x => x.type === 'function' && x.name === a.fn)
      const real = app[a.contract].find(x => x.type === 'function' && x.name === a.fn)
      expect(real, `${tool}: ${a.fn} missing from the app ABI`).toBeDefined()
      expect(sig(mine), tool).toBe(sig(real))
    }
  })
  it('every custom error used for explanations exists, with identical arguments, in the app\'s ABI', () => {
    for (const [name, c] of Object.entries(CONTRACTS) as Array<[string, { abi: readonly { type: string; name?: string }[] }]>) {
      for (const e of c.abi.filter(x => x.type === 'error')) {
        const real = app[name].find(x => x.type === 'error' && x.name === e.name)
        expect(real, `${name}.${e.name} missing from the app ABI`).toBeDefined()
        expect(sig(e)).toBe(sig(real))
      }
    }
  })
})

describe('what the server exposes', () => {
  it('describes its limits and every action through prepare_info', async () => {
    const r = await prepareTx('prepare_info', {}, deps({ status: 0 }).deps) as Record<string, any>
    expect(r.network.chainId).toBe(5042)
    expect(r.maxUsdcPerTransaction).toBe('100')
    expect(r.contracts.map((c: { address: string }) => c.address)).toEqual([KERNEL, ROUTER, BOARD, ARC_USDC])
    expect(r.actions).toHaveLength(Object.keys(ACTIONS).length + 1) // plus prepare_hire
    expect(r.sends).toMatch(/Nothing/)
  })
  it('has a schema for every tool that requires the caller and forbids extra fields', () => {
    expect(TX_TOOLS).toHaveLength(17)
    for (const t of TX_TOOLS.filter((x: { name: string }) => x.name !== 'prepare_info')) {
      expect((t.inputSchema as { required?: string[] }).required).toContain('from')
      expect(t.inputSchema.additionalProperties).toBe(false)
      expect(t.description.startsWith('Does not send anything.')).toBe(true)
    }
  })
  it('only ever targets the three AgentBoard contracts', () => {
    const allowed = new Set([KERNEL, ROUTER, BOARD].map(a => a.toLowerCase()))
    for (const c of Object.values(CONTRACTS) as Array<{ address: string }>) expect(allowed.has(c.address.toLowerCase())).toBe(true)
    expect(Object.keys(CONTRACTS)).toEqual(['kernel', 'router', 'board'])
  })
  it('caps are bounded by the contracts\' own maximum and the switch is off by default', () => {
    expect(capFromEnv({})).toBe(100n * USDC)
    expect(capFromEnv({ PREPARE_MAX_USDC: '25.5' })).toBe(25_500_000n)
    expect(capFromEnv({ PREPARE_MAX_USDC: '999999' })).toBe(1000n * USDC)
    expect(capFromEnv({ PREPARE_MAX_USDC: '-4' })).toBe(100n * USDC)
    expect(prepareEnabled({})).toBe(false)
    expect(prepareEnabled({ PREPARE_ENABLED: 'yes' })).toBe(false)
    expect(prepareEnabled({ PREPARE_ENABLED: 'true' })).toBe(true)
  })
})

describe('over MCP', () => {
  const META = 'io.modelcontextprotocol/protocolVersion'
  const call = (name: string, args: Record<string, unknown>, c: Chain = { status: 3 }) => {
    resetRateLimits()
    const f = deps(c)
    return handleMcpTx({ method: 'POST', headers: { host: 'h', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name }, ip: 'tx', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { [META]: '2026-07-28' } } } }, f.deps, {}) as Promise<{ status: number; body: Record<string, any> }>
  }
  it('lists seventeen tools under its own server name', async () => {
    resetRateLimits()
    const r = await handleMcpTx({ method: 'POST', headers: { host: 'h' }, ip: 'tx', body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } } }, deps({ status: 3 }).deps, {}) as { body: Record<string, any> }
    expect(r.body.result.serverInfo.name).toBe('agentboard-transactions')
    expect(r.body.result.instructions).toMatch(/Nothing is sent or signed/)
    const l = await handleMcpTx({ method: 'POST', headers: { host: 'h' }, ip: 'tx', body: { jsonrpc: '2.0', id: 2, method: 'tools/list' } }, deps({ status: 3 }).deps, {}) as { body: Record<string, any> }
    expect(l.body.result.tools).toHaveLength(17)
  })
  it('returns a prepared transaction as structured content', async () => {
    const r = await call('prepare_approve', { from: BUYER, job_id: '5' })
    expect(r.body.result.structuredContent).toMatchObject({ ok: true, transaction: { to: ROUTER } })
  })
  it('reports refusals as normal results and bad input as tool errors', async () => {
    const refused = await call('prepare_approve', { from: SELLER, job_id: '5' })
    expect(refused.body.result.isError).toBeUndefined()
    expect(refused.body.result.structuredContent.code).toBe('WRONG_ROLE')
    const bad = await call('prepare_approve', { from: 'nope', job_id: '5' })
    expect(bad.body.result.isError).toBe(true)
  })
  it('rate limits more strictly than the read server', async () => {
    resetRateLimits()
    const f = deps({ status: 3 })
    let last = 200
    for (let i = 0; i < 21; i++) last = ((await handleMcpTx({ method: 'POST', headers: { host: 'h' }, ip: 'burst', body: { jsonrpc: '2.0', id: i + 1, method: 'ping' } }, f.deps, {})) as { status: number }).status
    expect(last).toBe(429)
  })
  it('is not reachable at all unless enabled', async () => {
    const res: Record<string, any> = { headers: {}, code: 0, body: undefined as unknown }
    res.setHeader = (k: string, v: string) => { res.headers[k] = v }
    res.status = (c: number) => { res.code = c; return res }
    res.json = (b: unknown) => { res.body = b; return res }
    delete process.env.PREPARE_ENABLED
    await default_({ method: 'POST', headers: {}, body: {} }, res)
    expect(res.code).toBe(404)
    expect(res.body).toEqual({ error: 'Not enabled.' })
  })
})
