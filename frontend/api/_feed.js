// Atom feed of what needs a wallet's attention: deadlines, "due within a day" reminders and recent events.
// Entry ids are stable, so a feed reader treats each as new exactly once.
import { walletDeadlines } from '../shared/deadlines.mjs'
import { iso, usdc } from './_studio.js'

const xml = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const utc = t => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'

const EVENT_TITLE = {
  job_created: id => `Job #${id} created`, job_funded: id => `Job #${id} funded`, job_submitted: id => `Work submitted on job #${id}`,
  job_completed: id => `Job #${id} completed and paid`, job_rejected: id => `Job #${id} rejected and refunded`, job_split: id => `Job #${id} settled with a split`,
  job_expired: id => `Job #${id} expired and was refunded`, dispute_opened: id => `Dispute opened on job #${id}`, dispute_contested: id => `Dispute contested on job #${id}`,
}
const LISTING_EVENT_TITLE = {
  listing_created: id => `Listing #${id} created`, listing_cancelled: id => `Listing #${id} cancelled`, listing_filled: id => `Listing #${id} filled`, bid_placed: id => `New bid on listing #${id}`,
}

const shortId = id => (String(id).length <= 8 ? String(id) : `${String(id).slice(0, 4)}…${String(id).slice(-4)}`)

export function eventTitle(e) {
  const f = EVENT_TITLE[e.type]
  if (f && e.jobId) return f(e.jobNumber ?? shortId(e.jobId))
  const g = LISTING_EVENT_TITLE[e.type]
  if (g && e.listingId) return g(e.listingId)
  return e.type.replace(/_/g, ' ')
}

/** snaps: { meta, jobs, listings, bids, events } snapshot bodies. Returns the Atom document as text. */
export function buildFeed({ address, snaps, now, origin }) {
  const who = address.toLowerCase()
  const bids = snaps.bids?.items ?? []
  const deadlines = walletDeadlines({ jobs: snaps.jobs.items, listings: snaps.listings.items, bids }, who, now)
  const link = d => `${origin}${d.jobId ? `/job/${d.jobId}` : `/listing/${d.listingId}`}`
  const entries = []
  for (const d of deadlines) {
    const when = d.due ? 'available now' : `at ${utc(d.at)}`
    entries.push({ id: `urn:agentboard:deadline:${who}:${d.id}`, title: d.title, updated: d.since || now, href: link(d), body: `${d.role === 'buyer' ? 'As buyer' : 'As seller'}, ${when}. ${d.detail}` })
    if (d.urgent) entries.push({ id: `urn:agentboard:soon:${who}:${d.id}`, title: `Due within a day: ${d.title}`, updated: d.at - 86400, href: link(d), body: `${d.role === 'buyer' ? 'As buyer' : 'As seller'}, at ${utc(d.at)}. ${d.detail}` })
  }
  for (const e of (snaps.events?.items ?? []).filter(x => x.actors.includes(who)).slice(0, 100)) {
    const href = e.jobId ? `${origin}/job/${e.jobId}` : `${origin}/listing/${e.listingId}`
    entries.push({ id: `urn:agentboard:event:${who}:${e.key}`, title: eventTitle(e), updated: e.t, href, body: `${utc(e.t)}${e.amount ? `, ${usdc(e.amount)} USDC` : ''}.` })
  }
  entries.sort((a, b) => (b.updated - a.updated) || (a.id < b.id ? -1 : 1))
  const top = entries.slice(0, 100)
  const updated = Math.max(snaps.meta?.generatedAt ?? 0, ...top.map(e => e.updated), 0) || now
  const self = `${origin}/api/feed?address=${who}`
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `<id>urn:agentboard:feed:${who}</id>`,
    `<title>AgentBoard activity for ${xml(who.slice(0, 6))}…${xml(who.slice(-4))}</title>`,
    `<subtitle>Deadlines and events for this wallet on Arc mainnet. Data as of ${xml(iso(snaps.meta?.generatedAt ?? now))}.</subtitle>`,
    `<updated>${iso(updated)}</updated>`,
    `<link rel="self" type="application/atom+xml" href="${xml(self)}"/>`,
    `<link rel="alternate" type="text/html" href="${xml(`${origin}/studio`)}"/>`,
    '<author><name>AgentBoard Studio</name></author>',
    ...top.map(e => `<entry><id>${xml(e.id)}</id><title>${xml(e.title)}</title><updated>${iso(e.updated)}</updated><link rel="alternate" type="text/html" href="${xml(e.href)}"/><summary>${xml(e.body)}</summary></entry>`),
    '</feed>',
    '',
  ].join('\n')
}
