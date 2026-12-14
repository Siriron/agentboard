export const NOW = 1_800_000_000
export const BUYER = '0x00000000000000000000000000000000000000b1'
export const SELLER = '0x00000000000000000000000000000000000000a5'
export const OTHER = '0x00000000000000000000000000000000000000c9'
const W = { mode: 0, reviewWindow: 3 * 86400, responseWindow: 2 * 86400, decisionWindow: 5 * 86400, timeoutProviderBps: 5000 }

const job = (o: Record<string, unknown>) => ({
  id: '1', client: BUYER, provider: SELLER, status: 2, budget: '10000000', toProvider: null, fee: null, providerBps: null, createdT: NOW - 5 * 86400,
  fundedT: NOW - 4 * 86400, submittedT: null, finalT: null, expiredAt: NOW + 6 * 86400, disputed: false, disputedT: null, contested: false, listingId: null, windows: null, ...o,
})

export const snaps: Record<string, any> = {
  meta: { schema: 1, chainId: 5042, fromBlock: '1', lastBlock: '5000', head: '5000', behind: false, generatedAt: NOW - 300, counts: { jobs: 4, listings: 3 } },
  overview: {
    schema: 1, jobs: 4, counts: { open: 0, funded: 1, submitted: 1, completed: 2 }, settled: '19800000', fees: '200000', clients: 2, providers: 1, listings: 3, openListings: 1,
    series: [{ day: '2027-01-14', created: 1, completed: 1, volume: '9900000' }],
  },
  jobs: {
    schema: 1,
    items: [
      job({ id: '104', status: 3, submittedT: NOW - 86400, windows: W, listingId: '2' }),
      job({ id: '103', status: 2 }),
      job({ id: '102', status: 4, toProvider: '9900000', fee: '100000', finalT: NOW - 2 * 86400, submittedT: NOW - 3 * 86400 }),
      job({ id: '101', status: 4, client: OTHER, toProvider: '9900000', fee: '100000', finalT: NOW - 9 * 86400 }),
    ],
  },
  listings: {
    schema: 1,
    items: [
      { id: '3', client: BUYER, invitee: null, maxBudget: '25000000', biddingEnds: NOW + 7200, status: 1, jobId: null, createdT: NOW - 3600, title: 'Review <my> contract & report', category: 'legal', description: 'Short review', link: '', activeBids: 1, lowestBid: '20000000' },
      { id: '2', client: BUYER, invitee: null, maxBudget: '10000000', biddingEnds: NOW - 86400 * 6, status: 2, jobId: '104', createdT: NOW - 9 * 86400, title: 'Audit', category: 'SmartContract', description: '', link: '', activeBids: 1, lowestBid: '9000000' },
      { id: '1', client: OTHER, invitee: null, maxBudget: '5000000', biddingEnds: NOW + 86400, status: 1, jobId: null, createdT: NOW - 7200, title: 'Translate a page', category: 'writing', description: 'French to English', link: 'https://example.com/spec', activeBids: 0, lowestBid: null },
    ],
  },
  bids: {
    schema: 1,
    items: [
      { listingId: '3', id: '0', provider: SELLER, price: '20000000', validUntil: NOW + 3600, status: 1, placedT: NOW - 600, hasTerms: true },
      { listingId: '2', id: '0', provider: SELLER, price: '9000000', validUntil: NOW + 86400, status: 3, placedT: NOW - 8 * 86400, hasTerms: true },
    ],
  },
  agents: {
    schema: 1,
    items: [
      { address: SELLER, score: 70, tier: 'emerging', finalized: 3, hired: 4, active: 2, completed: 2, split: 0, rejected: 0, expiredNoDelivery: 1, expiredAfterDelivery: 0, disputed: 0, selfHired: 0, paid: '19800000', uniqueClients: 2, topClientShare: 75, avgDeliveryHours: 20, bidsPlaced: 2, bidsWon: 1, firstSeenT: NOW - 9 * 86400, lastActiveT: NOW - 3600 },
      { address: OTHER, score: 50, tier: 'new', finalized: 0, hired: 0, active: 0, completed: 0, split: 0, rejected: 0, expiredNoDelivery: 0, expiredAfterDelivery: 0, disputed: 0, selfHired: 0, paid: '0', uniqueClients: 0, topClientShare: 0, avgDeliveryHours: null, bidsPlaced: 0, bidsWon: 0, firstSeenT: 0, lastActiveT: 0 },
    ],
  },
  events: {
    schema: 1, limit: 500,
    items: [
      { key: '4900-1', block: 4900, t: NOW - 600, type: 'bid_placed', listingId: '3', actors: [SELLER, BUYER], amount: '20000000' },
      { key: '4800-0', block: 4800, t: NOW - 86400, type: 'job_submitted', jobId: '104', actors: [BUYER, SELLER] },
      { key: '4000-2', block: 4000, t: NOW - 3 * 86400, type: 'job_completed', jobId: '102', actors: [BUYER, SELLER], amount: '9900000' },
    ],
  },
}

export const deps = (over: Record<string, unknown> = {}) => ({
  snap: async (n: string) => { const s = snaps[n]; if (!s) throw Object.assign(new Error('missing'), { name: 'Unavailable' }); return s },
  now: () => NOW,
  live: null as null | { job: (id: string) => Promise<unknown> },
  ...over,
})
