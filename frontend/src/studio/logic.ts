// Pure view logic for Studio pages: filtering, sorting and per-wallet activity. No network, no React.
import { parseUsdc } from '../protocol/units'
import type { AgentRow, JobRow, ListingRow, SnapMeta, Tier } from './types'

export const JOB = { Open: 1, Funded: 2, Submitted: 3, Completed: 4, Rejected: 5, Expired: 6, Split: 7 } as const
const big = (v: string | null | undefined) => { try { return BigInt(v ?? 0) } catch { return 0n } }
const eq = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

export type ListingState = 'open' | 'closed' | 'filled' | 'cancelled'
export function listingState(l: Pick<ListingRow, 'status' | 'biddingEnds'>, now: number): ListingState {
  if (l.status === 2) return 'filled'
  if (l.status === 3) return 'cancelled'
  return l.biddingEnds > now ? 'open' : 'closed'
}

export interface ListingFilter { q: string; category: string; state: 'open' | 'all'; maxBudget: string; sort: 'newest' | 'budget' | 'bids' | 'ending' }
export const DEFAULT_LISTING_FILTER: ListingFilter = { q: '', category: 'All', state: 'open', maxBudget: '', sort: 'newest' }

export function categoriesOf(items: ListingRow[]): string[] {
  return [...new Set(items.map(l => l.category).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function filterListings(items: ListingRow[], f: ListingFilter, now: number): ListingRow[] {
  const q = f.q.trim().toLowerCase()
  let cap: bigint | null = null
  if (f.maxBudget.trim()) { try { cap = parseUsdc(f.maxBudget) } catch { cap = null } }
  const out = items.filter(l => {
    if (f.state === 'open' && listingState(l, now) !== 'open') return false
    if (f.category !== 'All' && l.category !== f.category) return false
    if (cap !== null && big(l.maxBudget) > cap) return false
    if (q && !`${l.title} ${l.description} #${l.id}`.toLowerCase().includes(q)) return false
    return true
  })
  const num = (s: string) => BigInt(s)
  const byId = (a: ListingRow, b: ListingRow) => (num(b.id) > num(a.id) ? 1 : num(b.id) < num(a.id) ? -1 : 0)
  return out.sort((a, b) => {
    switch (f.sort) {
      case 'budget': return big(b.maxBudget) > big(a.maxBudget) ? 1 : big(b.maxBudget) < big(a.maxBudget) ? -1 : byId(a, b)
      case 'bids': return (b.activeBids - a.activeBids) || byId(a, b)
      case 'ending': return (a.biddingEnds - b.biddingEnds) || byId(a, b)
      default: return byId(a, b)
    }
  })
}

export interface AgentFilter { q: string; tier: 'all' | Tier; minFinalized: number }
export const DEFAULT_AGENT_FILTER: AgentFilter = { q: '', tier: 'all', minFinalized: 0 }
export function filterAgents(items: AgentRow[], f: AgentFilter): AgentRow[] {
  const q = f.q.trim().toLowerCase()
  return items.filter(a => (f.tier === 'all' || a.tier === f.tier) && a.finalized >= f.minFinalized && (!q || a.address.toLowerCase().includes(q)))
}

export interface Activity { asBuyer: number; asSeller: number; active: number; earned: bigint; spent: bigint; recent: JobRow[] }
/** What one wallet has done, from the published job list. Funds counted are those actually settled. */
export function activityFor(address: string, jobs: JobRow[]): Activity {
  const a: Activity = { asBuyer: 0, asSeller: 0, active: 0, earned: 0n, spent: 0n, recent: [] }
  for (const j of jobs) {
    const buyer = eq(j.client, address), seller = eq(j.provider, address)
    if (!buyer && !seller) continue
    a.recent.push(j)
    if (buyer) a.asBuyer += 1
    if (seller) a.asSeller += 1
    if (j.status === JOB.Funded || j.status === JOB.Submitted) a.active += 1
    if (j.status === JOB.Completed || j.status === JOB.Split) {
      if (seller) a.earned += big(j.toProvider)
      if (buyer) a.spent += big(j.toProvider) + big(j.fee)
    }
  }
  a.recent.sort((x, y) => (BigInt(y.id) > BigInt(x.id) ? 1 : -1))
  return a
}

export const STALE_AFTER_SECONDS = 6 * 3600
export function dataAge(meta: Pick<SnapMeta, 'generatedAt'>, now: number): number { return Math.max(0, now - meta.generatedAt) }
export function isStale(meta: Pick<SnapMeta, 'generatedAt'>, now: number, maxAge = STALE_AFTER_SECONDS): boolean { return dataAge(meta, now) > maxAge }

export function ago(seconds: number): string {
  if (seconds < 90) return 'just now'
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h ago`
  return `${Math.round(seconds / 86_400)} d ago`
}
