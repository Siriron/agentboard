import { describe, expect, it } from 'vitest'
import { applyEvents, buildAgents, buildArchive, buildBids, buildEvents, buildJobs, buildListings, buildOverview, buildSnapshots, capKeepingActive, MAX, decodeListingMeta, emptyState, evalConfigHash, normaliseConfig, score, tier, STATUS, FEED_LIMIT } from './lib.mjs'

const A = '0x00000000000000000000000000000000000000a1'
const B = '0x00000000000000000000000000000000000000b2'
const C = '0x00000000000000000000000000000000000000c3'
const Z = '0x0000000000000000000000000000000000000000'
const state = () => emptyState({ chainId: 5042, fromBlock: 100n, addresses: { kernel: '0xk', router: '0xr', board: '0xb' } })
const metaUri = (o: unknown) => 'data:application/json;base64,' + Buffer.from(JSON.stringify(o)).toString('base64')
let li = 0
const ev = (name: string, args: Record<string, unknown>, block = 100, t = 1_000_000) => ({ name, args, block, logIndex: li++, t })

const created = (id: number, client = A, provider = B, t = 1_000_000) => ev('JobCreated', { jobId: BigInt(id), number: BigInt(id), client, provider, evaluator: client, hook: Z, expiredAt: BigInt(t + 86400), description: '' }, 100 + id, t)
const funded = (id: number, amount: bigint, t: number) => ev('JobFunded', { jobId: BigInt(id), client: A, amount, feeBps: 100 }, 100 + id, t)
const submitted = (id: number, provider: string, t: number) => ev('JobSubmitted', { jobId: BigInt(id), provider, deliverable: '0x', optParams: '0x', newExpiredAt: BigInt(t + 1000) }, 100 + id, t)
const completed = (id: number, toProvider: bigint, fee: bigint, t: number) => ev('JobCompleted', { jobId: BigInt(id), reason: '0x', toProvider, fee }, 100 + id, t)

describe('event folding', () => {
  it('walks a job through its lifecycle', () => {
    const s = applyEvents(state(), [created(1), funded(1, 10_000_000n, 1_000_100), submitted(1, B, 1_003_700), completed(1, 9_900_000n, 100_000n, 1_004_000)])
    const j = s.jobs['1']
    expect(j.status).toBe(STATUS.Completed)
    expect(j.budget).toBe('10000000')
    expect(j.toProvider).toBe('9900000')
    expect(j.fundedT).toBe(1_000_100)
    expect(j.client).toBe(A)
  })

  it('is idempotent: applying the same events twice changes nothing', () => {
    const events = [created(1), funded(1, 5_000_000n, 1_000_100), ev('ListingCreated', { listingId: 1n, client: A, specHash: '0xab', maxBudget: 5_000_000n, biddingEnds: 9_999_999n, invitee: Z, uri: '' }), ev('BidPlaced', { listingId: 1n, bidId: 0n, provider: B, price: 4_000_000n, validUntil: 9_999_999n })]
    const once = applyEvents(state(), events)
    const twice = applyEvents(applyEvents(state(), events), events)
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once))
  })

  it('applies events in chain order even when delivered shuffled', () => {
    const evs = [created(1), funded(1, 1_000_000n, 1_000_100), submitted(1, B, 1_000_200), completed(1, 990_000n, 10_000n, 1_000_300)]
    const s = applyEvents(state(), [...evs].reverse())
    expect(s.jobs['1'].status).toBe(STATUS.Completed)
  })

  it('treats the zero address as no provider and ignores unknown events', () => {
    const s = applyEvents(state(), [created(2, A, Z), ev('Paused', { account: A })])
    expect(s.jobs['2'].provider).toBeNull()
    expect(Object.keys(s.jobs)).toEqual(['2'])
  })

  it('does not let a later budget update overwrite the funded amount', () => {
    const s = applyEvents(state(), [created(1), ev('BudgetSet', { jobId: 1n, by: B, amount: 7n }), funded(1, 5n, 1_000_100), ev('BudgetSet', { jobId: 1n, by: B, amount: 99n })])
    expect(s.jobs['1'].budget).toBe('5')
  })
})

