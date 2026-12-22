// Shared by the MCP server and the Atom feed: loads the public snapshots published by the indexer.
// Server-side only. The data URL comes from configuration, never from a request.
const DEFAULT_URL = 'https://raw.githubusercontent.com/Siriron/agentboard/data/snapshots'
export const dataUrl = () => (process.env.STUDIO_DATA_URL || DEFAULT_URL).replace(/\/+$/, '')

export const SNAPSHOTS = new Set(['meta', 'overview', 'jobs', 'listings', 'bids', 'agents', 'events', 'identities'])
const cache = new Map() // name -> { at, data }

export class Unavailable extends Error {
  constructor(msg = 'Published data is temporarily unavailable.') { super(msg); this.name = 'Unavailable' }
}

/** Fetches one snapshot with a short cache. Serves the last good copy if a refresh fails. */
export async function loadSnapshot(name, { fetchImpl = fetch, ttlMs = 60_000, nowMs = Date.now } = {}) {
  if (!SNAPSHOTS.has(name)) throw new Error(`unknown snapshot ${name}`)
  const hit = cache.get(name)
  if (hit && nowMs() - hit.at < ttlMs) return hit.data
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 10_000)
    let res
    try { res = await fetchImpl(`${dataUrl()}/${name}.json`, { signal: ctrl.signal, headers: { accept: 'application/json' } }) } finally { clearTimeout(timer) }
    if (!res.ok) throw new Unavailable(res.status === 404 ? 'The indexer has not published this data yet.' : undefined)
    const body = await res.json()
    // identities.json has its own shape: a wallet -> ids map, no schema number or item list.
    const valid = name === 'identities'
      ? !!body?.wallets && typeof body.wallets === 'object' && !Array.isArray(body.wallets)
      : body?.schema === 1 && (name === 'meta' || name === 'overview' || Array.isArray(body.items))
    if (!valid) throw new Unavailable('Published data has an unexpected format.')
    cache.set(name, { at: nowMs(), data: body })
    return body
  } catch (err) {
    if (hit) return hit.data
    throw err instanceof Unavailable ? err : new Unavailable()
  }
}

export const clearSnapshotCache = () => cache.clear()

export const isAddress = v => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v)
export const isDecimalId = (v, max = 78) => typeof v === 'string' && new RegExp(`^\\d{1,${max}}$`).test(v)

/** Base units (6 decimals) to a plain decimal string: "9900" -> "0.0099". */
export function usdc(base) {
  let v
  try { v = BigInt(base ?? 0) } catch { return '0' }
  const neg = v < 0n
  if (neg) v = -v
  const whole = v / 1_000_000n
  const frac = String(v % 1_000_000n).padStart(6, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`
}

export const iso = t => (t ? new Date(t * 1000).toISOString() : null)
