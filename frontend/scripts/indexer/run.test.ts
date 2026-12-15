import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, type Abi } from 'viem'
import { boardAbi, kernelAbi, routerAbi } from '../../src/protocol/abis'
import { DEFAULTS, runIndexer } from './run.mjs'

const A = '0x00000000000000000000000000000000000000a1'
const B = '0x00000000000000000000000000000000000000b2'
const Z = '0x0000000000000000000000000000000000000000'
const { kernel, board } = DEFAULTS.addresses as Record<string, string>

type RawLog = { address: string; topics: string[]; data: string; blockNumber: string; logIndex: string; transactionHash: string; transactionIndex: string; blockHash: string; removed: boolean }
let logSeq = 0
function mkLog(abi: Abi, address: string, eventName: string, args: Record<string, unknown>, block: number): RawLog {
  const ev = (abi as readonly { type: string; name: string; inputs: { name: string; type: string; indexed?: boolean }[] }[]).find(x => x.type === 'event' && x.name === eventName)!
  const topics = encodeEventTopics({ abi, eventName, args } as never) as string[]
  const nonIndexed = ev.inputs.filter(i => !i.indexed)
  const data = nonIndexed.length ? encodeAbiParameters(nonIndexed as never, nonIndexed.map(i => args[i.name]) as never) : '0x'
  const hex = (n: number) => '0x' + n.toString(16)
  return { address, topics, data, blockNumber: hex(block), logIndex: hex(logSeq++), transactionHash: '0x' + '11'.repeat(32), transactionIndex: '0x0', blockHash: '0x' + '22'.repeat(32), removed: false }
}

