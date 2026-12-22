// Loads the public snapshots published by the indexer. Everything fetched is validated before use.
import { SCHEMA, type AgentRow, type BidRow, type EventRow, type Items, type JobRow, type ListingRow, type Overview, type SnapMeta } from './types'

export const DATA_URL = ((import.meta.env?.VITE_STUDIO_DATA_URL as string | undefined) || 'https://raw.githubusercontent.com/Siriron/agentboard/data/snapshots').replace(/\/+$/, '')

export class NotPublishedError extends Error {
  constructor() { super('Studio data has not been published yet.'); this.name = 'NotPublishedError' }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown) => typeof v === 'string'
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const isAmount = (v: unknown) => typeof v === 'string' && /^\d{1,40}$/.test(v)

export const isMeta = (v: unknown): v is SnapMeta => isObj(v) && v.schema === SCHEMA && isNum(v.generatedAt) && isStr(v.lastBlock) && isObj(v.counts)
export const isOverview = (v: unknown): v is Overview =>
  isObj(v) && v.schema === SCHEMA && isNum(v.jobs) && isObj(v.counts) && isAmount(v.settled) && Array.isArray(v.series)
const items = (v: unknown, ok: (x: Record<string, unknown>) => boolean): boolean =>
  isObj(v) && v.schema === SCHEMA && Array.isArray(v.items) && v.items.every(x => isObj(x) && ok(x))
export const isJobs = (v: unknown): v is Items<JobRow> => items(v, x => isStr(x.id) && isStr(x.client) && isNum(x.status) && isAmount(x.budget))
export const isArchive = (v: unknown): v is { total: number; pageSize: number; pages: number } => {
  const o = v as { total?: unknown; pageSize?: unknown; pages?: unknown } | null
  return !!o && isNum(o.total) && isNum(o.pageSize) && isNum(o.pages)
}
export type Availability = { links: Record<string, { ok: boolean; status: number; at: number }> }
export const isAvailability = (v: unknown): v is Availability => {
  const links = (v as { links?: unknown } | null)?.links
  return !!links && typeof links === 'object' && Object.values(links).every(r => !!r && typeof (r as { ok?: unknown }).ok === 'boolean' && isNum((r as { at?: unknown }).at))
}
export const isListings = (v: unknown): v is Items<ListingRow> => items(v, x => isStr(x.id) && isStr(x.client) && isAmount(x.maxBudget) && isNum(x.biddingEnds) && isStr(x.title))
export const isBids = (v: unknown): v is Items<BidRow> => items(v, x => isStr(x.listingId) && isStr(x.provider) && isAmount(x.price) && isNum(x.validUntil) && isNum(x.status))
export const isEvents = (v: unknown): v is Items<EventRow> => items(v, x => isStr(x.key) && isStr(x.type) && isNum(x.t) && Array.isArray(x.actors))
export const isAgents = (v: unknown): v is Items<AgentRow> => items(v, x => isStr(x.address) && isNum(x.score) && isNum(x.finalized) && isAmount(x.paid))

export async function fetchSnapshot<T>(name: string, guard: (v: unknown) => v is T, fetchImpl: typeof fetch = fetch): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15_000)
  try {
    const res = await fetchImpl(`${DATA_URL}/${name}`, { signal: ctrl.signal, headers: { accept: 'application/json' } })
    if (res.status === 404) throw new NotPublishedError()
    if (!res.ok) throw new Error(`Could not load ${name} (HTTP ${res.status}).`)
    const body: unknown = await res.json()
    if (!guard(body)) throw new Error(`${name} has an unexpected format.`)
    return body
  } finally { clearTimeout(timer) }
}
