// AgentBoard Studio indexer runner. Reads AgentBoard V2 events from Arc mainnet, folds them into state
// (lib.mjs) and writes JSON snapshots. Runs in GitHub Actions; the result lives on the `data` branch.
//
//   DATA_DIR              output directory (default ./data); holds state.json and snapshots/
//   ARC_RPC_URLS          comma-separated RPC URLs, tried in order (default: the public Arc mainnet endpoints)
//   INDEXER_FROM_BLOCK    first block to scan on a fresh start (default: the app's V2 start block)
//   INDEXER_BUDGET_MS     stop fetching after this long and publish what is done (default 270000)
//   INDEXER_PACE_MS       pause between requests, doubled automatically after a rate limit (default 400)
//   INDEXER_CONCURRENCY   ranges requested at once (default 1)
//
// Safe by construction: it checks the chain id, only advances the cursor over blocks it fully read, and
// writes files atomically. If every RPC fails before any progress it exits non-zero and writes nothing.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPublicClient, decodeEventLog, fallback, http } from 'viem'
import { boardAbi, kernelAbi, routerAbi } from '../../src/protocol/abis.ts'
import { applyEvents, buildSnapshots, emptyState, STATE_VERSION } from './lib.mjs'

export const DEFAULTS = {
  chainId: 5042,
  fromBlock: 27766000n,
  rpcUrls: ['https://rpc.mainnet.arc.io', 'https://rpc.blockdaemon.mainnet.arc.io', 'https://rpc.drpc.mainnet.arc.io', 'https://rpc.quicknode.mainnet.arc.io'],
  addresses: {
    kernel: '0x7342462dF8373a84e7d8F0E5336E3730c6a0fCC5',
    router: '0x483EB91ad48387210B9DD92301Cc99B86e6d4815',
    board: '0x74082C582Dac7074938A2c06b5F4a02f9e9622A6',
  },
  steps: [30000n, 10000n, 2000n, 500n], // Arc's public gateway caps eth_getLogs at 30,000 blocks
}

const EVENT_ABI = [...kernelAbi, ...routerAbi, ...boardAbi].filter(x => x.type === 'event')
const sleep = ms => new Promise(r => setTimeout(r, ms))

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}
const json = v => JSON.stringify(v) + '\n'

function loadState(file, want) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    const same = s && s.stateVersion === STATE_VERSION && s.chainId === want.chainId
      && JSON.stringify(s.addresses) === JSON.stringify(want.addresses) && s.jobs && s.listings && s.bids && s.router && Array.isArray(s.feed)
    return same ? s : null
  } catch { return null }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) }
  }))
  return out
}