interface Mock { url: string; ranges: Array<[number, number]>; close: () => Promise<void>; setHead: (n: number) => void; setDown: (v: boolean) => void; chain: { id: number } }
interface MockOpts { delayFor?: (fromBlock: number) => number; rejectLargeBelow?: number; rateLimitFirst?: number }
async function startMock(logs: RawLog[], head: number, maxRange = 30_000, failFrom?: number, opts: MockOpts = {}): Promise<Mock> {
  const m = { ranges: [] as Array<[number, number]>, head, down: false, chain: { id: 5042 }, limited: 0 }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      const handle = (r: { id: number; method: string; params: unknown[] }) => {
        const ok = (result: unknown) => ({ jsonrpc: '2.0', id: r.id, result })
        const err = (message: string) => ({ jsonrpc: '2.0', id: r.id, error: { code: -32000, message } })
        if (m.down) return err('node unavailable')
        switch (r.method) {
          case 'eth_chainId': return ok('0x' + m.chain.id.toString(16))
          case 'eth_blockNumber': return ok('0x' + m.head.toString(16))
          case 'eth_getLogs': {
            const f = (r.params as [{ fromBlock: string; toBlock: string }])[0]
            const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16)
            m.ranges.push([from, to])
            if (opts.rateLimitFirst !== undefined && m.limited < opts.rateLimitFirst) { m.limited += 1; return err('rate limit exceeded') }
            if (failFrom !== undefined && from >= failFrom) return err('rate limited')
            if (opts.rejectLargeBelow !== undefined && from < opts.rejectLargeBelow && to - from + 1 > 2_000) return err('query exceeds max block range')
            if (to - from + 1 > maxRange) return err('query exceeds max block range')
            return ok(logs.filter(l => { const b = parseInt(l.blockNumber, 16); return b >= from && b <= to }))
          }
          case 'eth_getBlockByNumber': {
            const n = parseInt(r.params[0] as string, 16)
            return ok({ number: '0x' + n.toString(16), hash: '0x' + '33'.repeat(32), parentHash: '0x' + '00'.repeat(32), timestamp: '0x' + (1_700_000_000 + n).toString(16), transactions: [], uncles: [], nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1', gasUsed: '0x0', miner: Z, extraData: '0x', logsBloom: '0x' + '00'.repeat(256), sha3Uncles: '0x' + '00'.repeat(32), stateRoot: '0x' + '00'.repeat(32), receiptsRoot: '0x' + '00'.repeat(32), transactionsRoot: '0x' + '00'.repeat(32), size: '0x1', totalDifficulty: '0x0', mixHash: '0x' + '00'.repeat(32) })
          }
          default: return err(`unsupported ${r.method}`)
        }
      }
      const parsed = JSON.parse(body)
      const delay = !Array.isArray(parsed) && parsed.method === 'eth_getLogs' && opts.delayFor ? opts.delayFor(parseInt(parsed.params[0].fromBlock, 16)) : 0
      const out = JSON.stringify(Array.isArray(parsed) ? parsed.map(handle) : handle(parsed))
      res.setHeader('content-type', 'application/json')
      setTimeout(() => res.end(out), delay)
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}`, ranges: m.ranges, chain: m.chain, setHead: n => { m.head = n }, setDown: v => { m.down = v }, close: () => new Promise(r => { server.close(() => r()) }) }
}

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-idx-')); logSeq = 0 })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

const created = (block: number) => mkLog(kernelAbi as Abi, kernel, 'JobCreated', { jobId: 1n, number: 1n, client: A, provider: B, evaluator: A, hook: Z, expiredAt: 9_999_999_999n, description: '' }, block)
const funded = (block: number) => mkLog(kernelAbi as Abi, kernel, 'JobFunded', { jobId: 1n, client: A, amount: 5_000_000n, feeBps: 100 }, block)
const done = (block: number) => mkLog(kernelAbi as Abi, kernel, 'JobCompleted', { jobId: 1n, reason: '0x' + '00'.repeat(32), toProvider: 4_950_000n, fee: 50_000n }, block)
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
const base = (rpc: Mock, extra = {}) => ({ dataDir: dir, rpcUrls: [rpc.url], fromBlock: 100n, retryDelayMs: 1, ...extra })

describe('runIndexer against a mock Arc RPC', () => {
  it('indexes across several chunks and writes every snapshot', async () => {
    const rpc = await startMock([created(150), funded(40_000), done(70_000)], 75_000)
    const r = await runIndexer(base(rpc))
    await rpc.close()
    expect(r.behind).toBe(false)
    expect(r.lastBlock).toBe('75000')
    expect(r.jobs).toBe(1)
    const overview = read('snapshots/overview.json')
    expect(overview.counts.completed).toBe(1)
    expect(overview.settled).toBe('4950000')
    expect(read('snapshots/jobs.json').items[0].status).toBe(4)
    const agents = read('snapshots/agents.json').items
    expect(agents).toHaveLength(1)
    expect(agents[0].completed).toBe(1)
    expect(read('snapshots/meta.json').lastBlock).toBe('75000')
    expect(rpc.ranges.every(([f, t]) => t - f + 1 <= 30_000)).toBe(true)
  })

  it('steps down when the provider rejects a large range', async () => {
    const rpc = await startMock([created(150), funded(900), done(1_800)], 2_000, 500)
    const r = await runIndexer(base(rpc))
    await rpc.close()
    expect(r.lastBlock).toBe('2000')
    expect(read('snapshots/overview.json').counts.completed).toBe(1)
    expect(rpc.ranges.some(([f, t]) => t - f + 1 > 500)).toBe(true) // the first attempts were too large
    expect(rpc.ranges.at(-1)![1] - rpc.ranges.at(-1)![0] + 1).toBeLessThanOrEqual(500)
  })

  it('is incremental: a second run reads only new blocks and does not double count', async () => {
    const logs = [created(150), funded(300), done(400)]
    const rpc = await startMock(logs, 1_000)
    await runIndexer(base(rpc))
    rpc.ranges.length = 0
    rpc.setHead(1_500)
    const r2 = await runIndexer(base(rpc))
    await rpc.close()
    expect(rpc.ranges[0][0]).toBe(1_001)
    expect(r2.lastBlock).toBe('1500')
    expect(read('snapshots/agents.json').items[0].completed).toBe(1)
    expect(read('snapshots/overview.json').jobs).toBe(1)
  })

  it('fails without writing anything when the RPC is down', async () => {
    const rpc = await startMock([created(150)], 1_000)
    rpc.setDown(true)
    await expect(runIndexer(base(rpc))).rejects.toThrow()
    await rpc.close()
    expect(fs.existsSync(path.join(dir, 'snapshots'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'state.json'))).toBe(false)
  })

  it('refuses an RPC that reports the wrong chain', async () => {
    const rpc = await startMock([], 1_000)
    rpc.chain.id = 1
    await expect(runIndexer(base(rpc))).rejects.toThrow(/chain/)
    await rpc.close()
  })

  it('keeps the previous state when a later run cannot reach the RPC', async () => {
    const rpc = await startMock([created(150), funded(300), done(400)], 1_000)
    await runIndexer(base(rpc))
    const before = fs.readFileSync(path.join(dir, 'snapshots/jobs.json'), 'utf8')
    rpc.setHead(2_000); rpc.setDown(true)
    await expect(runIndexer(base(rpc))).rejects.toThrow()
    await rpc.close()
    expect(fs.readFileSync(path.join(dir, 'snapshots/jobs.json'), 'utf8')).toBe(before)
  })

  it('withholds a from-scratch rebuild until it has caught up, then publishes it once', async () => {
    const rpc = await startMock([created(150), funded(300), done(400)], 5_000)
    const first = await runIndexer({ ...base(rpc), budgetMs: 1, steps: [500n] })
    expect(first.behind).toBe(true); expect(first.published).toBe(false)
    expect(fs.existsSync(path.join(dir, 'snapshots'))).toBe(false)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'rebuild.json'), 'utf8')).head).toBe('5000')
    expect(read('state.json').rebuilding).toBe(true)
    const second = await runIndexer({ ...base(rpc), steps: [500n] })
    await rpc.close()
    expect(second.behind).toBe(false); expect(second.published).toBe(true)
    expect(read('state.json').rebuilding).toBe(false)
    expect(fs.existsSync(path.join(dir, 'rebuild.json'))).toBe(false)
    expect(read('snapshots/meta.json').behind).toBe(false)
    expect(read('snapshots/agents.json').items[0].completed).toBe(1)
  })

  it('keeps rebuild progress and records why it stopped when a range cannot be read', async () => {
    const rpc = await startMock([created(150)], 200_000, 30_000, 31_000)
    const r = await runIndexer({ ...base(rpc), steps: [10_000n] })
    await rpc.close()
    expect(r.published).toBe(false)
    expect(r.lastError).toMatch(/getLogs 40100-50099/)
    expect(r.lastBlock).toBe('40099')
    expect(read('state.json').lastBlock).toBe('40099')
  })

  it('keeps publishing from an established state when a later run falls behind, with the reason', async () => {
    const rpc = await startMock([created(150), funded(300), done(400)], 20_000, 30_000, 31_000)
    const full = await runIndexer({ ...base(rpc), steps: [10_000n] })
    expect(full.published).toBe(true)
    rpc.setHead(200_000)
    const later = await runIndexer({ ...base(rpc), steps: [10_000n] })
    await rpc.close()
    expect(later.published).toBe(true); expect(later.behind).toBe(true)
    expect(read('snapshots/meta.json').lastError).toMatch(/rate limited/)
    expect(read('snapshots/overview.json').counts.completed).toBe(1)
  })

  it('fetches several ranges at once but applies them in chain order', async () => {
    // Later ranges answer first; the lifecycle spans three ranges and must still end Completed.
    const rpc = await startMock([created(150), funded(40_000), done(70_000)], 90_000, 30_000, undefined, { delayFor: from => Math.max(0, 90 - Math.floor(from / 1000)) })
    const r = await runIndexer({ ...base(rpc), steps: [30_000n], concurrency: 3 })
    await rpc.close()
    expect(r.lastBlock).toBe('90000')
    expect(read('snapshots/jobs.json').items[0].status).toBe(4)
    expect(read('snapshots/agents.json').items[0].completed).toBe(1)
    expect(r.stats.batches).toBeLessThan(r.chunks) // really did batch
  })

  it('steps down on a range error without asking the backup endpoints', async () => {
    const primary = await startMock([created(150)], 5_000, 500)
    const backup = await startMock([created(150)], 5_000)
    await runIndexer({ ...base(primary), rpcUrls: [primary.url, backup.url], steps: [30_000n, 10_000n, 2_000n, 500n] })
    const hits = backup.ranges.length
    await primary.close(); await backup.close()
    expect(hits).toBe(0)
  })

  it('goes back to larger ranges after a clean stretch', async () => {
    const rpc = await startMock([created(150)], 200_000, 30_000, undefined, { rejectLargeBelow: 10_000 })
    const r = await runIndexer({ ...base(rpc), steps: [30_000n, 10_000n, 2_000n], budgetMs: 60_000 })
    await rpc.close()
    expect(r.stats.stepDowns).toBeGreaterThanOrEqual(2)
    expect(rpc.ranges.some(([f, t]) => f > 40_000 && t - f + 1 >= 10_000)).toBe(true)
    expect(r.lastBlock).toBe('200000')
  })

  it('treats rate limits as a reason to try another endpoint, not as a range error', async () => {
    const limited = await startMock([created(150)], 3_000, 30_000, 0) // every getLogs answers "rate limited"
    const healthy = await startMock([created(150)], 3_000)
    const r = await runIndexer({ ...base(limited), rpcUrls: [limited.url, healthy.url], steps: [1_000n] })
    const asked = healthy.ranges.length
    await limited.close(); await healthy.close()
    expect(asked).toBeGreaterThan(0)
    expect(r.lastBlock).toBe('3000')
  })

  it('counts the errors it saw so a slow run can be diagnosed', async () => {
    const rpc = await startMock([created(150)], 20_000, 30_000, undefined, { rejectLargeBelow: 10_000 })
    const r = await runIndexer({ ...base(rpc), steps: [30_000n, 2_000n] })
    await rpc.close()
    expect(Object.keys(r.stats.errors).join(' ')).toMatch(/range/)
    expect(Object.values(r.stats.errors as Record<string, number>).reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
  })

  it('answers a rate limit by waiting and asking again for the same range, never by asking for less', async () => {
    const rpc = await startMock([created(150), funded(300), done(400)], 90_000, 30_000, undefined, { rateLimitFirst: 4 })
    const r = await runIndexer({ ...base(rpc), steps: [30_000n, 10_000n, 2_000n], paceMs: 1, rateFloorMs: 1, maxPaceMs: 8 })
    await rpc.close()
    expect(r.stats.stepDowns).toBe(0)
    expect(r.stats.retries).toBeGreaterThanOrEqual(1)
    expect(r.stats.maxPaceMs).toBeGreaterThan(1)
    expect((r.stats.errors as Record<string, number>)['rate limit exceeded']).toBeGreaterThanOrEqual(1)
    expect(r.lastBlock).toBe('90000')
    expect(rpc.ranges.every(([f, t]) => t - f + 1 === 30_000 || t === 90_000)).toBe(true) // ranges stayed at full size
    expect(read('snapshots/agents.json').items[0].completed).toBe(1)
  })

  it('gives up cleanly when the limit never lifts, keeping the progress it made', async () => {
    const rpc = await startMock([created(150)], 100_000, 30_000, 31_000)
    const r = await runIndexer({ ...base(rpc), steps: [10_000n] })
    await rpc.close()
    expect(r.lastError).toMatch(/getLogs 40100-50099: rate limited/)
    expect(r.stats.retries).toBe(6)
    expect(r.lastBlock).toBe('40099')
  })

  it('reports how the run went', async () => {
    const rpc = await startMock([created(150)], 3_000)
    const r = await runIndexer({ ...base(rpc), steps: [1_000n] })
    await rpc.close()
    expect(r.stats).toMatchObject({ stepDowns: 0, retries: 0 })
    expect(read('snapshots/meta.json').run.batches).toBeGreaterThan(0)
  })

  it('uses the same contract addresses as the app', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/lib/networks.js'), 'utf8')
    for (const a of Object.values(DEFAULTS.addresses as Record<string, string>)) expect(src).toContain(a)
  })
})
