// One-line track record for a bidder, from the published Studio data.
import type { AgentRow } from './types'

/** Never says "new" or "no identity": absence only means the published data has nothing yet. */
export function bidderSummary(rows: AgentRow[], address: string): string {
  const a = rows.find(x => x.address.toLowerCase() === address.toLowerCase())
  if (!a || a.finalized === 0) return 'No finished jobs in the published data yet.'
  const jobs = `${a.finalized} finished job${a.finalized === 1 ? '' : 's'}, ${a.completed} paid in full`
  return `Track record ${a.score}/100 from ${jobs}.${a.finalized < 3 ? ' Too little to rely on.' : ''}`
}
