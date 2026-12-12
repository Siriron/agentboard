// AgentBoard Studio indexer: pure folding of AgentBoard V2 contract events into snapshot data.
// No network, no filesystem. Everything here is deterministic and unit-tested (lib.test.ts).
//
// Input is a list of already-decoded events: { name, args, block, logIndex, t }, where t is the block
// timestamp in unix seconds. Every state change is an assignment (never an increment), so applying the
// same event twice leaves the state unchanged.
//
// Amounts are USDC base units (6 decimals) and are stored and published as decimal strings.

export const SCHEMA_VERSION = 1
export const STATUS = { Open: 1, Funded: 2, Submitted: 3, Completed: 4, Rejected: 5, Expired: 6, Split: 7 }

const ZERO = '0x0000000000000000000000000000000000000000'
const META_PREFIX = 'data:application/json;base64,'
const MAX = { title: 120, category: 40, description: 400, link: 200, listings: 500, jobs: 1000, agents: 2000 }

const lc = v => String(v).toLowerCase()
const addr = v => { const a = lc(v ?? ZERO); return a === ZERO ? null : a }
const str = v => String(v ?? '0')
const big = v => { try { return BigInt(v ?? 0) } catch { return 0n } }
const clip = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '')

export function emptyState({ chainId, fromBlock, addresses }) {
  return {
    schema: SCHEMA_VERSION, chainId, addresses,
    fromBlock: String(fromBlock), lastBlock: String(BigInt(fromBlock) - 1n),
    jobs: {}, listings: {}, bids: {}, router: {},
  }
}

/** Listing metadata travels as a base64 JSON data URI. Anything else, or anything malformed, yields null. */
export function decodeListingMeta(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(META_PREFIX) || uri.length > 12_000) return null
  try {
    const o = JSON.parse(Buffer.from(uri.slice(META_PREFIX.length), 'base64').toString('utf8'))
    if (!o || typeof o !== 'object') return null
    const link = typeof o.link === 'string' && /^https:\/\//i.test(o.link) ? o.link.slice(0, MAX.link) : ''
    return { title: clip(o.title, MAX.title), category: clip(o.category, MAX.category), description: clip(o.description, MAX.description), link }
  } catch { return null }
}

const job = (s, id) => (s.jobs[id] ||= { id, funded: false, submitted: false })

