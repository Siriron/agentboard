// Filtering, sorting and per-wallet totals over the published snapshots. Shared by the Studio pages and the MCP server.
import { newestJobFirst } from './order.mjs'
const UNIT = 1_000_000n
export const JOB = { Open: 1, Funded: 2, Submitted: 3, Completed: 4, Rejected: 5, Expired: 6, Split: 7 }

const big = v => { try { return BigInt(v ?? 0) } catch { return 0n } }
const eq = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase()

/** "25" or "25.50" to base units. Throws on anything else. */
export function parseUsdc(input) {
  const s = String(input ?? '').trim()
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error('Enter an amount with at most 6 decimals, for example 25 or 25.50.')
  const [whole, frac = ''] = s.split('.')
  return BigInt(whole) * UNIT + BigInt(frac.padEnd(6, '0'))
}

export function listingState(l, now) {
  if (l.status === 2) return 'filled'
  if (l.status === 3) return 'cancelled'
  return l.biddingEnds > now ? 'open' : 'closed'
}

export function categoriesOf(items) {
  return [...new Set(items.map(l => l.category).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/** f: { q, category ('All' = any), state ('open'|'all'), maxBudget (USDC text, ignored when invalid), sort } */
export function filterListings(items, f, now) {
  const q = (f.q ?? '').trim().toLowerCase()
  let cap = null
  if (String(f.maxBudget ?? '').trim()) { try { cap = parseUsdc(f.maxBudget) } catch { cap = null } }
  const out = items.filter(l => {
    if (f.state === 'open' && listingState(l, now) !== 'open') return false
    if (f.category && f.category !== 'All' && l.category !== f.category) return false
    if (cap !== null && big(l.maxBudget) > cap) return false
    if (q && !`${l.title} ${l.description} #${l.id}`.toLowerCase().includes(q)) return false
    return true
  })
  const byId = (a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : BigInt(b.id) < BigInt(a.id) ? -1 : 0)
  return out.sort((a, b) => {
    switch (f.sort) {
      case 'budget': return big(b.maxBudget) > big(a.maxBudget) ? 1 : big(b.maxBudget) < big(a.maxBudget) ? -1 : byId(a, b)
      case 'bids': return (b.activeBids - a.activeBids) || byId(a, b)
      case 'ending': return (a.biddingEnds - b.biddingEnds) || byId(a, b)
      default: return byId(a, b)
    }
  })
}

/** f: { q (address fragment), tier ('all'|'new'|'emerging'|'established'), minFinalized } */
export function filterAgents(items, f) {
  const q = (f.q ?? '').trim().toLowerCase()
  return items.filter(a => (!f.tier || f.tier === 'all' || a.tier === f.tier) && a.finalized >= (f.minFinalized ?? 0) && (!q || a.address.toLowerCase().includes(q)))
}

/** What one wallet has done, from the published job list. Funds counted are those actually settled. */
export function activityFor(address, jobs) {
  const a = { asBuyer: 0, asSeller: 0, active: 0, earned: 0n, spent: 0n, recent: [] }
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
  a.recent.sort(newestJobFirst)
  return a
}
