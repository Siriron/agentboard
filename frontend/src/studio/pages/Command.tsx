import { Link } from 'react-router-dom'
import { formatUsdc } from '../../protocol/units'
import { STATUS_LABEL } from '../../protocol/state'
import { Empty, short, useV2Wallet } from '../../v2/ui'
import { jobLabel } from '../deadlines'
import { isJobs, isOverview } from '../data'
import { QueryState, useSnap } from '../hooks'
import { activityFor } from '../logic'
import Deadlines from './Deadlines'
import type { DayPoint } from '../types'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 } as const
function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)' }}>{label}</div>
      <div className="num" style={{ fontSize: 'var(--fs-2xl)' }}>{value}</div>
      {sub && <div style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)' }}>{sub}</div>}
    </div>
  )
}

function Series({ points }: { points: DayPoint[] }) {
  const max = points.reduce((m, p) => (BigInt(p.volume) > m ? BigInt(p.volume) : m), 0n)
  const total = points.reduce((s, p) => s + p.completed, 0)
  return (
    <figure className="card" style={{ padding: 16, margin: 0 }}>
      <figcaption style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginBottom: 8 }}>USDC paid to sellers per day, last 30 days · {total} completed job{total === 1 ? '' : 's'}</figcaption>
      <div role="img" aria-label={`Daily paid volume over the last 30 days, ${total} completed jobs`} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 96 }}>
        {points.map(p => {
          const h = max === 0n ? 0 : Number((BigInt(p.volume) * 100n) / max)
          return <div key={p.day} title={`${p.day}: ${formatUsdc(BigInt(p.volume))} USDC, ${p.completed} completed`} style={{ flex: 1, height: `${Math.max(h, p.completed ? 4 : 1)}%`, background: 'var(--accent, currentColor)', opacity: p.completed ? 1 : 0.25, borderRadius: 2 }} />
        })}
      </div>
    </figure>
  )
}

function Mine() {
  const { account, openPicker } = useV2Wallet()
  const jobs = useSnap('jobs.json', isJobs)
  if (!account) {
    return <div className="card" style={{ padding: 16 }}><p style={{ marginBottom: 12 }}>Connect a wallet to see your own jobs and earnings.</p><button className="btn btn-primary btn-sm" onClick={openPicker}>Connect wallet</button></div>
  }
  const state = <QueryState q={jobs} what="your activity" />
  if (!jobs.data) return state
  const a = activityFor(account, jobs.data.items)
  return (
    <>
      <h3 style={{ margin: '0 0 8px' }}>Deadlines</h3>
      <div style={{ marginBottom: 24 }}><Deadlines account={account} /></div>
      <div style={grid}>
        <Stat label="Jobs as buyer" value={a.asBuyer} />
        <Stat label="Jobs as seller" value={a.asSeller} />
        <Stat label="In progress" value={a.active} />
        <Stat label="USDC earned" value={formatUsdc(a.earned)} sub="settled jobs" />
        <Stat label="USDC spent" value={formatUsdc(a.spent)} sub="settled jobs, incl. fees" />
      </div>
      {a.recent.length === 0 ? (
        <p style={{ color: 'var(--text-2)', marginTop: 12 }}>No jobs found for {short(account)} among the latest {jobs.data.items.length} published.</p>
      ) : (
        <div className="card" style={{ overflowX: 'auto', marginTop: 12 }}>
          <table className="lb-table">
            <thead><tr><th scope="col">Job</th><th scope="col">Your role</th><th scope="col">Status</th><th scope="col" className="r">Budget (USDC)</th></tr></thead>
            <tbody>
              {a.recent.slice(0, 10).map(j => (
                <tr key={j.id}>
                  <td><Link to={`/job/${j.id}`} style={{ textDecoration: 'underline' }}>{jobLabel(j)}</Link></td>
                  <td>{j.client.toLowerCase() === account.toLowerCase() ? 'Buyer' : 'Seller'}</td>
                  <td>{STATUS_LABEL[j.status] ?? 'Unknown'}</td>
                  <td className="r num">{formatUsdc(BigInt(j.budget))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export default function Command() {
  const o = useSnap('overview.json', isOverview)
  const state = <QueryState q={o} what="overview" />
  if (!o.data) return state
  const d = o.data
  const active = (d.counts.funded ?? 0) + (d.counts.submitted ?? 0)
  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <section>
        <h2 className="dash-h">Network activity</h2>
        {d.jobs === 0 ? <Empty expression="idle" title="No jobs yet">Nothing has been created on the AgentBoard contracts so far.</Empty> : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={grid}>
              <Stat label="Jobs created" value={d.jobs} />
              <Stat label="In progress" value={active} />
              <Stat label="Completed" value={d.counts.completed ?? 0} />
              <Stat label="USDC paid out" value={formatUsdc(BigInt(d.settled))} sub="to sellers" />
              <Stat label="Open listings" value={d.openListings} sub={`${d.listings} total`} />
              <Stat label="Active sellers" value={d.providers} sub={`${d.clients} buyers`} />
            </div>
            <Series points={d.series} />
          </div>
        )}
      </section>
      <section>
        <h2 className="dash-h">Your activity</h2>
        <Mine />
      </section>
    </div>
  )
}