describe('listing metadata', () => {
  it('decodes valid metadata and clips and sanitises it', () => {
    const m = decodeListingMeta(metaUri({ title: 'T'.repeat(500), category: 'research', description: 'a\u0000b', link: 'https://example.com/x' }))!
    expect(m.title.length).toBe(120)
    expect(m.description).toBe('a b')
    expect(m.link).toBe('https://example.com/x')
  })
  it('drops non-https links and rejects malformed or oversized input', () => {
    expect(decodeListingMeta(metaUri({ title: 'x', link: 'javascript:alert(1)' }))!.link).toBe('')
    expect(decodeListingMeta('data:application/json;base64,@@@')).toBeNull()
    expect(decodeListingMeta('https://example.com/meta.json')).toBeNull()
    expect(decodeListingMeta('data:application/json;base64,' + 'A'.repeat(20_000))).toBeNull()
    expect(decodeListingMeta(undefined)).toBeNull()
  })
})

describe('reputation', () => {
  it('new agents start at 50 and move with evidence', () => {
    expect(score(0, 0)).toBe(50)
    expect(score(1, 1)).toBe(63)
    expect(score(10, 10)).toBe(88)
    expect(score(0, 10)).toBe(12)
    expect(tier(0)).toBe('new'); expect(tier(3)).toBe('emerging'); expect(tier(10)).toBe('established')
  })

  function agentWith(outcomes: Array<'ok' | 'split' | 'reject' | 'expire' | 'expireAfter' | 'active'>, client = A) {
    const evs: ReturnType<typeof ev>[] = []
    outcomes.forEach((o, i) => {
      const id = i + 1
      evs.push(created(id, client, B), funded(id, 1_000_000n, 1_000_100))
      if (o === 'ok') evs.push(submitted(id, B, 1_000_200), completed(id, 990_000n, 10_000n, 1_000_300))
      if (o === 'split') evs.push(submitted(id, B, 1_000_200), ev('JobSplit', { jobId: BigInt(id), providerBps: 5000, reason: '0x', toProvider: 495_000n, fee: 5_000n, refunded: 500_000n }, 100 + id, 1_000_300))
      if (o === 'reject') evs.push(ev('JobRejected', { jobId: BigInt(id), by: client, reason: '0x', refunded: 1_000_000n }, 100 + id, 1_000_300))
      if (o === 'expire') evs.push(ev('JobExpired', { jobId: BigInt(id), refunded: 1_000_000n }, 100 + id, 1_000_300))
      if (o === 'expireAfter') evs.push(submitted(id, B, 1_000_200), ev('JobExpired', { jobId: BigInt(id), refunded: 1_000_000n }, 100 + id, 1_000_300))
      if (o === 'active') evs.push(submitted(id, B, 1_000_200))
    })
    return buildAgents(applyEvents(state(), evs)).find((x: { address: string }) => x.address === B)!
  }

  it('scores completed, split and failed jobs differently', () => {
    const r = agentWith(['ok', 'ok', 'split', 'reject', 'expire'])
    expect(r.completed).toBe(2); expect(r.split).toBe(1); expect(r.rejected).toBe(1); expect(r.expiredNoDelivery).toBe(1)
    expect(r.finalized).toBe(5)
    expect(r.score).toBe(Math.round(100 * (2.5 + 1.5) / 8)) // 50
    expect(r.paid).toBe(String(990_000 * 2 + 495_000))
  })

  it('treats active jobs and expiry after delivery as neutral', () => {
    const r = agentWith(['active', 'expireAfter'])
    expect(r.finalized).toBe(0)
    expect(r.active).toBe(1)
    expect(r.expiredAfterDelivery).toBe(1)
    expect(r.score).toBe(50)
  })

  it('excludes self-hired jobs and counts them separately', () => {
    const r = agentWith(['ok', 'ok', 'ok'], B)
    expect(r.completed).toBe(0)
    expect(r.selfHired).toBe(3)
    expect(r.score).toBe(50)
  })

  it('does not count a rejection of an unfunded job against the provider', () => {
    const s = applyEvents(state(), [created(1), ev('JobRejected', { jobId: 1n, by: A, reason: '0x', refunded: 0n }, 101, 1_000_100)])
    expect(buildAgents(s)).toEqual([])
  })

  it('reports client concentration, delivery time and disputes', () => {
    const s = applyEvents(state(), [
      created(1, A, B), funded(1, 1_000_000n, 1_000_000), submitted(1, B, 1_007_200), completed(1, 990_000n, 10_000n, 1_007_300),
      created(2, C, B), funded(2, 1_000_000n, 1_000_000), submitted(2, B, 1_003_600), ev('DisputeOpened', { jobId: 2n, reasonHash: '0x', evidenceHash: '0x' }), completed(2, 990_000n, 10_000n, 1_003_700),
      created(3, A, B), funded(3, 1_000_000n, 1_000_000),
    ])
    const r = buildAgents(s)[0]
    expect(r.uniqueClients).toBe(2)
    expect(r.topClientShare).toBe(67)
    expect(r.avgDeliveryHours).toBe(1.5)
    expect(r.disputed).toBe(1)
  })

  it('lists bid-only providers and counts wins', () => {
    const s = applyEvents(state(), [
      ev('ListingCreated', { listingId: 1n, client: A, specHash: '0xab', maxBudget: 5n, biddingEnds: 9_999_999_999n, invitee: Z, uri: '' }),
      ev('BidPlaced', { listingId: 1n, bidId: 0n, provider: B, price: 4n, validUntil: 9n }),
      ev('BidPlaced', { listingId: 1n, bidId: 1n, provider: C, price: 3n, validUntil: 9n }),
      ev('ListingFilled', { listingId: 1n, bidId: 1n, jobId: 7n }),
    ])
    const agents = buildAgents(s)
    expect(agents.find((a: { address: string }) => a.address === C)!.bidsWon).toBe(1)
    expect(agents.find((a: { address: string }) => a.address === B)!.bidsWon).toBe(0)
  })
})

