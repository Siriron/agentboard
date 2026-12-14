// AgentBoard Studio indexer runner. Reads AgentBoard V2 events from Arc mainnet, folds them into state
// (lib.mjs) and writes JSON snapshots. Runs in GitHub Actions; the result lives on the `data` branch.
//
//   DATA_DIR              output directory (default ./data); holds state.json and snapshots/
//   ARC_RPC_URLS          comma-separated RPC URLs, tried in order (default: the public Arc mainnet endpoints)
//   INDEXER_FROM_BLOCK    first block to scan on a fresh start (default: the app's V2 start block)
//   INDEXER_BUDGET_MS     stop fetching after this long and publish what is done (default 270000)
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
  const o = { ...DEFAULTS, dataDir: 'data', budgetMs: 270_000, paceMs: 0, log: () => {}, now: () => Math.floor(Date.now() / 1000), ...opts }
  const addresses = { kernel: o.addresses.kernel, router: o.addresses.router, board: o.addresses.board }
  const stateFile = path.join(o.dataDir, 'state.json')
  const started = Date.now()

  let state = loadState(stateFile, { chainId: o.chainId, addresses })
  if (!state) { o.log('starting from a fresh state'); state = emptyState({ chainId: o.chainId, fromBlock: o.fromBlock, addresses }) }

  const client = createPublicClient({ transport: fallback(o.rpcUrls.map(u => http(u, { timeout: 20_000, retryCount: 1 }))) })
  const chain = await client.getChainId()
  if (chain !== o.chainId) throw new Error(`RPC reports chain ${chain}, expected ${o.chainId}`)
  const head = await client.getBlockNumber()

  let from = BigInt(state.lastBlock) + 1n
  let stepIdx = 0
  let chunks = 0, events = 0, failed = false, lastError = ''
  const fail = (where, err) => { failed = true; lastError = `${where}: ${String(err?.details ?? err?.shortMessage ?? err?.message ?? err).replace(/\s+/g, ' ').slice(0, 160)}`; o.log(lastError) }
  const times = new Map()

  // Always attempt one chunk; after that, stop when the time budget is spent or a read failed.
  while (from <= head && !failed && (chunks === 0 || Date.now() - started < o.budgetMs)) {
    const to = (b => (b > head ? head : b))(from + o.steps[stepIdx] - 1n)
    let logs
    try {
      logs = await client.getLogs({ address: [addresses.kernel, addresses.router, addresses.board], fromBlock: from, toBlock: to })
    } catch (err) {
      if (stepIdx < o.steps.length - 1) { stepIdx += 1; o.log(`range ${from}-${to} failed, trying ${o.steps[stepIdx]} blocks`); continue }
      // smallest range failed: back off a few times before giving up on this run
      let ok = false
      for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
        await sleep(o.retryDelayMs ?? 2000 * attempt * attempt)
        try { logs = await client.getLogs({ address: [addresses.kernel, addresses.router, addresses.board], fromBlock: from, toBlock: to }); ok = true } catch { /* retry */ }
      }
      if (!ok) { fail(`getLogs ${from}-${to}`, err); break }
    }

    const decoded = []
    for (const l of logs) {
      try {
        const d = decodeEventLog({ abi: EVENT_ABI, data: l.data, topics: l.topics, strict: false })
        decoded.push({ name: d.eventName, args: d.args, block: Number(l.blockNumber), logIndex: Number(l.logIndex), blockNumber: l.blockNumber })
      } catch { /* an event this indexer does not know */ }
    }
    const need = [...new Set(decoded.map(d => d.blockNumber))].filter(b => !times.has(b))
    try {
      await mapLimit(need, 4, async b => {
        const blk = await client.getBlock({ blockNumber: b })
        times.set(b, Number(blk.timestamp))
      })
    } catch (err) { fail(`block timestamps near ${from}`, err); break }

    applyEvents(state, decoded.map(d => ({ name: d.name, args: d.args, block: d.block, logIndex: d.logIndex, t: times.get(d.blockNumber) })))
    state.lastBlock = String(to)
    from = to + 1n
    chunks += 1
    events += decoded.length
    if (chunks % 20 === 0) writeAtomic(stateFile, json(state)) // resumable progress during a long backfill
    if (o.paceMs) await sleep(o.paceMs)
  }

  if (chunks === 0 && failed) throw new Error('no blocks could be read from any RPC; nothing was written')

  const behind = BigInt(state.lastBlock) < head
  const now = o.now()
  if (state.rebuilding && behind) {
    // Still building from scratch: keep what is published (older, complete data) and only save progress.
    writeAtomic(stateFile, json(state))
    writeAtomic(path.join(o.dataDir, 'rebuild.json'), json({ lastBlock: state.lastBlock, head: String(head), updatedAt: now }))
    return { chunks, events, head: String(head), lastBlock: state.lastBlock, behind, lastError, published: false, jobs: Object.keys(state.jobs).length, listings: Object.keys(state.listings).length }
  }
  if (!behind) state.rebuilding = false
  const snaps = buildSnapshots(state, now, { head: String(head), behind, ...(lastError ? { lastError } : {}) })
  for (const [name, body] of Object.entries(snaps)) writeAtomic(path.join(o.dataDir, 'snapshots', name), json(body))
  writeAtomic(stateFile, json(state))
  if (fs.existsSync(path.join(o.dataDir, 'rebuild.json'))) fs.rmSync(path.join(o.dataDir, 'rebuild.json'))
  return { chunks, events, head: String(head), lastBlock: state.lastBlock, behind, lastError, published: true, jobs: Object.keys(state.jobs).length, listings: Object.keys(state.listings).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  runIndexer({
    dataDir: env.DATA_DIR || 'data',
    rpcUrls: env.ARC_RPC_URLS ? env.ARC_RPC_URLS.split(',').map(s => s.trim()).filter(Boolean) : DEFAULTS.rpcUrls,
    fromBlock: BigInt(env.INDEXER_FROM_BLOCK || DEFAULTS.fromBlock),
    budgetMs: Number(env.INDEXER_BUDGET_MS || 270_000),
    paceMs: Number(env.INDEXER_PACE_MS || 250),
    log: m => console.log(`[indexer] ${m}`),
  }).then(r => { console.log(`[indexer] done ${JSON.stringify(r)}`) }).catch(err => { console.error(`[indexer] failed: ${err?.message ?? err}`); process.exit(1) })
}
