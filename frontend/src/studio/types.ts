// Shapes of the snapshot files written by scripts/indexer (see docs/STUDIO.md). Amounts are USDC base units (6 decimals) as strings.
export const SCHEMA = 1

export interface SnapMeta {
  schema: number; chainId: number; fromBlock: string; lastBlock: string; head?: string; behind?: boolean
  generatedAt: number; counts: { jobs: number; listings: number }; lastError?: string
}
export interface DayPoint { day: string; created: number; completed: number; volume: string }
export interface Overview {
  schema: number; jobs: number; counts: Record<string, number>; settled: string; fees: string
  clients: number; providers: number; listings: number; openListings: number; series: DayPoint[]
}
export interface JobRow {
  id: string; number?: string | null; client: string; provider: string | null; status: number; budget: string
  refunded?: string | null; toProvider: string | null; fee: string | null; providerBps: number | null
  createdT: number; fundedT: number | null; submittedT: number | null; finalT: number | null
  expiredAt: number; disputed: boolean; disputedT: number | null; contested: boolean; listingId: string | null
  windows: Windows | null
}
/** Review, response and decision windows in seconds. Present only when the accepted bid's terms hash to what the router stored. */
export interface Windows { mode: number; reviewWindow: number; responseWindow: number; decisionWindow: number; timeoutProviderBps: number }
export interface BidRow { listingId: string; id: string; provider: string; price: string; validUntil: number; status: number; placedT: number; hasTerms: boolean; config?: { mode: number; reviewWindow: number; responseWindow: number; decisionWindow: number; timeoutProviderBps: number; validators: string[] } | null }
export interface EventRow { key: string; block: number; t: number; type: string; jobId?: string; jobNumber?: string | null; listingId?: string; actors: string[]; amount?: string }
export interface ListingRow {
  id: string; client: string; invitee: string | null; maxBudget: string; biddingEnds: number; status: number
  jobId: string | null; createdT: number; title: string; category: string; description: string; link: string
  activeBids: number; lowestBid: string | null
}
export type Tier = 'new' | 'emerging' | 'established'
export interface AgentRow {
  address: string; score: number; tier: Tier; finalized: number
  hired: number; active: number; completed: number; split: number; rejected: number
  expiredNoDelivery: number; expiredAfterDelivery: number; disputed: number; selfHired: number
  paid: string; uniqueClients: number; topClientShare: number; avgDeliveryHours: number | null
  bidsPlaced: number; bidsWon: number; firstSeenT: number; lastActiveT: number
}
export interface Items<T> { schema: number; items: T[] }
