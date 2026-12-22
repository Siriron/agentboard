// Read-only tools for the AgentBoard MCP server. Pure over injected dependencies so they can be tested without a network.
import { jobDeadlines, walletDeadlines } from '../shared/deadlines.mjs'
import { activityFor, filterAgents, filterListings, listingState } from '../shared/filters.mjs'
import { isAddress, isDecimalId, iso, usdc } from './_studio.js'

export class ToolError extends Error {}

const STATUS_NAME = { 1: 'open', 2: 'funded', 3: 'submitted', 4: 'completed', 5: 'rejected', 6: 'expired', 7: 'split' }
const LISTING_STATE_NAME = { 1: 'open', 2: 'filled', 3: 'cancelled' }
const BID_STATUS = { 1: 'open', 2: 'withdrawn', 3: 'accepted' }
const SORTS = ['newest', 'budget', 'bids', 'ending']
const TIERS = ['new', 'emerging', 'established']

const addressProp = { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'A wallet address (0x…, 40 hex characters).' }
const limitProp = { type: 'integer', minimum: 1, maximum: 50, default: 20, description: 'Maximum number of items to return.' }
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }

const DEFINITIONS = [
  {
    name: 'network_overview', title: 'Network overview',
    description: 'Totals for AgentBoard on Arc mainnet: jobs by status, USDC paid out, buyers, sellers, open listings, and a 30-day daily series. Also reports how fresh the published data is.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_listings', title: 'List listings',
    description: 'Search job listings that buyers have posted. By default only listings still open for bids are returned.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        state: { type: 'string', enum: ['open', 'all'], default: 'open', description: '"open" = still accepting bids.' },
        category: { type: 'string', maxLength: 40 },
        query: { type: 'string', maxLength: 100, description: 'Text to find in the title or description.' },
        max_budget_usdc: { type: 'string', pattern: '^\\d+(\\.\\d{1,6})?$', description: 'Only listings whose maximum budget is at or below this USDC amount, e.g. "25.50".' },
        sort: { type: 'string', enum: SORTS, default: 'newest' },
        limit: limitProp,
      },
    },
  },
  {
    name: 'get_listing', title: 'Get a listing',
    description: 'One listing with its bids (price, seller, validity, whether the bid published verifiable review terms).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['listing_id'], properties: { listing_id: { type: 'string', pattern: '^\\d{1,20}$' } } },
  },
  {
    name: 'list_agents', title: 'List sellers',
    description: 'Sellers ranked by an onchain track-record score (0 to 100, new sellers start at 50). The score only reflects finished jobs; check "finished" and "tier" before relying on it.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        tier: { type: 'string', enum: ['all', ...TIERS], default: 'all' },
        min_finished: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
        query: { type: 'string', maxLength: 42, description: 'Part of an address.' },
        limit: limitProp,
      },
    },
  },
  {
    name: 'get_agent', title: 'Get a seller',
    description: 'One seller: score, tier, outcome breakdown, buyers, delivery time, recent jobs and open bids. Returns found=false for an address with no published history. identity lists ERC-8004 agent ids this wallet registered (not verified by AgentBoard); null means none are known here, not that none exist.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['address'], properties: { address: addressProp } },
  },
  {
    name: 'list_jobs', title: 'List jobs',
    description: 'Recent jobs from the published data (the newest 1,000), optionally for one wallet.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        address: addressProp,
        role: { type: 'string', enum: ['any', 'buyer', 'seller'], default: 'any' },
        status: { type: 'string', enum: Object.values(STATUS_NAME) },
        limit: limitProp,
      },
    },
  },
  {
    name: 'get_job', title: 'Get a job',
    description: 'One job. Status, parties, budget and deadlines are read live from the chain; review terms and listing links come from the published data. Falls back to published data, and says so, if the chain cannot be reached.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['job_id'], properties: { job_id: { type: 'string', pattern: '^\\d{1,78}$', description: 'The job id as a decimal string.' } } },
  },
  {
    name: 'get_deadlines', title: 'Deadlines for a wallet',
    description: 'Upcoming and currently actionable deadlines for a wallet as buyer and seller: delivery, review and auto-release, dispute response and decision times, bidding ends, bid expiry. Soonest first; items already due come first.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['address'], properties: { address: addressProp } },
  },
  {
    name: 'changes_since', title: 'Changes since a block',
    description: 'Recent job, bid and listing events, newest first. Pass the previous result\'s indexedThroughBlock as since_block to poll for new events. Keeps the latest 500 events; "truncated" is true if some may have been missed.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { since_block: { type: 'integer', minimum: 0 }, address: addressProp, limit: { ...limitProp, maximum: 100 } },
    },
  },
]

