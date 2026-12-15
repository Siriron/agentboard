import { custom, createPublicClient, decodeFunctionData, encodeFunctionResult } from 'viem'
import { describe, expect, it } from 'vitest'
import { kernelAbi, routerAbi } from '../../api/_abi.js'
import { KERNEL, ROUTER } from '../../api/_pin-common.js'
import { callTool } from '../../api/_mcp-tools.js'
import { makeLive } from '../../api/mcp.js'
import { deps, NOW } from './fixtures'

const BUYER = '0x00000000000000000000000000000000000000b1'
const SELLER = '0x00000000000000000000000000000000000000a5'
const Z = '0x0000000000000000000000000000000000000000'

// A fake chain that answers getJob and jobState with data encoded by the real ABI, so decoding and field names are exercised.
function chain(state: { status: number; provider?: string; submittedAt?: number; disputedAt?: number; contested?: boolean; routerFails?: boolean }) {
  const calls: string[] = []
  const transport = custom({
    async request({ method, params }: { method: string; params?: unknown[] }) {
      if (method === 'eth_chainId') return '0x13b2'
      if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
      const { to, data } = (params as [{ to: string; data: `0x${string}` }])[0]
      const abi = to.toLowerCase() === KERNEL.toLowerCase() ? kernelAbi : routerAbi
      const { functionName } = decodeFunctionData({ abi, data })
      calls.push(functionName)
      if (functionName === 'getJob') {
        return encodeFunctionResult({ abi: kernelAbi, functionName: 'getJob', result: { client: BUYER, provider: state.provider ?? SELLER, evaluator: Z, hook: Z, budget: 10_000_000n, expiredAt: BigInt(NOW + 86400 * 30), submittedAt: BigInt(state.submittedAt ?? 0), number: 7n, feeBps: 100, status: state.status, deliverable: `0x${'00'.repeat(32)}` } } as never)
      }
      if (state.routerFails) throw new Error('router down')
      return encodeFunctionResult({ abi: routerAbi, functionName: 'jobState', result: [1, 0, state.contested ?? false, BigInt(state.disputedAt ?? 0), [], []] } as never)
    },
  })
  return { client: createPublicClient({ transport }), calls }
}

describe('live job reads', () => {
  it('decodes the Kernel job and the router state into the tool\'s shape', async () => {
    const { client, calls } = chain({ status: 3, submittedAt: NOW - 3600 })
    const v = await makeLive(client).job('123')
    expect(v).toMatchObject({ number: '7', client: BUYER, provider: SELLER, budget: '10000000', feeBps: 100, status: 3, submittedAt: NOW - 3600, review: { state: 1, contested: false, disputedAt: 0, votes: [] } })
    expect(calls).toEqual(['getJob', 'jobState'])
  })
  it('returns null for an id that was never used, and tolerates a router failure', async () => {
    expect(await makeLive(chain({ status: 0 }).client).job('5')).toBeNull()
    const v = await makeLive(chain({ status: 2, routerFails: true }).client).job('5')
    expect(v?.review).toBeNull()
    expect(v?.status).toBe(2)
  })
  it('treats the zero address as no seller and caches briefly', async () => {
    const { client, calls } = chain({ status: 1, provider: Z })
    let t = 0
    const live = makeLive(client, { cacheMs: 1000, now: () => t })
    expect((await live.job('9'))?.provider).toBeNull()
    await live.job('9'); expect(calls.filter(c => c === 'getJob')).toHaveLength(1)
    t = 2000; await live.job('9'); expect(calls.filter(c => c === 'getJob')).toHaveLength(2)
  })
  it('feeds get_job: a live dispute produces dispute deadlines using the verified terms', async () => {
    const { client } = chain({ status: 3, submittedAt: NOW - 86400, disputedAt: NOW - 3600 })
    const out = await callTool('get_job', { job_id: '104' }, deps({ live: makeLive(client) }))
    expect(out).toMatchObject({ source: 'chain', live: true, job: { jobNumber: '7', status: 'submitted', budgetUsdc: '10' } })
    expect(out.deadlines.map((d: { kind: string }) => d.kind).sort()).toEqual(['refund_if_uncontested', 'respond_by'])
  })
})
void ROUTER
