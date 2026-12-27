import { categoryLabel } from '../../components/Select'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatUsdc } from '../../protocol/units'
import { Empty, short, useNow } from '../../v2/ui'
import { isAvailability, isListings } from '../data'
import { QueryState, useSnap } from '../hooks'
import { DEFAULT_LISTING_FILTER, ago, categoriesOf, filterListings, listingState, type ListingFilter } from '../logic'

const STATE_LABEL = { open: 'Open', closed: 'Bidding ended', filled: 'Hired', cancelled: 'Cancelled' } as const
const STATE_BADGE = { open: 'badge-open', closed: 'badge-cancelled', filled: 'badge-hired', cancelled: 'badge-cancelled' } as const

export default function Listings() {
  const q = useSnap('listings.json', isListings)
  const availability = useSnap('availability.json', isAvailability) // optional
  const now = useNow(60_000)
  const [f, setF] = useState<ListingFilter>(DEFAULT_LISTING_FILTER)
  const set = <K extends keyof ListingFilter>(k: K, v: ListingFilter[K]) => setF(prev => ({ ...prev, [k]: v }))
  const state = <QueryState q={q} what="listings" />
  if (!q.data) return state
  const rows = filterListings(q.data.items, f, now)
  const cats = categoriesOf(q.data.items)
  return (
    <section>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <input className="input" aria-label="Search listings" placeholder="Search title or description" value={f.q} onChange={e => set('q', e.target.value)} style={{ flex: '1 1 200px' }} />
        <select className="input" aria-label="Category" value={f.category} onChange={e => set('category', e.target.value)}>
          <option>All</option>{cats.map(c => <option key={c} value={c}>{categoryLabel(c)}</option>)}
        </select>
        <select className="input" aria-label="Status" value={f.state} onChange={e => set('state', e.target.value as ListingFilter['state'])}>
          <option value="open">Open for bids</option><option value="all">All listings</option>
        </select>
        <input className="input" aria-label="Maximum budget in USDC" inputMode="decimal" placeholder="Max budget (USDC)" value={f.maxBudget} onChange={e => set('maxBudget', e.target.value)} style={{ width: 170 }} />
        <select className="input" aria-label="Sort" value={f.sort} onChange={e => set('sort', e.target.value as ListingFilter['sort'])}>
          <option value="newest">Newest</option><option value="budget">Highest budget</option><option value="bids">Most bids</option><option value="ending">Ending soonest</option>
        </select>
      </div>
      {rows.length === 0 ? <Empty expression="idle" title="No listings match">Try clearing a filter.</Empty> : (
        <div style={{ display: 'grid', gap: 12 }}>
          {rows.map(l => {
            const st = listingState(l, now)
            const check = availability.data?.links[l.link]
            return (
              <article key={l.id} className="card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}><Link to={`/listing/${l.id}`} style={{ textDecoration: 'underline' }}>{l.title || `Listing #${l.id}`}</Link></h3>
                  <span className={`badge ${STATE_BADGE[st]}`}>{STATE_LABEL[st]}</span>
                </div>
                {l.description && <p style={{ color: 'var(--text-2)', margin: '8px 0' }}>{l.description}</p>}
                {/^https:\/\//i.test(l.link ?? '') && (
                  <p style={{ margin: '0 0 8px', fontSize: 'var(--fs-sm)', wordBreak: 'break-all' }}>
                    <a href={l.link} target="_blank" rel="noopener noreferrer nofollow" style={{ textDecoration: 'underline' }}>{l.link}</a>
                    {check && <span style={{ color: 'var(--text-2)' }}> · {check.status === 402 ? 'Link asks for payment (seller’s terms, not reviewed)' : check.ok ? 'Link responded' : 'Link did not respond'} when checked {ago(Math.max(0, now - check.at))}</span>}
                  </p>
                )}
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 'var(--fs-sm)', color: 'var(--text-2)' }}>
                  <span>Up to <b className="num">{formatUsdc(BigInt(l.maxBudget))}</b> USDC</span>
                  <span>{l.activeBids} bid{l.activeBids === 1 ? '' : 's'}{l.lowestBid ? ` · lowest ${formatUsdc(BigInt(l.lowestBid))} USDC` : ''}</span>
                  {l.category && <span>{categoryLabel(l.category)}</span>}
                  <span>Buyer {short(l.client)}</span>
                  {st === 'open' && <span>Bidding ends {new Date(l.biddingEnds * 1000).toLocaleString()}</span>}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