/** Run one indexing pass. Returns a summary. Throws when nothing could be read. */
export async function runIndexer(opts = {}) {
  const o = { ...DEFAULTS, dataDir: 'data', budgetMs: 270_000, paceMs: 0, concurrency: 1, log: () => {}, now: () => Math.floor(Date.now() / 1000), ...opts }
  const addresses = { kernel: o.addresses.kernel, router: o.addresses.router, board: o.addresses.board }
  const stateFile = path.join(o.dataDir, 'state.json')
  const started = Date.now()

  let state = loadState(stateFile, { chainId: o.chainId, addresses })
  if (!state) { o.log('starting from a fresh state'); state = emptyState({ chainId: o.chainId, fromBlock: o.fromBlock, addresses }) }

  // A range or rate-limit error means "ask for less", so it must not wait for every backup endpoint to time out first.
  // Published in meta.json, so URLs (which may carry an API key) are removed.
  const message = err => String(err?.details ?? err?.shortMessage ?? err?.message ?? err).replace(/https?:\/\/\S+/g, '<rpc>')
  const isRate = err => /rate|429|too many requests|capacity|unavailable|timeout|timed out/i.test(message(err))
  // Only a clear "range too large" answer is about size. Rate limits and timeouts are about speed, so asking for less would only make more requests.
  const isRange = err => !isRate(err) && /\brange\b|too many (results|logs)|too large|response size|query returned more than|more than \d+ results/i.test(message(err))
  const client = createPublicClient({
    transport: fallback(o.rpcUrls.map(u => http(u, { timeout: 15_000, retryCount: 0 })), { retryCount: 0, shouldThrow: isRange }),
  })
  const chain = await client.getChainId()
  if (chain !== o.chainId) throw new Error(`RPC reports chain ${chain}, expected ${o.chainId}`)
  const head = await client.getBlockNumber()

  const addrs = [addresses.kernel, addresses.router, addresses.board]
  const fetchRange = (a, b) => client.getLogs({ address: addrs, fromBlock: a, toBlock: b })
  let from = BigInt(state.lastBlock) + 1n
  let stepIdx = 0, okStreak = 0, recoverAfter = 12 // doubles each time a recovery is attempted, so a size limit that keeps biting is not probed constantly
  let chunks = 0, events = 0, failed = false, lastError = ''
  const basePace = o.paceMs
  let pace = basePace, calm = 0 // pause between batches; doubles on a rate limit and relaxes after a calm stretch
  const stats = { batches: 0, stepDowns: 0, retries: 0, rpcMs: 0, sleepMs: 0, maxPaceMs: pace, errors: {} }
  const fail = (where, err) => { failed = true; lastError = `${where}: ${message(err).replace(/\s+/g, ' ').slice(0, 160)}`; o.log(lastError) }
  const note = err => { const m = message(err).replace(/\s+/g, ' ').slice(0, 90); stats.errors[m] = (stats.errors[m] ?? 0) + 1; if (Object.keys(stats.errors).length > 6) delete stats.errors[Object.keys(stats.errors)[0]] }
  const times = new Map()

  /** One range failed. Shrink on a size error; on anything else wait, slow down and ask again. Returns { shrink } | { logs } | { error }. */
  async function recover(a, b, firstError) {
    let err = firstError
    for (let attempt = 1; ; attempt++) {
      note(err)
      if (isRange(err) && stepIdx < o.steps.length - 1) { stepIdx += 1; stats.stepDowns += 1; okStreak = 0; o.log(`range ${a}-${b} too large, trying ${o.steps[stepIdx]} blocks`); return { shrink: true } }
      if (isRate(err)) { pace = Math.min(Math.max(pace, o.rateFloorMs ?? 250) * 2, o.maxPaceMs ?? 8000); calm = 0; stats.maxPaceMs = Math.max(stats.maxPaceMs, pace) }
      if (attempt > 6) return { error: err }
      stats.retries += 1
      const wait = o.retryDelayMs ?? Math.min(1500 * 2 ** attempt, 15_000)
      stats.sleepMs += wait
      await sleep(wait)
      try { return { logs: await fetchRange(a, b) } } catch (e) { err = e }
    }
  }

  // Always attempt one batch; after that, stop when the time budget is spent or a read failed.
  while (from <= head && !failed && (chunks === 0 || Date.now() - started < o.budgetMs)) {
    // Several ranges can be requested at once, but they are applied strictly in chain order.
    const ranges = []
    for (let f = from; f <= head && ranges.length < o.concurrency;) {
      const t = (x => (x > head ? head : x))(f + o.steps[stepIdx] - 1n)
      ranges.push([f, t]); f = t + 1n
    }
    const t0 = Date.now()
    const settled = await Promise.allSettled(ranges.map(([a, b]) => fetchRange(a, b)))
    stats.batches += 1; stats.rpcMs += Date.now() - t0
    let clean = true

    for (let i = 0; i < ranges.length; i++) {
      const [a, b] = ranges[i]
      let logs
      if (settled[i].status === 'fulfilled') {
        logs = settled[i].value
      } else {
        clean = false
        const r = await recover(a, b, settled[i].reason)
        if (r.shrink) break
        if (r.error) { fail(`getLogs ${a}-${b}`, r.error); break }
        logs = r.logs
      }

      const decoded = []
      for (const l of logs) {
        try {
          const d = decodeEventLog({ abi: EVENT_ABI, data: l.data, topics: l.topics, strict: false })
          decoded.push({ name: d.eventName, args: d.args, block: Number(l.blockNumber), logIndex: Number(l.logIndex), blockNumber: l.blockNumber })
        } catch { /* an event this indexer does not know */ }
      }
      const need = [...new Set(decoded.map(d => d.blockNumber))].filter(x => !times.has(x))
      try {
        await mapLimit(need, 2, async x => {
          const blk = await client.getBlock({ blockNumber: x })
          times.set(x, Number(blk.timestamp))
        })
      } catch (err) { note(err); fail(`block timestamps near ${a}`, err); break }

      applyEvents(state, decoded.map(d => ({ name: d.name, args: d.args, block: d.block, logIndex: d.logIndex, t: times.get(d.blockNumber) })))
      state.lastBlock = String(b)
      from = b + 1n
      chunks += 1
      events += decoded.length
      if (chunks % 20 === 0) writeAtomic(stateFile, json(state)) // resumable progress during a long backfill
    }
    if (clean && !failed) {
      okStreak += ranges.length
      if (okStreak >= recoverAfter && stepIdx > 0) { stepIdx -= 1; okStreak = 0; recoverAfter = Math.min(recoverAfter * 2, 400) } // try larger ranges again
      calm += 1
      if (calm >= 8 && pace > basePace) { pace = Math.max(basePace, Math.floor(pace / 2)); calm = 0 }
    }
    if (pace && !failed) { stats.sleepMs += pace; await sleep(pace) }
  }

  if (chunks === 0 && failed) throw new Error('no blocks could be read from any RPC; nothing was written')

  const behind = BigInt(state.lastBlock) < head
  const now = o.now()
  if (state.rebuilding && behind) {
    // Still building from scratch: keep what is published (older, complete data) and only save progress.
    writeAtomic(stateFile, json(state))
    writeAtomic(path.join(o.dataDir, 'rebuild.json'), json({ lastBlock: state.lastBlock, head: String(head), updatedAt: now, lastError: lastError || undefined, stats }))
    return { chunks, events, head: String(head), lastBlock: state.lastBlock, behind, lastError, published: false, stats, jobs: Object.keys(state.jobs).length, listings: Object.keys(state.listings).length }
  }
  if (!behind) state.rebuilding = false
  const snaps = buildSnapshots(state, now, { head: String(head), behind, ...(lastError ? { lastError } : {}), run: stats })
  for (const [name, body] of Object.entries(snaps)) writeAtomic(path.join(o.dataDir, 'snapshots', name), json(body))
  writeAtomic(stateFile, json(state))
  if (fs.existsSync(path.join(o.dataDir, 'rebuild.json'))) fs.rmSync(path.join(o.dataDir, 'rebuild.json'))
  return { chunks, events, head: String(head), lastBlock: state.lastBlock, behind, lastError, published: true, stats, jobs: Object.keys(state.jobs).length, listings: Object.keys(state.listings).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  runIndexer({
    dataDir: env.DATA_DIR || 'data',
    rpcUrls: env.ARC_RPC_URLS ? env.ARC_RPC_URLS.split(',').map(s => s.trim()).filter(Boolean) : DEFAULTS.rpcUrls,
    fromBlock: BigInt(env.INDEXER_FROM_BLOCK || DEFAULTS.fromBlock),
    budgetMs: Number(env.INDEXER_BUDGET_MS || 270_000),
    paceMs: Number(env.INDEXER_PACE_MS || 400),
    concurrency: Number(env.INDEXER_CONCURRENCY || 1),
    log: m => console.log(`[indexer] ${m}`),
  }).then(r => { console.log(`[indexer] done ${JSON.stringify(r)}`) }).catch(err => { console.error(`[indexer] failed: ${err?.message ?? err}`); process.exit(1) })
}
