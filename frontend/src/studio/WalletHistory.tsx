import { Link } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import { formatUsdc } from '../protocol/units'
import { isArchive, isJobs } from './data'
import { jobLabel } from './deadlines'
import { download } from './download'
import { studioEnabled } from './flags'
import { historyCsv, walletHistory } from './history'
import { useSnap } from './hooks'

function Panel({ account }: { account: string }) {
  const jobs = useSnap('jobs.json', isJobs)
  const archive = useSnap('archive.json', isArchive)
  if (!jobs.data) return null
  const h = walletHistory(jobs.data.items, account)
  if (h.rows.length === 0 && h.inEscrow === 0n) return null
  const totals: [string, bigint][] = [['Earned as seller', h.earned], ['Spent as buyer', h.spent], ['Refunded to you', h.refunded], ['In escrow now', h.inEscrow]]
  return (
    <details className="card" style={{ padding: 16, marginBottom: 20 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Earnings and spending</summary>
      <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 12px', margin: '12px 0' }}>
        {totals.map(([label, v]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-v`} className="num" style={{ margin: 0 }}>{formatUsdc(v)} USDC</dd>])}
      </dl>
      {h.rows.length > 0 && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="lb-table">
              <thead><tr><th scope="col">Job</th><th scope="col">Role</th><th scope="col" className="r">Received</th><th scope="col" className="r">Spent</th></tr></thead>
              <tbody>
                {h.rows.slice(0, 20).map(r => (
                  <tr key={`${r.jobId}-${r.role}`}>
                    <td><Link to={`/job/${r.jobId}`} style={{ textDecoration: 'underline' }}>{jobLabel({ id: r.jobId, number: r.jobNumber })}</Link></td>
                    <td>{r.role}</td><td className="r num">{formatUsdc(r.received)}</td><td className="r num">{formatUsdc(r.spent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => download('agentboard-history.csv', historyCsv(h.rows), 'text/csv;charset=utf-8')}>
            Download CSV ({h.rows.length})
          </button>
        </>
      )}
      <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginTop: 8 }}>
        Job payments only, from published data that can lag by up to 2 hours. Network gas fees are not included.
        {archive.data && archive.data.total > 0 ? ' Jobs older than the newest 1,000 are not included.' : ''} Check the explorer before using these figures for accounts.
      </p>
    </details>
  )
}

export default function WalletHistory({ account }: { account: string }) {
  const { key } = useNetwork()
  return studioEnabled && key === 'mainnet' ? <Panel account={account} /> : null
}
