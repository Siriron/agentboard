import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyRegistered, buildIdentities, collectWallets, emptyIdentityState, MAX_IDS_PER_WALLET, prepareState, runIdentity, scanRegistered } from './identity.mjs'

const A = '0x00000000000000000000000000000000000000A1'
const B = '0x00000000000000000000000000000000000000b2'
const C = '0x00000000000000000000000000000000000000c3'
const noWait = async () => {}

describe('applyRegistered', () => {
  it('groups ids by lowercase wallet, sorts numerically, ignores duplicates and junk', () => {
    const s = emptyIdentityState({ fromBlock: 100n })
    applyRegistered(s, [{ agentId: 10n, owner: A }, { agentId: 2n, owner: A.toLowerCase() }, { agentId: 10n, owner: A }, { agentId: 5n, owner: 'nope' }, { agentId: 'x', owner: B }, null as never])
    expect((s.owners as Record<string, { more: boolean; ids: string[] }>)[A.toLowerCase()]).toEqual({ ids: ['2', '10'], more: false })
    expect(Object.keys(s.owners)).toEqual([A.toLowerCase()])
    expect(s.lastBlock).toBe('99')
  })
  it('caps stored ids per wallet and flags that there are more', () => {
    const s = emptyIdentityState()
    applyRegistered(s, Array.from({ length: MAX_IDS_PER_WALLET + 5 }, (_, i) => ({ agentId: BigInt(i), owner: A })))
    const row = (s.owners as Record<string, { more: boolean; ids: string[] }>)[A.toLowerCase()]
    expect(row.ids.length).toBe(MAX_IDS_PER_WALLET)
    expect(row.more).toBe(true)
  })
})

describe('collectWallets / buildIdentities', () => {
  it('publishes only wallets seen in AgentBoard data', () => {
    const main = { jobs: { 1: { client: A, provider: B } }, listings: { 1: { client: A, invitee: null } }, bids: { 1: { provider: C } } }
    const wallets = collectWallets(main)
    expect([...wallets].sort()).toEqual([A, B, C].map(x => x.toLowerCase()).sort())
    const s = emptyIdentityState()
    applyRegistered(s, [{ agentId: 1n, owner: A }, { agentId: 2n, owner: '0x00000000000000000000000000000000000000d4' }])
    const snap = buildIdentities(s, wallets, 5, { head: 50n, behind: false })
    expect(Object.keys(snap.wallets)).toEqual([A.toLowerCase()])
    expect(snap).toMatchObject({ head: '50', behind: false, generatedAt: 5 })
  })
  it('tolerates a missing main state', () => { expect(collectWallets(null).size).toBe(0) })
})

describe('scanRegistered', () => {
  it('tries a smaller range when an unrecognised error keeps repeating', async () => {
    const s = emptyIdentityState({ fromBlock: 1n })
    const r = await scanRegistered(s, { head: 20_000n, steps: [30000n, 10000n], fetchRange: async (a: bigint, b: bigint) => { if (b - a + 1n > 10000n) throw new Error('internal error'); return [] }, wait: noWait })
    expect(r).toMatchObject({ failed: false, behind: false })
  })
  it('advances the cursor over fully read ranges and reports caught up', async () => {
    const s = emptyIdentityState({ fromBlock: 1n })
    const calls: [bigint, bigint][] = []
    const r = await scanRegistered(s, { head: 70_000n, steps: [30000n], fetchRange: async (a: bigint, b: bigint) => { calls.push([a, b]); return a === 1n ? [{ agentId: 1n, owner: A }] : [] }, wait: noWait })
    expect(calls).toEqual([[1n, 30000n], [30001n, 60000n], [60001n, 70000n]])
    expect(s.lastBlock).toBe('70000')
    expect(r).toMatchObject({ chunks: 3, events: 1, failed: false, behind: false })
  })
  it('shrinks the range on a size error', async () => {
    const s = emptyIdentityState({ fromBlock: 1n })
    const sizes: bigint[] = []
    await scanRegistered(s, { head: 20_000n, steps: [30000n, 10000n], fetchRange: async (a: bigint, b: bigint) => { sizes.push(b - a + 1n); if (b - a + 1n > 10000n) throw new Error('query exceeds max block range'); return [] }, wait: noWait })
    expect(sizes).toEqual([20000n, 10000n, 10000n])
    expect(s.lastBlock).toBe('20000')
  })
  it('retries a rate limit and then succeeds without losing blocks', async () => {
    const s = emptyIdentityState({ fromBlock: 1n })
    let n = 0
    const r = await scanRegistered(s, { head: 100n, fetchRange: async () => { if (n++ < 2) throw new Error('429 too many requests'); return [] }, wait: noWait })
    expect(r).toMatchObject({ failed: false, behind: false })
    expect(s.lastBlock).toBe('100')
  })
  it('stops on a hard error and leaves the cursor before the unread range', async () => {
    const s = emptyIdentityState({ fromBlock: 1n })
    let n = 0
    const r = await scanRegistered(s, { head: 70_000n, steps: [30000n], fetchRange: async () => { if (n++ === 0) return []; throw new Error('boom') }, wait: noWait })
    expect(r.failed).toBe(true)
    expect(r.behind).toBe(true)
    expect(s.lastBlock).toBe('30000')
    expect(r.lastError).toContain('boom')
  })
})