describe('snapshots', () => {
  const NOW = 1_700_000_000
  const s = applyEvents(state(), [
    created(1, A, B, NOW - 3600), funded(1, 10_000_000n, NOW - 3500), submitted(1, B, NOW - 3000), completed(1, 9_900_000n, 100_000n, NOW - 2000),
    created(2, A, C, NOW - 100),
    ev('ListingCreated', { listingId: 1n, client: A, specHash: '0xab', maxBudget: 5_000_000n, biddingEnds: BigInt(NOW + 1000), invitee: Z, uri: metaUri({ title: 'Summarise a report', category: 'research' }) }, 120, NOW - 50),
    ev('BidPlaced', { listingId: 1n, bidId: 0n, provider: B, price: 4_000_000n, validUntil: BigInt(NOW + 500) }, 121, NOW - 40),
    ev('BidPlaced', { listingId: 1n, bidId: 1n, provider: C, price: 3_000_000n, validUntil: BigInt(NOW + 500) }, 122, NOW - 30),
    ev('BidWithdrawn', { listingId: 1n, bidId: 1n }, 123, NOW - 20),
  ])

  it('builds an overview with totals and a 30-day series', () => {
    const o = buildOverview(s, NOW)
    expect(o.jobs).toBe(2)
    expect(o.counts.completed).toBe(1)
    expect(o.counts.open).toBe(1)
    expect(o.settled).toBe('9900000')
    expect(o.fees).toBe('100000')
    expect(o.openListings).toBe(1)
    expect(o.series).toHaveLength(30)
    expect(o.series[29].completed).toBe(1)
    expect(o.series[29].volume).toBe('9900000')
  })

  it('lists newest jobs first and links listings', () => {
    const jobs = buildJobs(s)
    expect(jobs[0].number).toBe('2')
    expect(buildEvents(s).find((e: { type: string }) => e.type === 'job_created').jobNumber).toBeDefined()
    expect(jobs.map((j: { id: string }) => j.id)).toEqual(['2', '1'])
  })

  it('counts only active bids and reports the lowest', () => {
    const l = buildListings(s)[0]
    expect(l.title).toBe('Summarise a report')
    expect(l.activeBids).toBe(1)
    expect(l.lowestBid).toBe('4000000')
  })

  it('produces every snapshot file with the schema version and is JSON-safe', () => {
    const snaps = buildSnapshots(s, NOW, { behind: false })
    expect(Object.keys(snaps).sort()).toEqual(['agents.json', 'archive.json', 'bids.json', 'events.json', 'jobs.json', 'listings.json', 'meta.json', 'overview.json'])
    expect(() => JSON.stringify(snaps)).not.toThrow()
    expect((snaps['meta.json'] as Record<string, unknown>).behind).toBe(false)
    expect(snaps['agents.json'].schema).toBe(1)
  })
})

