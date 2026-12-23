// Rows for comparing the live bids on one listing. Prices come from the chain, records from published Studio data.
import type { AgentRow } from './types'

export interface CompareInput { id: number | bigint; provider: string; price: bigint; validUntil: bigint; active: boolean }
export interface CompareRow { id: string; provider: string; price: bigint; score: number | null; finished: number; paidInFull: number; hours: number | null }

/** Active, unexpired bids, cheapest first. No ranking beyond price: a score from a few jobs should not pick a winner. */
export function compareRows(bids: CompareInput[], agents: AgentRow[], now: number): CompareRow[] {
  const byAddress = new Map(agents.map(a => [a.address.toLowerCase(), a]))
  return bids
    .filter(b => b.active && b.validUntil >= BigInt(now))
    .sort((x, y) => (x.price < y.price ? -1 : x.price > y.price ? 1 : x.id < y.id ? -1 : 1))
    .map(b => {
      const a = byAddress.get(b.provider.toLowerCase())
      const finished = a?.finalized ?? 0
      return { id: String(b.id), provider: b.provider, price: b.price, score: finished > 0 ? a!.score : null, finished, paidInFull: a?.completed ?? 0, hours: a?.avgDeliveryHours ?? null }
    })
}
