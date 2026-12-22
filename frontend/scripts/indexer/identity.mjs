// ERC-8004 identity side-scan. Reads only `Registered` events from Arc mainnet's IdentityRegistry and
// publishes snapshots/identities.json: for wallets that appear in AgentBoard data, the agent ids they registered.
// Read-only, separate state file (identity-state.json) and separate cursor, so a problem here never touches the
// main indexer data. "Registered by" is the wallet that minted the id; the NFT may have been transferred since.
//
//   DATA_DIR               directory holding the main indexer's state.json (default ./data); output goes beside it
//   ARC_RPC_URLS           comma-separated RPC URLs, tried in order
//   IDENTITY_FROM_BLOCK    first block to scan on a fresh start (default 21,000,000; the registry's first mint is
//                          reported at 21,156,191 by a secondary source, so this starts a little earlier)
//   IDENTITY_BUDGET_MS     stop scanning after this long and publish progress (default 240000)
//   IDENTITY_PACE_MS       pause between requests (default 400)
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPublicClient, fallback, http, parseAbiItem } from 'viem'

export const IDENTITY = {
  chainId: 5042,
  registry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  fromBlock: 21_000_000n,
  rpcUrls: ['https://rpc.mainnet.arc.io', 'https://rpc.blockdaemon.mainnet.arc.io', 'https://rpc.drpc.mainnet.arc.io', 'https://rpc.quicknode.mainnet.arc.io'],
  steps: [30000n, 10000n, 2000n, 500n],
}
export const IDENTITY_VERSION = 1
export const MAX_IDS_PER_WALLET = 20
const REGISTERED = parseAbiItem('event Registered(uint256 indexed agentId, string agentURI, address indexed owner)')
const ADDR = /^0x[0-9a-fA-F]{40}$/
const sleep = ms => new Promise(r => setTimeout(r, ms))
const message = err => String(err?.details ?? err?.shortMessage ?? err?.message ?? err)
const isRate = err => /rate|429|too many requests|capacity|unavailable|timeout|timed out/i.test(message(err))
const isRange = err => !isRate(err) && /\brange\b|too many (results|logs)|too large|response size|query returned more than|more than \d+ results/i.test(message(err))

export function emptyIdentityState({ chainId = IDENTITY.chainId, registry = IDENTITY.registry, fromBlock = IDENTITY.fromBlock } = {}) {
  return { version: IDENTITY_VERSION, chainId, registry: registry.toLowerCase(), lastBlock: String(BigInt(fromBlock) - 1n), owners: {} }
}

/** Fold decoded Registered events ({ agentId, owner }) into state. Idempotent per id. */
export function applyRegistered(state, events) {
  for (const e of events) {
    if (!e || !ADDR.test(String(e.owner))) continue
    let id
    try { id = BigInt(e.agentId).toString() } catch { continue }
    const key = e.owner.toLowerCase()
    const row = state.owners[key] ?? (state.owners[key] = { n: 0, ids: [] })
    if (row.ids.includes(id)) continue
    row.n += 1
    row.ids.push(id)
    row.ids.sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))
    if (row.ids.length > MAX_IDS_PER_WALLET) row.ids.length = MAX_IDS_PER_WALLET
  }
  return state
}

/** Wallets that appear in AgentBoard's main state: clients, providers, bidders, listing owners, invitees. */
export function collectWallets(main) {
  const set = new Set()
  const add = a => { if (typeof a === 'string' && ADDR.test(a)) set.add(a.toLowerCase()) }
  for (const j of Object.values(main?.jobs ?? {})) { add(j.client); add(j.provider) }
  for (const l of Object.values(main?.listings ?? {})) { add(l.client); add(l.invitee) }
  for (const b of Object.values(main?.bids ?? {})) add(b.provider)
  return set
}

export function buildIdentities(state, wallets, now, { head, behind }) {
  const out = {}
  for (const w of [...wallets].sort()) { const r = state.owners[w]; if (r) out[w] = { n: r.n, ids: r.ids } }
  return { generatedAt: now, chainId: state.chainId, registry: state.registry, lastBlock: state.lastBlock, head: String(head), behind, wallets: out }
}

/**
 * Scan [lastBlock+1, head] with `fetchRange(a, b) -> [{ agentId, owner }]`. Advances the cursor only over blocks
 * fully read. Shrinks on a range-size error; waits and retries on rate limits; stops (without throwing) on a hard error.
 */