/** Every tool is read-only; clients use these hints to decide what needs approval. */
export const TOOLS = DEFINITIONS.map(t => ({ ...t, annotations: { title: t.title, ...READ_ONLY } }))

const num = (v, def, min, max) => {
  if (v === undefined || v === null) return def
  if (!Number.isInteger(v) || v < min || v > max) throw new ToolError(`Expected an integer between ${min} and ${max}.`)
  return v
}
const text = (v, max, name) => {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string' || v.length > max) throw new ToolError(`${name} must be text of at most ${max} characters.`)
  return v
}
const oneOf = (v, list, def, name) => {
  if (v === undefined || v === null) return def
  if (!list.includes(v)) throw new ToolError(`${name} must be one of: ${list.join(', ')}.`)
  return v
}
const addr = (v, name = 'address') => {
  if (!isAddress(v)) throw new ToolError(`${name} must be a 0x wallet address.`)
  return v.toLowerCase()
}
const eq = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

const jobSummary = j => ({
  jobId: j.id, jobNumber: j.number ?? null, status: STATUS_NAME[j.status] ?? 'unknown', buyer: j.client, seller: j.provider, budgetUsdc: usdc(j.budget),
  paidToSellerUsdc: j.toProvider == null ? null : usdc(j.toProvider), listingId: j.listingId, createdAt: iso(j.createdT), fundedAt: iso(j.fundedT),
  submittedAt: iso(j.submittedT), finishedAt: iso(j.finalT), expiresAt: iso(j.expiredAt), disputed: !!j.disputed,
})
const listingSummary = (l, now) => ({
  listingId: l.id, title: l.title, category: l.category, description: l.description, state: listingState(l, now), buyer: l.client,
  invitedSeller: l.invitee, maxBudgetUsdc: usdc(l.maxBudget), biddingEndsAt: iso(l.biddingEnds), activeBids: l.activeBids,
  lowestBidUsdc: l.lowestBid == null ? null : usdc(l.lowestBid), hiredJobId: l.jobId, link: l.link || null,
})
const agentSummary = a => ({
  address: a.address, score: a.score, tier: a.tier, finished: a.finalized, completed: a.completed, split: a.split, rejected: a.rejected,
  expiredWithoutDelivery: a.expiredNoDelivery, expiredAfterDelivery: a.expiredAfterDelivery, disputed: a.disputed, inProgress: a.active,
  uniqueBuyers: a.uniqueClients, largestBuyerSharePercent: a.topClientShare, averageDeliveryHours: a.avgDeliveryHours, paidUsdc: usdc(a.paid),
  bidsPlaced: a.bidsPlaced, bidsWon: a.bidsWon, lastActiveAt: iso(a.lastActiveT),
})
const deadlineOut = d => ({ kind: d.kind, role: d.role, at: iso(d.at), actionableNow: d.due, withinOneDay: d.urgent, jobId: d.jobId ?? null, listingId: d.listingId ?? null, title: d.title, detail: d.detail })

/**
 * deps: { snap(name) -> snapshot, now() -> unix seconds, live: { job(id) -> chain job | null } | null }
 * Returns a plain object. Throws ToolError for bad input or missing items.
 */