/** Apply one decoded event. Unknown events are ignored. */
export function applyEvent(s, ev) {
  const a = ev.args ?? {}
  const t = Number(ev.t) || 0
  switch (ev.name) {
    // ── kernel ──
    case 'JobCreated': {
      const j = job(s, str(a.jobId))
      Object.assign(j, {
        number: str(a.number), client: lc(a.client), provider: addr(a.provider), evaluator: addr(a.evaluator), hook: addr(a.hook),
        expiredAt: Number(a.expiredAt), status: STATUS.Open, createdT: t, createdBlock: Number(ev.block), budget: j.budget ?? '0',
      })
      break
    }
    case 'ProviderSet': job(s, str(a.jobId)).provider = addr(a.provider); break
    case 'BudgetSet': { const j = job(s, str(a.jobId)); if (!j.funded) j.budget = str(a.amount); break }
    case 'JobFunded': Object.assign(job(s, str(a.jobId)), { status: STATUS.Funded, funded: true, budget: str(a.amount), feeBps: Number(a.feeBps), fundedT: t }); break
    case 'JobSubmitted': Object.assign(job(s, str(a.jobId)), { status: STATUS.Submitted, submitted: true, submittedT: t, provider: addr(a.provider), expiredAt: Number(a.newExpiredAt) }); break
    case 'JobCompleted': Object.assign(job(s, str(a.jobId)), { status: STATUS.Completed, toProvider: str(a.toProvider), fee: str(a.fee), finalT: t }); break
    case 'JobRejected': Object.assign(job(s, str(a.jobId)), { status: STATUS.Rejected, refunded: str(a.refunded), rejectedBy: lc(a.by), finalT: t }); break
    case 'JobSplit': Object.assign(job(s, str(a.jobId)), { status: STATUS.Split, providerBps: Number(a.providerBps), toProvider: str(a.toProvider), fee: str(a.fee), refunded: str(a.refunded), finalT: t }); break
    case 'JobExpired': Object.assign(job(s, str(a.jobId)), { status: STATUS.Expired, refunded: str(a.refunded), finalT: t }); break
    case 'DeadlineExtended': job(s, str(a.jobId)).expiredAt = Number(a.newExpiredAt); break
    // ── router ──
    case 'DisputeOpened': (s.router[str(a.jobId)] ||= {}).disputed = true; break
    case 'Contested': (s.router[str(a.jobId)] ||= {}).contested = true; break
    case 'Settled': (s.router[str(a.jobId)] ||= {}).settledHow = clip(String(a.how ?? ''), 32); break
    // ── board ──
    case 'ListingCreated': {
      const id = str(a.listingId)
      const prev = s.listings[id]
      s.listings[id] = {
        id, client: lc(a.client), invitee: addr(a.invitee), specHash: lc(a.specHash), maxBudget: str(a.maxBudget),
        biddingEnds: Number(a.biddingEnds), meta: decodeListingMeta(a.uri), createdT: t, status: prev?.status ?? 1, jobId: prev?.jobId ?? null,
      }
      break
    }
    case 'ListingCancelled': { const l = s.listings[str(a.listingId)]; if (l) l.status = 3; break }
    case 'ListingFilled': {
      const l = s.listings[str(a.listingId)]
      if (l) { l.status = 2; l.jobId = str(a.jobId) }
      const b = s.bids[str(a.listingId)]?.[str(a.bidId)]
      if (b) b.status = 3
      break
    }
    case 'BidPlaced': {
      const lid = str(a.listingId)
      const bids = (s.bids[lid] ||= {})
      const id = str(a.bidId)
      bids[id] = { id, provider: lc(a.provider), price: str(a.price), validUntil: Number(a.validUntil), status: bids[id]?.status ?? 1, placedT: t }
      break
    }
    case 'BidWithdrawn': { const b = s.bids[str(a.listingId)]?.[str(a.bidId)]; if (b && b.status !== 3) b.status = 2; break }
    default: break
  }
}

/** Events are applied in chain order regardless of how they were fetched. */
export function applyEvents(s, events) {
  const sorted = [...events].sort((x, y) => (x.block - y.block) || (x.logIndex - y.logIndex))
  for (const ev of sorted) applyEvent(s, ev)
  return s
}

// ───────────────────────── reputation ─────────────────────────
//
// Deterministic, derived only from Kernel/Router events. See docs/STUDIO.md for the published formula.
//   Finalized job  = a funded job, not self-hired, that ended in Completed, Split, Rejected-after-funding,
//                    or Expired without any delivery.
//   Points         = Completed 1, Split providerBps/10000, Rejected 0, Expired-without-delivery 0.
//   Neutral        = still active; Expired after delivery (the buyer never responded); unfunded rejections.
//   Score          = round(100 * (points + PRIOR*WEIGHT) / (finalized + WEIGHT)), PRIOR 0.5, WEIGHT 3.
export const REPUTATION = { prior: 0.5, weight: 3, emergingAt: 3, establishedAt: 10 }

export function score(points, finalized) {
  return Math.round(100 * (points + REPUTATION.prior * REPUTATION.weight) / (finalized + REPUTATION.weight))
}
export function tier(finalized) {
  return finalized >= REPUTATION.establishedAt ? 'established' : finalized >= REPUTATION.emergingAt ? 'emerging' : 'new'
}

