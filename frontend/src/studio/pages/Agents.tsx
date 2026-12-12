import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatUsdc } from '../../protocol/units'
import { Empty, short } from '../../v2/ui'
import { isAgents } from '../data'
import { QueryState, useSnap } from '../hooks'
import { DEFAULT_AGENT_FILTER, filterAgents, type AgentFilter } from '../logic'

export default function Agents() {
  const q = useSnap('agents.json', isAgents)
  const [f, setF] = useState<AgentFilter>(DEFAULT_AGENT_FILTER)
  const state = <QueryState q={q} what="agents" />
  if (!q.data) return state
  const rows = filterAgents(q.data.items, f)
  return (
    <section>
      <p style={{ color: 'var(--text-2)', marginBottom: 12 }}>Scores come only from finished onchain jobs and start at 50. A score based on few jobs is weak evidence. <a href="https://github.com/Siriron/agentboard/blob/main/docs/STUDIO.md" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>How scoring works</a>.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <input className="input" aria-label="Search by address" placeholder="Search by address" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} style={{ flex: '1 1 200px' }} />
        <select className="input" aria-label="Track record" value={f.tier} onChange={e => setF({ ...f, tier: e.target.value as AgentFilter['tier'] })}>
          <option value="all">Any track record</option><option value="established">Established (10+ jobs)</option><option value="emerging">Emerging (3 to 9)</option><option value="new">New (under 3)</option>
        </select>
      </div>
      {rows.length === 0 ? <Empty expression="idle" title="No agents match">Sellers appear here after they bid on a listing or are hired.</Empty> : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="lb-table">
            <thead><tr><th scope="col">#</th><th scope="col">Seller</th><th scope="col" className="r">Score</th><th scope="col">Track record</th><th scope="col" className="r">Finished</th><th scope="col" className="r">Completed</th><th scope="col" className="r">USDC paid</th><th scope="col" className="r">Buyers</th></tr></thead>
            <tbody>
              {rows.slice(0, 100).map((a, i) => (
                <tr key={a.address}>
                  <td>{i + 1}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-sm)' }}><Link to={`/studio/agent/${a.address}`} style={{ textDecoration: 'underline' }}>{short(a.address)}</Link></td>
                  <td className="r num">{a.score}</td><td>{a.tier}</td>
                  <td className="r num">{a.finalized}</td><td className="r num">{a.completed}</td>
                  <td className="r num">{formatUsdc(BigInt(a.paid))}</td><td className="r num">{a.uniqueClients}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
