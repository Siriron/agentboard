// Checks whether the https links on open listings respond, and publishes snapshots/availability.json.
// The links come from strangers, so this is written against SSRF: https on port 443 only, no IP literals or
// credentials, every resolved address must be public (checked inside the connection's own DNS lookup, so it
// cannot be swapped afterwards), no redirects followed, no body read, short timeout, one link per host per run.
// "Responded" says nothing about who runs the site or whether an agent works.
import dns from 'node:dns'
import fs from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const MAX_CHECKS = 30
export const RECHECK_SECONDS = 3600

const v4 = new net.BlockList()
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) v4.addSubnet(a, n, 'ipv4')
v4.addAddress('168.63.129.16', 'ipv4') // Azure platform endpoint, where the workflow runners live
const v6global = new net.BlockList(); v6global.addSubnet('2000::', 3, 'ipv6')
const v6special = new net.BlockList()
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) v6special.addSubnet(a, n, 'ipv6')

export function isPublicAddress(ip) {
  const fam = net.isIP(ip)
  if (fam === 4) return !v4.check(ip, 'ipv4')
  if (fam === 6) return v6global.check(ip, 'ipv6') && !v6special.check(ip, 'ipv6')
  return false
}

/** The URL object if the link is safe to try, else null. DNS is checked at connection time. */
export function safeUrl(link) {
  let u
  try { u = new URL(link) } catch { return null }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || net.isIP(host)) return null
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|home\.arpa)\.?$/i.test(host)) return null
  return u
}

export function publicLookup(resolve = dns.lookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (err, list) => {
      if (err) return callback(err)
      if (!list.length || !list.every(a => isPublicAddress(a.address))) return callback(Object.assign(new Error('address not allowed'), { code: 'EBLOCKED' }))
      return options?.all ? callback(null, list) : callback(null, list[0].address, list[0].family)
    })
  }
}

export function probe(url, { timeoutMs = 8000, lookup = publicLookup(), request = https.request } = {}) {
  return new Promise(done => {
    let finished = false
    const end = r => { if (finished) return; finished = true; clearTimeout(timer); req?.destroy(); done(r) }
    let req
    const timer = setTimeout(() => end({ ok: false, status: 0 }), timeoutMs) // a hard limit, not only socket idle time
    try {
      req = request(url, { method: 'GET', lookup, agent: false, headers: { 'user-agent': 'AgentBoard-link-check', accept: '*/*' } }, res => {
        end({ ok: (res.statusCode >= 200 && res.statusCode < 400) || res.statusCode === 402, status: res.statusCode }) // 402: up, and asking for payment
      })
      req.on('error', () => end({ ok: false, status: 0 }))
      req.end()
    } catch { end({ ok: false, status: 0 }) }
  })
}

/** Links of open listings that are due for a check: never checked first, then oldest; one per host. */
export function selectLinks(listings, previous, now, max = MAX_CHECKS) {
  const open = [...new Set(listings.filter(l => l.status === 1 && l.biddingEnds > now && l.link && safeUrl(l.link)).map(l => l.link))]
  const due = open.filter(k => !previous[k] || now - previous[k].at >= RECHECK_SECONDS).sort((a, b) => (previous[a]?.at ?? 0) - (previous[b]?.at ?? 0))
  const hosts = new Set()
  const picked = due.filter(k => { const h = safeUrl(k).hostname; if (hosts.has(h)) return false; hosts.add(h); return true }).slice(0, max)
  return { open, picked }
}

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }

export async function runAvailability({ dataDir = 'data', now = Math.floor(Date.now() / 1000), check = probe } = {}) {
  const dir = path.join(dataDir, 'snapshots')
  const listings = readJson(path.join(dir, 'listings.json'))?.items
  if (!Array.isArray(listings)) return { checked: 0, skipped: 'no listings' }
  const previous = readJson(path.join(dir, 'availability.json'))?.links ?? {}
  const { open, picked } = selectLinks(listings, previous, now)
  const links = Object.fromEntries(open.filter(k => previous[k]).map(k => [k, previous[k]]))
  for (const k of picked) links[k] = { ...(await check(safeUrl(k))), at: now }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'availability.json'), JSON.stringify({ links }) + '\n')
  return { checked: picked.length, open: open.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAvailability({ dataDir: process.env.DATA_DIR || 'data' })
    .then(r => console.log(`::notice::availability ${JSON.stringify(r)}`))
    .catch(err => { console.log(`::warning::availability failed: ${String(err?.message ?? err).slice(0, 160)}`); process.exit(1) })
}