export async function scanRegistered(state, { fetchRange, head, steps = IDENTITY.steps, budgetMs = 240_000, paceMs = 0, retryDelayMs = undefined, log = () => {}, wait = sleep }) {
  const started = Date.now()
  let from = BigInt(state.lastBlock) + 1n
  let stepIdx = 0, chunks = 0, events = 0, failed = false, lastError = ''
  while (from <= head && !failed && (chunks === 0 || Date.now() - started < budgetMs)) {
    const to = (x => (x > head ? head : x))(from + steps[stepIdx] - 1n)
    let got
    for (let attempt = 0; ; attempt++) {
      try { got = await fetchRange(from, to); break } catch (err) {
        if (isRange(err) && stepIdx < steps.length - 1) { stepIdx += 1; log(`range ${from}-${to} too large, trying ${steps[stepIdx]} blocks`); got = null; break }
        // Providers word size limits differently: an unrecognised error that is not about speed also tries a smaller range.
        if (attempt >= 2 && !isRate(err) && stepIdx < steps.length - 1) { stepIdx += 1; log(`range ${from}-${to} keeps failing, trying ${steps[stepIdx]} blocks`); got = null; break }
        if (attempt >= 5) { failed = true; lastError = `getLogs ${from}-${to}: ${message(err).replace(/https?:\/\/\S+/g, '<rpc>').replace(/\s+/g, ' ').slice(0, 160)}`; log(lastError); got = null; break }
        await wait(retryDelayMs ?? Math.min(1500 * 2 ** attempt, 15_000))
      }
    }
    if (got === null) continue
    applyRegistered(state, got)
    state.lastBlock = String(to)
    from = to + 1n
    chunks += 1
    events += got.length
    if (paceMs) await wait(paceMs)
  }
  return { chunks, events, failed, lastError, behind: BigInt(state.lastBlock) < head }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }

export async function runIdentity(opts = {}) {
  const o = { ...IDENTITY, dataDir: 'data', budgetMs: 240_000, paceMs: 0, log: () => {}, now: () => Math.floor(Date.now() / 1000), ...opts }
  const stateFile = path.join(o.dataDir, 'identity-state.json')
  let state = readJson(stateFile)
  const ok = state && state.version === IDENTITY_VERSION && state.chainId === o.chainId && state.registry === o.registry.toLowerCase() && state.owners && typeof state.lastBlock === 'string'
  if (!ok) { o.log('starting from a fresh identity state'); state = emptyIdentityState({ chainId: o.chainId, registry: o.registry, fromBlock: o.fromBlock }) }

  const client = o.client ?? createPublicClient({ transport: fallback(o.rpcUrls.map(u => http(u, { timeout: 15_000, retryCount: 0 })), { retryCount: 0, shouldThrow: isRange }) })
  const chain = await client.getChainId()
  if (chain !== o.chainId) throw new Error(`RPC reports chain ${chain}, expected ${o.chainId}`)
  const head = await client.getBlockNumber()
  const fetchRange = async (a, b) => {
    const logs = await client.getLogs({ address: o.registry, event: REGISTERED, fromBlock: a, toBlock: b })
    return logs.map(l => ({ agentId: l.args.agentId, owner: l.args.owner }))
  }
  const r = await scanRegistered(state, { fetchRange, head, steps: o.steps, budgetMs: o.budgetMs, paceMs: o.paceMs, retryDelayMs: o.retryDelayMs, log: o.log })
  writeAtomic(stateFile, JSON.stringify(state) + '\n')
  const main = readJson(path.join(o.dataDir, 'state.json'))
  const snap = buildIdentities(state, collectWallets(main), o.now(), { head, behind: r.behind })
  // The error is published (URLs stripped) because the workflow step does not fail the run.
  if (r.lastError) snap.lastError = r.lastError
  writeAtomic(path.join(o.dataDir, 'snapshots', 'identities.json'), JSON.stringify(snap) + '\n')
  return { ...r, head: String(head), lastBlock: state.lastBlock, registered: Object.keys(state.owners).length, published: Object.keys(snap.wallets).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  runIdentity({
    dataDir: env.DATA_DIR || 'data',
    rpcUrls: env.ARC_RPC_URLS ? env.ARC_RPC_URLS.split(',').map(s => s.trim()).filter(Boolean) : IDENTITY.rpcUrls,
    fromBlock: BigInt(env.IDENTITY_FROM_BLOCK || IDENTITY.fromBlock),
    budgetMs: Number(env.IDENTITY_BUDGET_MS || 240_000),
    paceMs: Number(env.IDENTITY_PACE_MS || 400),
    log: m => console.log(`[identity] ${m}`),
  }).then(r => console.log(`[identity] done ${JSON.stringify(r)}`)).catch(err => { console.error(`[identity] failed: ${err?.message ?? err}`); process.exit(1) })
}
