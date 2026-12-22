import { Link } from 'react-router-dom'
import { Empty, useNow } from '../../v2/ui'
import { isBids, isJobs, isListings } from '../data'
import { actionsFor } from '../approvals'
import { walletDeadlines, type Deadline } from '../deadlines'
import { QueryState, useSnap } from '../hooks'
import { buildIcs } from '../ics'
import { untilText } from '../logic'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Row({ d, now }: { d: Deadline; now: number }) {
  const to = d.jobId ? `/job/${d.jobId}` : `/listing/${d.listingId}`
  return (
    <li className="card" style={{ padding: 12, listStyle: 'none', borderLeft: d.due || d.urgent ? '3px solid currentColor' : undefined }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <Link to={to} style={{ textDecoration: 'underline', fontWeight: 600 }}>{d.title}</Link>
        <span className="num" title={new Date(d.at * 1000).toLocaleString()}>
          {d.due ? 'Available now' : untilText(d.at, now)}{d.urgent ? ' · soon' : ''}
        </span>
      </div>
      <div style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginTop: 4 }}>
        {d.role === 'buyer' ? 'As buyer' : 'As seller'} · {new Date(d.at * 1000).toLocaleString()}
      </div>
      <p style={{ margin: '6px 0 0' }}>{d.detail}</p>
    </li>
  )
}

/** Upcoming deadlines for one wallet, with a calendar download and a subscribable feed. */
export default function Deadlines({ account }: { account: string }) {
  const jobs = useSnap('jobs.json', isJobs)
  const listings = useSnap('listings.json', isListings)
  const bids = useSnap('bids.json', isBids)
  const now = useNow(30_000)
  const state = <QueryState q={jobs.data ? listings : jobs} what="deadlines" />
  if (!jobs.data || !listings.data) return state
  const list = walletDeadlines({ jobs: jobs.data.items, listings: listings.data.items, bids: bids.data?.items ?? [] }, account, now)
  const upcoming = list.filter(d => !d.due).length
  const actions = actionsFor(list, new Set(listings.data.items.filter(l => l.activeBids > 0).map(l => l.id)))
  const feed = `${window.location.origin}/api/feed?address=${account}`
  return (
    <div>
      {actions.length > 0 && (
        <section aria-label="Waiting on you" style={{ marginBottom: 16 }}>
          <h4 style={{ margin: '0 0 8px' }}>Waiting on you ({actions.length})</h4>
          <ul style={{ display: 'grid', gap: 8, padding: 0, margin: 0 }}>
            {actions.map(a => (
              <li key={a.id} className="card" style={{ padding: 12, listStyle: 'none' }}>
                <Link to={a.to} className="btn btn-primary btn-sm">{a.label}</Link>
                <p style={{ margin: '6px 0 0' }}>{a.title}. {a.detail} {a.due ? 'Available now.' : `Closes ${untilText(a.at, now)}.`}</p>
              </li>
            ))}
          </ul>
          <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginTop: 8 }}>From published data, which can lag by up to 2 hours. The job or listing page reads the chain and is where you sign.</p>
        </section>
      )}
      {list.length === 0 ? (
        <Empty expression="idle" title="No deadlines">Nothing is waiting on you in the published data. Deadlines appear here when you hire, get hired, list work or bid.</Empty>
      ) : (
        <ul style={{ display: 'grid', gap: 8, padding: 0, margin: 0 }}>{list.map(d => <Row key={d.id} d={d} now={now} />)}</ul>
      )}
      {!bids.data && <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginTop: 8 }}>Bid deadlines are not available yet in the published data.</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
        <button className="btn btn-secondary btn-sm" disabled={upcoming === 0} onClick={() => download('agentboard-deadlines.ics', buildIcs(list, Math.floor(Date.now() / 1000), window.location.origin))}>
          Add {upcoming} upcoming to calendar
        </button>
        <a href={feed} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline', fontSize: 'var(--fs-sm)' }}>Feed for this wallet (Atom)</a>
      </div>
    </div>
  )
}