const jobOf = (s: unknown) => (buildJobs(s) as Array<Record<string, any>>).find(x => x.id === '5')!

describe('verified terms, disputes, bids and the events feed', () => {
  const ARB = '0x00000000000000000000000000000000000000d4'
  const cfg = { mode: 0, reviewWindow: 3 * 86400, responseWindow: 2 * 86400, decisionWindow: 5 * 86400, timeoutProviderBps: 5000, validators: [] as string[] }
  const bidUri = (c: unknown) => metaUri({ proposal: 'I will do it', config: c })
  const hired = (opts: { configHash?: string; bidHash?: string; bidCfg?: unknown; arbitrator?: string } = {}) => {
    const hash = evalConfigHash(normaliseConfig(cfg), ARB)
    return applyEvents(state(), [
      ev('ListingCreated', { listingId: 1n, client: A, specHash: '0xab', maxBudget: 5_000_000n, biddingEnds: 9_999_999_999n, invitee: Z, uri: '' }, 100, 1_000_000),
      ev('BidPlaced', { listingId: 1n, bidId: 0n, provider: B, price: 4_000_000n, evalConfigHash: opts.bidHash ?? hash, validUntil: 9_999_999_999n, uri: bidUri(opts.bidCfg ?? cfg) }, 101, 1_000_010),
      created(5, A, B),
      ev('Configured', { jobId: 5n, configHash: opts.configHash ?? hash, mode: 0, arbitrator: opts.arbitrator ?? ARB, validators: [] }, 105, 1_000_050),
      funded(5, 4_000_000n, 1_000_100),
      ev('ListingFilled', { listingId: 1n, bidId: 0n, jobId: 5n }, 106, 1_000_100),
    ])
  }

  it('hashes terms the way the router does, so verified windows are published', () => {
    const j = jobOf(hired())
    expect(j.windows).toEqual({ mode: 0, reviewWindow: 259200, responseWindow: 172800, decisionWindow: 432000, timeoutProviderBps: 5000 })
    expect(j.listingId).toBe('1')
  })
  it('publishes no windows when anything fails to match', () => {
    const wrong = '0x' + '11'.repeat(32)
    expect(jobOf(hired({ configHash: wrong })).windows).toBeNull()
    expect(jobOf(hired({ bidHash: wrong })).windows).toBeNull()
    expect(jobOf(hired({ arbitrator: '0x00000000000000000000000000000000000000e5' })).windows).toBeNull()
    expect(jobOf(hired({ bidCfg: { ...cfg, reviewWindow: 86400 } })).windows).toBeNull()
  })
  it('rejects malformed terms', () => {
    expect(normaliseConfig({ ...cfg, mode: 7 })).toBeNull()
    expect(normaliseConfig({ ...cfg, timeoutProviderBps: 10_001 })).toBeNull()
    expect(normaliseConfig({ ...cfg, validators: ['nope'] })).toBeNull()
    expect(normaliseConfig({ ...cfg, validators: new Array(6).fill(ARB) })).toBeNull()
    expect(normaliseConfig(null)).toBeNull()
    expect(normaliseConfig(cfg)).not.toBeNull()
  })

  it('records when a dispute opened and whether it was contested', () => {
    const s = hired()
    applyEvents(s, [submitted(5, B, 1_200_000), ev('DisputeOpened', { jobId: 5n, reasonHash: '0x', evidenceHash: '0x' }, 120, 1_300_000), ev('Contested', { jobId: 5n, evidenceHash: '0x' }, 121, 1_350_000)])
    const j = jobOf(s)
    expect(j.disputedT).toBe(1_300_000)
    expect(j.contested).toBe(true)
    expect(j.disputed).toBe(true)
  })

  it('lists open and accepted bids but not withdrawn ones', () => {
    const s = hired()
    applyEvents(s, [ev('BidPlaced', { listingId: 1n, bidId: 1n, provider: C, price: 3n, evalConfigHash: '0x' + '00'.repeat(32), validUntil: 9n, uri: '' }, 130, 1_400_000), ev('BidWithdrawn', { listingId: 1n, bidId: 1n }, 131, 1_400_010)])
    const bids = buildBids(s)
    expect(bids).toHaveLength(1)
    expect(bids[0]).toMatchObject({ listingId: '1', id: '0', status: 3, hasTerms: true })
  })

  it('publishes the declared terms for active bids only, never for accepted ones', () => {
    const s: any = hired()
    expect(buildBids(s)[0].config).toBeNull() // accepted: the job windows already summarise it
    s.bids['1']['0'].status = 1
    const active = buildBids(s)[0] as { config: { mode: number; validators: string[] } | null }
    expect(active.config).toEqual(s.bids['1']['0'].cfg)
    expect(active.config?.validators).toBeDefined()
    s.bids['1']['0'].cfg = null
    expect(buildBids(s)[0]).toMatchObject({ hasTerms: false, config: null })
  })

  it('keeps a newest-first feed with the people involved, without duplicates', () => {
    const s = hired()
    const evs = [
      ev('JobSubmitted', { jobId: 5n, provider: B, deliverable: '0x', optParams: '0x', newExpiredAt: 9n }, 200, 1_200_000),
      ev('JobCompleted', { jobId: 5n, reason: '0x', toProvider: 3_960_000n, fee: 40_000n }, 201, 1_300_000),
    ]
    applyEvents(s, evs); applyEvents(s, evs)
    const feed = buildEvents(s)
    expect(feed[0].type).toBe('job_completed')
    expect(feed[0].actors.sort()).toEqual([A, B])
    expect(feed.filter((x: { type: string }) => x.type === 'job_completed')).toHaveLength(1)
    expect(feed.map((x: { type: string }) => x.type)).toContain('listing_filled')
  })

  it('caps the feed length', () => {
    const s = state()
    const many = Array.from({ length: FEED_LIMIT + 20 }, (_, i) => ev('ListingCancelled', { listingId: BigInt(i) }, 1000 + i, 1_000_000 + i))
    applyEvents(s, many)
    expect(s.feed).toHaveLength(FEED_LIMIT)
    expect((s.feed as Array<{ block: number }>).at(-1)!.block).toBe(1000 + FEED_LIMIT + 19)
  })
})

