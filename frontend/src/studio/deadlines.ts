// Typed entry to the shared deadline logic (shared/deadlines.mjs), which the MCP server and the feed also use.
import { jobLabel as jl, jobDeadlines as jd, listingDeadlines as ld, walletDeadlines as wd, JOB_STATUS } from '../../shared/deadlines.mjs'
import type { BidRow, JobRow, ListingRow } from './types'

export interface Deadline {
  id: string; kind: string; role: 'buyer' | 'seller'; at: number; since: number; jobId?: string; listingId?: string
  title: string; detail: string; urgent: boolean; due: boolean
}
export const JOB = JOB_STATUS as Record<string, number>
export const jobDeadlines = (job: JobRow, address: string, now: number): Deadline[] => jd(job, address, now)
export const listingDeadlines = (listings: ListingRow[], bids: BidRow[], address: string, now: number): Deadline[] => ld(listings, bids, address, now)
export const walletDeadlines = (data: { jobs: JobRow[]; listings: ListingRow[]; bids: BidRow[] }, address: string, now: number): Deadline[] => wd(data, address, now)
export const jobLabel = (job: Pick<JobRow, 'id'> & { number?: string | null }): string => jl(job)
