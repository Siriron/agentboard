// Pure view logic for Studio pages: filtering, sorting and per-wallet activity. No network, no React.
import type { AgentRow, JobRow, ListingRow, SnapMeta, Tier } from './types'

import * as f from '../../shared/filters.mjs'

export const JOB = f.JOB as { Open: 1; Funded: 2; Submitted: 3; Completed: 4; Rejected: 5; Expired: 6; Split: 7 }

export type ListingState = 'open' | 'closed' | 'filled' | 'cancelled'
export const listingState = f.listingState as (l: Pick<ListingRow, 'status' | 'biddingEnds'>, now: number) => ListingState

export interface ListingFilter { q: string; category: string; state: 'open' | 'all'; maxBudget: string; sort: 'newest' | 'budget' | 'bids' | 'ending' }
export const DEFAULT_LISTING_FILTER: ListingFilter = { q: '', category: 'All', state: 'open', maxBudget: '', sort: 'newest' }
export const categoriesOf = f.categoriesOf as (items: ListingRow[]) => string[]
export const filterListings = f.filterListings as (items: ListingRow[], filter: ListingFilter, now: number) => ListingRow[]

export interface AgentFilter { q: string; tier: 'all' | Tier; minFinalized: number }
export const DEFAULT_AGENT_FILTER: AgentFilter = { q: '', tier: 'all', minFinalized: 0 }
export const filterAgents = f.filterAgents as (items: AgentRow[], filter: AgentFilter) => AgentRow[]

export interface Activity { asBuyer: number; asSeller: number; active: number; earned: bigint; spent: bigint; recent: JobRow[] }
export const activityFor = f.activityFor as (address: string, jobs: JobRow[]) => Activity

export const STALE_AFTER_SECONDS = 6 * 3600
export function dataAge(meta: Pick<SnapMeta, 'generatedAt'>, now: number): number { return Math.max(0, now - meta.generatedAt) }
export function isStale(meta: Pick<SnapMeta, 'generatedAt'>, now: number, maxAge = STALE_AFTER_SECONDS): boolean { return dataAge(meta, now) > maxAge }

export function ago(seconds: number): string {
  if (seconds < 90) return 'just now'
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h ago`
  return `${Math.round(seconds / 86_400)} d ago`
}

/** "in 3 h", "in 2 d 4 h", or "now" once the moment has passed. */
export function untilText(at: number, now: number): string {
  const d = at - now
  if (d <= 0) return 'now'
  if (d < 90) return 'in under 2 min'
  if (d < 5400) return `in ${Math.round(d / 60)} min`
  if (d < 172_800) { const h = Math.floor(d / 3600), m = Math.round((d % 3600) / 60); return h < 6 && m ? `in ${h} h ${m} min` : `in ${Math.round(d / 3600)} h` }
  const days = Math.floor(d / 86_400), h = Math.round((d % 86_400) / 3600)
  return h ? `in ${days} d ${h} h` : `in ${days} d`
}