describe('retention caps never drop unfinished items', () => {
  it('capKeepingActive keeps every active item and fills the rest newest first', () => {
    const items = [5, 4, 3, 2, 1].map(id => ({ id, active: id === 1 || id === 2 }))
    expect(capKeepingActive(items, (x: { active: boolean }) => x.active, 3).map((x: { id: number }) => x.id)).toEqual([5, 2, 1])
    expect(capKeepingActive(items, (x: { active: boolean }) => x.active, 1).map((x: { id: number }) => x.id)).toEqual([2, 1])
    expect(capKeepingActive(items, (x: { active: boolean }) => x.active, 99).map((x: { id: number }) => x.id)).toEqual([5, 4, 3, 2, 1])
  })

  it('keeps an old funded job and an old open listing with its bid past the caps', () => {
    const s: any = state()
    const total = MAX.jobs + 5
    for (let i = 1; i <= total; i++) s.jobs[String(i)] = { id: String(i), client: '0xa', provider: '0xb', status: i === 1 ? STATUS.Funded : STATUS.Completed, budget: '1', createdT: i }
    for (let i = 1; i <= MAX.listings + 5; i++) s.listings[String(i)] = { id: String(i), client: '0xa', status: i === 1 ? 1 : 3, createdT: i, meta: {} }
    s.bids['1'] = { 0: { id: '0', provider: '0xb', price: '1', validUntil: 9, status: 1, placedT: 1 } }
    const jobs = buildJobs(s) as Array<{ id: string }>
    expect(jobs).toHaveLength(MAX.jobs)
    expect(jobs.some(j => j.id === '1')).toBe(true)
    expect(jobs[0].id).toBe(String(total))
    const listings = buildListings(s) as Array<{ id: string }>
    expect(listings).toHaveLength(MAX.listings)
    expect(listings.some(l => l.id === '1')).toBe(true)
    expect((buildBids(s) as Array<{ listingId: string }>).map(b => b.listingId)).toEqual(['1'])
  })
})

