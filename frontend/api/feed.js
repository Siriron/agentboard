// GET /api/feed?address=0x… — Atom feed of deadlines and events for one wallet. Public data only.
import { buildFeed } from './_feed.js'
import { isAddress, loadSnapshot } from './_studio.js'

const origin = req => {
  if (process.env.APP_ORIGIN) return process.env.APP_ORIGIN.replace(/\/+$/, '')
  const host = req.headers['x-forwarded-host'] || req.headers.host || ''
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `https://${host}` : 'https://localhost'
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return res.status(405).json({ error: 'Use GET.' }) }
  const address = String(req.query?.address || '')
  if (!isAddress(address)) return res.status(400).json({ error: 'address must be a 0x wallet address.' })
  try {
    const [meta, jobs, listings, events] = await Promise.all(['meta', 'jobs', 'listings', 'events'].map(n => loadSnapshot(n)))
    let bids = null
    try { bids = await loadSnapshot('bids') } catch { /* optional */ }
    const now = Math.floor(Date.now() / 1000)
    const body = buildFeed({ address, snaps: { meta, jobs, listings, bids, events }, now, origin: origin(req) })
    res.setHeader('Content-Type', 'application/atom+xml; charset=utf-8')
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.status(200).send(body)
  } catch (err) {
    return res.status(503).json({ error: err?.name === 'Unavailable' ? err.message : 'Feed is temporarily unavailable.' })
  }
}