export function buildAgents(s) {
  const byProvider = new Map()
  const row = p => {
    let r = byProvider.get(p)
    if (!r) {
      r = { address: p, hired: 0, active: 0, completed: 0, split: 0, rejected: 0, expiredNoDelivery: 0, expiredAfterDelivery: 0, disputed: 0, selfHired: 0,
        points: 0, paid: 0n, clients: new Map(), firstSeenT: 0, lastActiveT: 0, deliveryHours: [], bidsPlaced: 0, bidsWon: 0 }
      byProvider.set(p, r)
    }
    return r
  }
  for (const j of Object.values(s.jobs)) {
    if (!j.provider || !j.funded) continue
    const r = row(j.provider)
    if (j.client === j.provider) { r.selfHired += 1; continue }
    r.hired += 1
    r.clients.set(j.client, (r.clients.get(j.client) ?? 0) + 1)
    r.firstSeenT = r.firstSeenT ? Math.min(r.firstSeenT, j.createdT || r.firstSeenT) : (j.createdT || 0)
    r.lastActiveT = Math.max(r.lastActiveT, j.finalT || 0, j.submittedT || 0, j.fundedT || 0)
    if (s.router[j.id]?.disputed) r.disputed += 1
    if (j.fundedT && j.submittedT && j.submittedT >= j.fundedT) r.deliveryHours.push((j.submittedT - j.fundedT) / 3600)
    switch (j.status) {
      case STATUS.Funded: case STATUS.Submitted: r.active += 1; break
      case STATUS.Completed: r.completed += 1; r.points += 1; r.paid += big(j.toProvider); break
      case STATUS.Split: r.split += 1; r.points += (j.providerBps ?? 0) / 10000; r.paid += big(j.toProvider); break
      case STATUS.Rejected: if (big(j.refunded) > 0n) r.rejected += 1; break
      case STATUS.Expired: if (j.submitted) r.expiredAfterDelivery += 1; else r.expiredNoDelivery += 1; break
      default: break
    }
  }
  for (const bids of Object.values(s.bids)) {
    for (const b of Object.values(bids)) {
      const r = row(b.provider)
      r.bidsPlaced += 1
      if (b.status === 3) r.bidsWon += 1
    }
  }
  const out = []
  for (const r of byProvider.values()) {
    const finalized = r.completed + r.split + r.rejected + r.expiredNoDelivery
    const topClient = Math.max(0, ...r.clients.values())
    out.push({
      address: r.address,
      score: score(r.points, finalized), tier: tier(finalized), finalized,
      hired: r.hired, active: r.active, completed: r.completed, split: r.split, rejected: r.rejected,
      expiredNoDelivery: r.expiredNoDelivery, expiredAfterDelivery: r.expiredAfterDelivery, disputed: r.disputed, selfHired: r.selfHired,
      paid: String(r.paid), uniqueClients: r.clients.size, topClientShare: r.hired ? Math.round((topClient / r.hired) * 100) : 0,
      avgDeliveryHours: r.deliveryHours.length ? Math.round((r.deliveryHours.reduce((x, y) => x + y, 0) / r.deliveryHours.length) * 10) / 10 : null,
      bidsPlaced: r.bidsPlaced, bidsWon: r.bidsWon, firstSeenT: r.firstSeenT, lastActiveT: r.lastActiveT,
    })
  }
  out.sort((x, y) => (y.score - x.score) || (y.finalized - x.finalized) || (big(y.paid) > big(x.paid) ? 1 : big(y.paid) < big(x.paid) ? -1 : 0) || (x.address < y.address ? -1 : 1))
  return out.slice(0, MAX.agents)
}

// ───────────────────────── snapshots ─────────────────────────

export function buildJobs(s) {
  const listingOf = new Map()
  for (const l of Object.values(s.listings)) if (l.jobId) listingOf.set(l.jobId, l.id)
  return Object.values(s.jobs)
    .filter(j => j.client)
    .sort((x, y) => (BigInt(y.id) > BigInt(x.id) ? 1 : -1))
    .slice(0, MAX.jobs)
    .map(j => ({
      id: j.id, client: j.client, provider: j.provider ?? null, status: j.status, budget: j.budget ?? '0',
      toProvider: j.toProvider ?? null, fee: j.fee ?? null, providerBps: j.providerBps ?? null,
      createdT: j.createdT ?? 0, fundedT: j.fundedT ?? null, submittedT: j.submittedT ?? null, finalT: j.finalT ?? null,
      expiredAt: j.expiredAt ?? 0, disputed: !!s.router[j.id]?.disputed, listingId: listingOf.get(j.id) ?? null,
    }))
}