describe('newest-first order uses creation time, not the hash id', () => {
  it('cuts the oldest settled jobs, not arbitrary ones', () => {
    const s: any = state()
    const total = MAX.jobs + 3
    for (let i = 1; i <= total; i++) {
      // ids run opposite to creation order, as hashes do
      const id = String(10n ** 70n * BigInt(total - i + 1))
      s.jobs[id] = { id, number: String(i), client: '0xa', provider: '0xb', status: STATUS.Completed, budget: '1', createdT: i }
    }
    const jobs = buildJobs(s) as Array<{ number: string }>
    expect(jobs).toHaveLength(MAX.jobs)
    expect(jobs[0].number).toBe(String(total))
    expect(jobs.at(-1)!.number).toBe('4')
  })
})

describe('buildArchive', () => {
  const state = (n: number) => {
    const s = emptyState({ chainId: 5042, fromBlock: 1n, addresses: {} }) as any
    for (let i = 1; i <= n; i++) s.jobs[String(i)] = { id: String(i), client: '0xa', status: STATUS.Completed, budget: '1', finalT: 1000 + i }
    return s
  }
  it('stays empty while jobs.json can hold every settled job', () => {
    expect(buildArchive(state(3), { after: 3 })).toMatchObject({ total: 0, pages: [] })
    expect(buildSnapshots(state(3), 0)['archive.json']).toMatchObject({ total: 0, pages: 0 })
  })
  it('pages settled jobs oldest first, leaving earlier pages unchanged when more finish', () => {
    const before = buildArchive(state(5), { after: 2, pageSize: 2 })
    expect(before.pages.map(p => p.map(j => j.id))).toEqual([['1', '2'], ['3', '4'], ['5']])
    const later = buildArchive(state(7), { after: 2, pageSize: 2 })
    expect(later.pages.slice(0, 2)).toEqual(before.pages.slice(0, 2))
  })
  it('leaves active jobs out', () => {
    const s = state(3); s.jobs['2'].status = STATUS.Funded
    expect(buildArchive(s, { after: 0 }).pages[0].map(j => j.id)).toEqual(['1', '3'])
  })
})
