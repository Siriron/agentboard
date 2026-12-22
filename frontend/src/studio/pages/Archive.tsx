import { Link, useSearchParams } from 'react-router-dom'
import { formatUsdc } from '../../protocol/units'
import { STATUS_LABEL } from '../../protocol/state'
import { Empty } from '../../v2/ui'
import { jobLabel } from '../deadlines'
import { isArchive, isJobs } from '../data'
import { QueryState, useSnap } from '../hooks'

export default function Archive() {
  const index = useSnap('archive.json', isArchive)
  const [params] = useSearchParams()
  if (!index.data) return <QueryState q={index} what="archive" />
  const { pages, total } = index.data
  if (pages === 0) return <Empty expression="idle" title="Nothing archived yet">All settled jobs are still in the main lists.</Empty>
  const asked = Number(params.get('page'))
  const page = Number.isInteger(asked) && asked >= 1 && asked <= pages ? asked : pages
  return <ArchivePage page={page} pages={pages} total={total} />
}

function ArchivePage({ page, pages, total }: { page: number; pages: number; total: number }) {
  const q = useSnap(`archive-${page}.json`, isJobs)
  if (!q.data) return <QueryState q={q} what="archive page" />
  const link = { textDecoration: 'underline' }
  return (
    <section>
      <h2 className="dash-h">Settled jobs</h2>
      <p style={{ color: 'var(--text-2)' }}>{total} jobs, newest page first. Page {page} of {pages}.</p>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="lb-table">
          <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col" className="r">Budget (USDC)</th></tr></thead>
          <tbody>{[...q.data.items].reverse().map(j => <tr key={j.id}><td><Link to={`/job/${j.id}`} style={link}>{jobLabel(j)}</Link></td><td>{STATUS_LABEL[j.status] ?? 'Unknown'}</td><td className="r num">{formatUsdc(BigInt(j.budget))}</td></tr>)}</tbody>
        </table>
      </div>
      <nav aria-label="Archive pages" style={{ display: 'flex', gap: 16, marginTop: 12 }}>
        {page < pages && <Link to={`/studio/archive?page=${page + 1}`} style={link}>Newer</Link>}
        {page > 1 && <Link to={`/studio/archive?page=${page - 1}`} style={link}>Older</Link>}
      </nav>
    </section>
  )
}
