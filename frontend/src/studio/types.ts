// Shapes of the snapshot files written by scripts/indexer (see docs/STUDIO.md). Amounts are USDC base units (6 decimals) as strings.
export const SCHEMA = 1

export interface SnapMeta {
  schema: number; chainId: number; fromBlock: string; lastBlock: string; head?: string; behind?: boolean
  generatedAt: number; counts: { jobs: number; listings: number }
}
export interface DayPoint { day: string; created: number; completed: number; volume: string }
export interface Overview {
  schema: number; jobs: number; counts: Record<string, number>; settled: string; fees: string
  clients: number; providers: number; listings: number; openListings: number; series: DayPoint[]
}
export interface JobRow {
  id: string; client: string; provider: string | null; status: number; budget: string
  toProvider: string | null; fee: string | null; providerBps: number | null
  createdT: number; fundedT: number | null; submittedT: number | null; finalT: number | null
  expiredAt: number; disputed: boolean; listingId: string | null
}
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
