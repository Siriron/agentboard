import { describe, expect, it } from 'vitest'
import { activityFor, ago, untilText, DEFAULT_LISTING_FILTER, filterAgents, filterListings, isStale, listingState, categoriesOf } from './logic'
import { fetchSnapshot, isAgents, isJobs, isListings, isMeta, isOverview, NotPublishedError } from './data'
import type { AgentRow, JobRow, ListingRow } from './types'

const NOW = 1_700_000_000
const L = (o: Partial<ListingRow>): ListingRow => ({ id: '1', client: '0xa', invitee: null, maxBudget: '5000000', biddingEnds: NOW + 100, status: 1, jobId: null, createdT: NOW - 10, title: 'Task', category: 'research', description: '', link: '', activeBids: 0, lowestBid: null, ...o })
const J = (o: Partial<JobRow>): JobRow => ({ id: '1', client: '0xa', provider: '0xb', status: 4, budget: '1000000', toProvider: '990000', fee: '10000', providerBps: null, createdT: 1, fundedT: 2, submittedT: 3, finalT: 4, expiredAt: 5, disputed: false, disputedT: null, contested: false, listingId: null, windows: null, ...o })

describe('listings', () => {
  it('derives state from status and time', () => {
    expect(listingState(L({}), NOW)).toBe('open')
    expect(listingState(L({ biddingEnds: NOW - 1 }), NOW)).toBe('closed')
    expect(listingState(L({ status: 2 }), NOW)).toBe('filled')
    expect(listingState(L({ status: 3 }), NOW)).toBe('cancelled')
  })
  it('filters by state, category, budget cap and text', () => {
    const all = [L({ id: '1', title: 'Summarise report' }), L({ id: '2', category: 'code', maxBudget: '9000000' }), L({ id: '3', status: 3 }), L({ id: '4', biddingEnds: NOW - 5 })]
    expect(filterListings(all, DEFAULT_LISTING_FILTER, NOW).map(l => l.id)).toEqual(['2', '1'])
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, state: 'all' }, NOW)).toHaveLength(4)
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, category: 'code' }, NOW).map(l => l.id)).toEqual(['2'])
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, maxBudget: '6' }, NOW).map(l => l.id)).toEqual(['1'])
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, q: 'summar' }, NOW).map(l => l.id)).toEqual(['1'])
  })
  it('ignores an unparseable budget cap instead of throwing', () => {
    expect(filterListings([L({})], { ...DEFAULT_LISTING_FILTER, maxBudget: 'abc' }, NOW)).toHaveLength(1)
  })
  it('sorts by budget, bids and deadline', () => {
    const all = [L({ id: '1', maxBudget: '1', activeBids: 3, biddingEnds: NOW + 300 }), L({ id: '2', maxBudget: '9', activeBids: 1, biddingEnds: NOW + 100 })]
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, sort: 'budget' }, NOW)[0].id).toBe('2')
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, sort: 'bids' }, NOW)[0].id).toBe('1')
    expect(filterListings(all, { ...DEFAULT_LISTING_FILTER, sort: 'ending' }, NOW)[0].id).toBe('2')
  })
  it('lists distinct categories', () => { expect(categoriesOf([L({ category: 'b' }), L({ category: 'a' }), L({ category: 'a' }), L({ category: '' })])).toEqual(['a', 'b']) })
})

describe('agents', () => {
  const A = (o: Partial<AgentRow>): AgentRow => ({ address: '0xabc', score: 50, tier: 'new', finalized: 0, hired: 0, active: 0, completed: 0, split: 0, rejected: 0, expiredNoDelivery: 0, expiredAfterDelivery: 0, disputed: 0, selfHired: 0, paid: '0', uniqueClients: 0, topClientShare: 0, avgDeliveryHours: null, bidsPlaced: 0, bidsWon: 0, firstSeenT: 0, lastActiveT: 0, ...o })
  it('filters by tier, evidence and address text', () => {
    const all = [A({ address: '0xAAA', tier: 'established', finalized: 12 }), A({ address: '0xBBB', tier: 'new', finalized: 1 })]
    expect(filterAgents(all, { q: '', tier: 'established', minFinalized: 0 })).toHaveLength(1)
    expect(filterAgents(all, { q: '', tier: 'all', minFinalized: 5 })).toHaveLength(1)
    expect(filterAgents(all, { q: 'bbb', tier: 'all', minFinalized: 0 })[0].address).toBe('0xBBB')
  })
})