describe('runIdentity', () => {
  it('publishes the reason, without the RPC URL, when nothing could be read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'))
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ listings: { 1: { client: A } } }))
    const client = { getChainId: async () => 5042, getBlockNumber: async () => 250n, getLogs: async () => { throw new Error('bad gateway at https://rpc.example/key123') } }
    const r = await runIdentity({ dataDir: dir, client, fromBlock: 101n, steps: [100n], retryDelayMs: 0 })
    expect(r).toMatchObject({ chunks: 0, behind: true })
    const snap = JSON.parse(fs.readFileSync(path.join(dir, 'snapshots', 'identities.json'), 'utf8'))
    expect(snap.lastError).toContain('bad gateway at <rpc>')
    expect(snap.lastError).not.toContain('key123')
  })
  it('checks the chain id, scans with a fake client, resumes from the saved cursor and writes identities.json', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'))
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ jobs: {}, listings: { 1: { client: A } }, bids: {} }))
    const seen: bigint[] = []
    const client = {
      getChainId: async () => 5042,
      getBlockNumber: async () => 250n,
      getLogs: async (p: { fromBlock: bigint }) => { seen.push(p.fromBlock); return p.fromBlock === 101n ? [{ args: { agentId: 7n, owner: A } }] : [] },
    }
    const first = await runIdentity({ dataDir: dir, client, fromBlock: 101n, steps: [100n], log: () => {} })
    expect(first).toMatchObject({ behind: false, lastBlock: '250', published: 1 })
    const snap = JSON.parse(fs.readFileSync(path.join(dir, 'snapshots', 'identities.json'), 'utf8'))
    expect(snap.wallets[A.toLowerCase()]).toEqual({ ids: ['7'], more: false })
    seen.length = 0
    await runIdentity({ dataDir: dir, client: { ...client, getBlockNumber: async () => 300n }, fromBlock: 101n, steps: [100n] })
    expect(seen[0]).toBe(251n)
    await expect(runIdentity({ dataDir: dir, client: { ...client, getChainId: async () => 1 } })).rejects.toThrow(/chain 1/)
  })
})

describe('prepareState', () => {
  const opts = { chainId: 5042, registry: '0xABC', fromBlock: 100n }
  const a = A.toLowerCase(), b = B.toLowerCase()
  it('carries a version 1 cursor over and keeps only the tracked wallets', () => {
    const v1 = { version: 1, chainId: 5042, registry: '0xabc', lastBlock: '900', owners: { [a]: { n: 1, ids: ['7'] }, [b]: { n: 1, ids: ['8'] } } }
    const s = prepareState(v1, new Set([a]), opts)
    expect(s).toMatchObject({ version: 2, lastBlock: '900', tracked: [a], owners: { [a]: { ids: ['7'], more: false } } })
    expect(Object.keys(s.owners)).toEqual([a])
  })
  it('keeps the cursor for known wallets and restarts it for a new one', () => {
    const saved = { ...prepareState(null, new Set([a]), opts), lastBlock: '900' }
    expect(prepareState(saved, new Set([a]), opts).lastBlock).toBe('900')
    expect(prepareState(saved, new Set([a, b]), opts)).toMatchObject({ lastBlock: '99', tracked: [a, b] })
  })
})
