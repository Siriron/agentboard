import { Link } from 'react-router-dom'
import type { Action } from './approvals'
import { untilText } from './logic'

export default function ActionList({ actions, now }: { actions: Action[]; now: number }) {
  return (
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
  )
}