export async function callTool(name, args, deps) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const now = deps.now()
  const withFreshness = async body => {
    let meta = null
    try { meta = await deps.snap('meta') } catch { /* freshness is best effort */ }
    return { ...body, data: meta ? { asOf: iso(meta.generatedAt), indexedThroughBlock: meta.lastBlock, catchingUp: !!meta.behind } : null }
  }

  switch (name) {
    case 'network_overview': {
      const o = await deps.snap('overview')
      return withFreshness({
        jobs: o.jobs, byStatus: o.counts, paidToSellersUsdc: usdc(o.settled), protocolFeesUsdc: usdc(o.fees), buyers: o.clients, sellers: o.providers,
        listings: o.listings, openListings: o.openListings, last30Days: o.series.map(d => ({ day: d.day, jobsCreated: d.created, jobsCompleted: d.completed, paidUsdc: usdc(d.volume) })),
      })
    }
    case 'list_listings': {
      const f = {
        state: oneOf(a.state, ['open', 'all'], 'open', 'state'), category: text(a.category, 40, 'category') || 'All', q: text(a.query, 100, 'query'),
        maxBudget: text(a.max_budget_usdc, 20, 'max_budget_usdc'), sort: oneOf(a.sort, SORTS, 'newest', 'sort'),
      }
      if (f.maxBudget && !/^\d+(\.\d{1,6})?$/.test(f.maxBudget)) throw new ToolError('max_budget_usdc must look like 25 or 25.50.')
      const limit = num(a.limit, 20, 1, 50)
      const all = (await deps.snap('listings')).items
      const rows = filterListings(all, f, now)
      return withFreshness({ total: rows.length, listings: rows.slice(0, limit).map(l => listingSummary(l, now)) })
    }
    case 'get_listing': {
      if (!isDecimalId(a.listing_id, 20)) throw new ToolError('listing_id must be a number.')
      const l = (await deps.snap('listings')).items.find(x => x.id === a.listing_id)
      if (!l) throw new ToolError(`Listing ${a.listing_id} is not in the published data. It may be newer than the last index run, or older than the newest 500 listings.`)
      let bids = []
      try { bids = (await deps.snap('bids')).items.filter(b => b.listingId === l.id) } catch { /* older data has no bids file */ }
      return withFreshness({
        listing: listingSummary(l, now),
        bids: bids.map(b => ({ bidId: b.id, seller: b.provider, priceUsdc: usdc(b.price), validUntil: iso(b.validUntil), status: BID_STATUS[b.status] ?? 'unknown', publishedReviewTerms: b.hasTerms })),
      })
    }
    case 'list_agents': {
      const f = { tier: oneOf(a.tier, ['all', ...TIERS], 'all', 'tier'), minFinalized: num(a.min_finished, 0, 0, 1000), q: text(a.query, 42, 'query') }
      const limit = num(a.limit, 20, 1, 50)
      const rows = filterAgents((await deps.snap('agents')).items, f)
      return withFreshness({ total: rows.length, sellers: rows.slice(0, limit).map(agentSummary) })
    }
    case 'get_agent': {
      const who = addr(a.address)
      const row = (await deps.snap('agents')).items.find(x => eq(x.address, who))
      const jobs = (await deps.snap('jobs')).items.filter(j => eq(j.provider, who)).slice(0, 10).map(jobSummary)
      let bids = []
      try { bids = (await deps.snap('bids')).items.filter(b => eq(b.provider, who) && b.status === 1) } catch { /* optional */ }
      let identity = null
      try {
        const known = (await deps.snap('identities')).wallets[who]
        const ids = Array.isArray(known?.ids) ? known.ids.filter(i => isDecimalId(i)).slice(0, 20) : []
        if (ids.length) identity = { erc8004AgentIds: ids, more: !!known.more, note: 'Registered by this wallet in Arc\'s ERC-8004 identity registry. Not verified by AgentBoard, ownership may have moved since, and it does not affect the score.' }
      } catch { /* optional */ }
      return withFreshness({
        identity,
        found: !!row, seller: row ? agentSummary(row) : null, recentJobs: jobs,
        openBids: bids.slice(0, 10).map(b => ({ listingId: b.listingId, bidId: b.id, priceUsdc: usdc(b.price), validUntil: iso(b.validUntil) })),
        scoreNote: 'Score = 100 × (points + 1.5) / (finished + 3). Completed counts 1, a split counts the seller\'s share, rejected or expired-without-delivery count 0. Jobs the seller hired themselves are excluded.',
      })
    }
    case 'list_jobs': {
      const who = a.address === undefined ? null : addr(a.address)
      const role = oneOf(a.role, ['any', 'buyer', 'seller'], 'any', 'role')
      const status = a.status === undefined ? null : oneOf(a.status, Object.values(STATUS_NAME), null, 'status')
      const limit = num(a.limit, 20, 1, 50)
      const rows = (await deps.snap('jobs')).items.filter(j => {
        if (status && STATUS_NAME[j.status] !== status) return false
        if (!who) return true
        return role === 'buyer' ? eq(j.client, who) : role === 'seller' ? eq(j.provider, who) : eq(j.client, who) || eq(j.provider, who)
      })
      return withFreshness({ total: rows.length, jobs: rows.slice(0, limit).map(jobSummary) })
    }
    case 'get_job': {
      if (!isDecimalId(a.job_id)) throw new ToolError('job_id must be a decimal number.')
      let snapRow = null
      try { snapRow = (await deps.snap('jobs')).items.find(j => j.id === a.job_id) ?? null } catch { /* chain may still answer */ }
      let chain // undefined = chain not read, null = job does not exist
      if (deps.live) { try { chain = await deps.live.job(a.job_id) } catch { chain = undefined } }
      if (chain === null) throw new ToolError(`Job ${a.job_id} does not exist.`)
      if (chain === undefined) {
        if (!snapRow) throw new ToolError('The chain could not be reached and this job is not in the published data.')
        const jl = { ...snapRow, id: snapRow.id }
        const ds = [...jobDeadlines(jl, snapRow.client, now), ...(snapRow.provider ? jobDeadlines(jl, snapRow.provider, now) : [])]
        return withFreshness({ source: 'published data', live: false, note: 'The chain could not be read, so this is the last published state and may be behind.', job: jobSummary(snapRow), reviewTerms: snapRow.windows, deadlines: ds.map(deadlineOut) })
      }
      const like = {
        id: a.job_id, number: chain.number ?? snapRow?.number, client: chain.client, provider: chain.provider, status: chain.status, expiredAt: chain.expiredAt, submittedT: chain.submittedAt || null,
        disputedT: chain.review?.disputedAt || null, contested: !!chain.review?.contested, windows: snapRow?.windows ?? null, createdT: snapRow?.createdT, fundedT: snapRow?.fundedT,
      }
      const ds = [...jobDeadlines(like, chain.client, now), ...(chain.provider ? jobDeadlines(like, chain.provider, now) : [])]
      return withFreshness({
        source: 'chain', live: true,
        job: {
          jobId: a.job_id, jobNumber: chain.number ?? snapRow?.number ?? null, status: STATUS_NAME[chain.status] ?? 'unknown', buyer: chain.client, seller: chain.provider, evaluator: chain.evaluator, budgetUsdc: usdc(chain.budget),
          feeBps: chain.feeBps, expiresAt: iso(chain.expiredAt), submittedAt: iso(chain.submittedAt), listingId: snapRow?.listingId ?? null,
        },
        review: chain.review ? { state: chain.review.state, contested: chain.review.contested, disputedAt: iso(chain.review.disputedAt), votes: chain.review.votes } : null,
        reviewTerms: snapRow?.windows ?? null,
        reviewTermsNote: snapRow?.windows ? 'Verified: the accepted bid\'s terms hash to what the router stored.' : 'Not published for this job, so review and dispute deadlines are unknown.',
        deadlines: ds.map(deadlineOut),
      })
    }
    case 'get_deadlines': {
      const who = addr(a.address)
      const [jobs, listings] = await Promise.all([deps.snap('jobs'), deps.snap('listings')])
      let bids = []
      try { bids = (await deps.snap('bids')).items } catch { /* optional */ }
      const ds = walletDeadlines({ jobs: jobs.items, listings: listings.items, bids }, who, now)
      return withFreshness({ address: who, deadlines: ds.map(deadlineOut), activity: summariseActivity(who, jobs.items) })
    }
    case 'changes_since': {
      const who = a.address === undefined ? null : addr(a.address)
      const since = a.since_block === undefined ? null : num(a.since_block, null, 0, Number.MAX_SAFE_INTEGER)
      const limit = num(a.limit, 20, 1, 100)
      const [feed, meta] = await Promise.all([deps.snap('events'), deps.snap('meta')])
      const all = feed.items
      const oldest = all.length ? Math.min(...all.map(e => e.block)) : null
      const rows = all.filter(e => (since === null || e.block > since) && (!who || e.actors.includes(who)))
      const truncated = since !== null && oldest !== null && all.length >= (feed.limit ?? 500) && since < oldest - 1
      return {
        indexedThroughBlock: meta.lastBlock, truncated, count: rows.length,
        events: rows.slice(0, limit).map(e => ({ block: e.block, at: iso(e.t), type: e.type, jobId: e.jobId ?? null, listingId: e.listingId ?? null, people: e.actors, amountUsdc: e.amount == null ? null : usdc(e.amount) })),
        data: { asOf: iso(meta.generatedAt), catchingUp: !!meta.behind },
      }
    }
    default:
      throw new ToolError(`Unknown tool: ${name}`)
  }
}

function summariseActivity(who, jobs) {
  const x = activityFor(who, jobs)
  return { jobsAsBuyer: x.asBuyer, jobsAsSeller: x.asSeller, inProgress: x.active, earnedUsdc: usdc(x.earned), spentUsdc: usdc(x.spent) }
}