describe('wallet activity', () => {
  it('counts roles, active jobs, earned and spent from settled jobs only', () => {
    const jobs = [
      J({ id: '1' }), J({ id: '2', client: '0xb', provider: '0xa' }), J({ id: '3', status: 2 }), J({ id: '4', status: 5, toProvider: null, fee: null }), J({ id: '5', client: '0xz', provider: '0xy' }),
    ]
    const a = activityFor('0xA', jobs)
    expect(a.asBuyer).toBe(3); expect(a.asSeller).toBe(1); expect(a.active).toBe(1)
    expect(a.earned).toBe(990000n)
    expect(a.spent).toBe(1_000_000n)
    expect(a.recent.map(j => j.id)).toEqual(['4', '3', '2', '1'])
  })
  it('is empty for an unknown wallet', () => { expect(activityFor('0xnone', [J({})]).recent).toEqual([]) })
})

describe('freshness', () => {
  it('flags old data and formats ages', () => {
    expect(isStale({ generatedAt: NOW - 7 * 3600 }, NOW)).toBe(true)
    expect(isStale({ generatedAt: NOW - 3600 }, NOW)).toBe(false)
    expect(ago(30)).toBe('just now'); expect(ago(600)).toBe('10 min ago'); expect(ago(7200)).toBe('2 h ago'); expect(ago(259_200)).toBe('3 d ago')
  })
})

describe('countdown text', () => {
  it('reads naturally across ranges', () => {
    expect(untilText(NOW - 1, NOW)).toBe('now')
    expect(untilText(NOW + 60, NOW)).toBe('in under 2 min')
    expect(untilText(NOW + 1800, NOW)).toBe('in 30 min')
    expect(untilText(NOW + 3 * 3600 + 20 * 60, NOW)).toBe('in 3 h 20 min')
    expect(untilText(NOW + 10 * 3600, NOW)).toBe('in 10 h')
    expect(untilText(NOW + 3 * 86400 + 4 * 3600, NOW)).toBe('in 3 d 4 h')
    expect(untilText(NOW + 5 * 86400, NOW)).toBe('in 5 d')
  })
})

describe('snapshot validation', () => {
  const meta = { schema: 1, chainId: 5042, fromBlock: '1', lastBlock: '2', generatedAt: 1, counts: { jobs: 0, listings: 0 } }
  it('accepts well-formed files and rejects the wrong schema or malformed items', () => {
    expect(isMeta(meta)).toBe(true)
    expect(isMeta({ ...meta, schema: 2 })).toBe(false)
    expect(isOverview({ schema: 1, jobs: 0, counts: {}, settled: '0', series: [] })).toBe(true)
    expect(isOverview({ schema: 1, jobs: 0, counts: {}, settled: '-5', series: [] })).toBe(false)
    expect(isJobs({ schema: 1, items: [J({})] })).toBe(true)
    expect(isJobs({ schema: 1, items: [{ id: 1 }] })).toBe(false)
    expect(isListings({ schema: 1, items: [L({})] })).toBe(true)
    expect(isListings({ schema: 1, items: 'x' })).toBe(false)
    expect(isAgents({ schema: 1, items: [{ address: '0x1', score: 50, finalized: 0, paid: '0' }] })).toBe(true)
  })
  const reply = (status: number, body?: unknown) => (async () => ({ status, ok: status >= 200 && status < 300, json: async () => body })) as unknown as typeof fetch
  it('reports unpublished data distinctly, and rejects bad bodies', async () => {
    await expect(fetchSnapshot('meta.json', isMeta, reply(404))).rejects.toBeInstanceOf(NotPublishedError)
    await expect(fetchSnapshot('meta.json', isMeta, reply(500))).rejects.toThrow(/HTTP 500/)
    await expect(fetchSnapshot('meta.json', isMeta, reply(200, { nope: true }))).rejects.toThrow(/unexpected format/)
    await expect(fetchSnapshot('meta.json', isMeta, reply(200, meta))).resolves.toEqual(meta)
  })
})