export function buildListings(s) {
  return Object.values(s.listings)
    .sort((x, y) => (BigInt(y.id) > BigInt(x.id) ? 1 : -1))
    .slice(0, MAX.listings)
    .map(l => {
      const bids = Object.values(s.bids[l.id] ?? {}).filter(b => b.status === 1 || b.status === 3)
      const prices = bids.map(b => big(b.price))
      const lowest = prices.length ? prices.reduce((m, p) => (p < m ? p : m)) : null
      return {
        id: l.id, client: l.client, invitee: l.invitee, maxBudget: l.maxBudget, biddingEnds: l.biddingEnds, status: l.status,
        jobId: l.jobId, createdT: l.createdT, title: l.meta?.title || '', category: l.meta?.category || '', description: l.meta?.description || '',
        link: l.meta?.link || '', activeBids: bids.length, lowestBid: lowest === null ? null : String(lowest),
      }
    })
}

const dayKey = t => new Date(t * 1000).toISOString().slice(0, 10)

export function buildOverview(s, nowSec) {
  const jobs = Object.values(s.jobs).filter(j => j.client)
  const counts = { open: 0, funded: 0, submitted: 0, completed: 0, rejected: 0, expired: 0, split: 0 }
  const names = { 1: 'open', 2: 'funded', 3: 'submitted', 4: 'completed', 5: 'rejected', 6: 'expired', 7: 'split' }
  let settled = 0n, fees = 0n
  const clients = new Set(), providers = new Set()
  const series = new Map()
  for (let i = 29; i >= 0; i--) series.set(dayKey(nowSec - i * 86400), { day: dayKey(nowSec - i * 86400), created: 0, completed: 0, volume: 0n })
  for (const j of jobs) {
    counts[names[j.status]] = (counts[names[j.status]] ?? 0) + 1
    clients.add(j.client)
    if (j.provider && j.funded) providers.add(j.provider)
    if (j.status === STATUS.Completed || j.status === STATUS.Split) { settled += big(j.toProvider); fees += big(j.fee) }
    const c = series.get(dayKey(j.createdT || 0)); if (c) c.created += 1
    if (j.status === STATUS.Completed && j.finalT) { const d = series.get(dayKey(j.finalT)); if (d) { d.completed += 1; d.volume += big(j.toProvider) } }
  }
  const lst = Object.values(s.listings)
  return {
    jobs: jobs.length, counts, settled: String(settled), fees: String(fees), clients: clients.size, providers: providers.size,
    listings: lst.length, openListings: lst.filter(l => l.status === 1 && l.biddingEnds > nowSec).length,
    series: [...series.values()].map(d => ({ ...d, volume: String(d.volume) })),
  }
}

export function buildMeta(s, nowSec, extra = {}) {
  return {
    schema: SCHEMA_VERSION, chainId: s.chainId, addresses: s.addresses, fromBlock: s.fromBlock, lastBlock: s.lastBlock,
    generatedAt: nowSec, counts: { jobs: Object.keys(s.jobs).length, listings: Object.keys(s.listings).length }, ...extra,
  }
}

export function buildSnapshots(s, nowSec, extra = {}) {
  return {
    'meta.json': buildMeta(s, nowSec, extra),
    'overview.json': { schema: SCHEMA_VERSION, ...buildOverview(s, nowSec) },
    'jobs.json': { schema: SCHEMA_VERSION, items: buildJobs(s) },
    'listings.json': { schema: SCHEMA_VERSION, items: buildListings(s) },
    'agents.json': { schema: SCHEMA_VERSION, items: buildAgents(s) },
  }
}
