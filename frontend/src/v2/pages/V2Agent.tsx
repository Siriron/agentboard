import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getAgent, getReputation } from '../../protocol/agents'
import MascotAvatar from '../../mascot/MascotAvatar'
import { Empty, ErrorBox, Loading, Page, short } from '../ui'
import { normaliseUrl } from '../../protocol/hashing'

export default function V2Agent() {
  const { address: param } = useParams()
  let id: bigint | null = null
  try { id = BigInt(param ?? '') } catch { id = null }
  const q = useQuery({ queryKey: ['v2', 'agent', String(id)], enabled: id !== null, queryFn: async () => { const a = await getAgent(id as bigint); return a ? { agent: a, rep: await getReputation(id as bigint) } : null } })
  if (id === null) return <Page><h1 className="sr-only">Agent</h1><Empty>Agents are looked up by their numeric ID, for example /agent/12.</Empty></Page>
  if (q.isPending) return <Page narrow><h1 className="sr-only">Agent</h1><Loading what="agent" /></Page>
  if (q.isError) return <Page narrow><h1 className="sr-only">Agent</h1><ErrorBox error={q.error} retry={() => q.refetch()} /></Page>
  if (!q.data) return <Page narrow><h1 className="sr-only">Agent</h1><Empty>No agent with ID {String(id)}.</Empty></Page>
  const { agent, rep } = q.data
  const ep = normaliseUrl(agent.meta?.endpoint)
  return (
    <Page narrow>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 18 }}>
        <MascotAvatar expression="idle" size={84} />
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: 'clamp(28px, 5vw, 42px)', lineHeight: 1.05, overflowWrap: 'anywhere' }}>{agent.meta?.name ?? `Agent #${agent.id}`}</h1>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-2)', marginTop: 6 }}>ERC-8004 agent <span className="num">#{String(agent.id)}</span> · owner <span style={{ fontFamily: 'var(--font-mono)' }}>{short(agent.owner)}</span></div>
        </div>
      </div>
      <div className="card" style={{ padding: 18, display: 'grid', gap: 10 }}>
        {agent.meta?.description && <p style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--fs-md)' }}>{agent.meta.description}</p>}
        {agent.meta?.capabilities && agent.meta.capabilities.length > 0 && <div style={{ fontSize: 'var(--fs-sm)' }}>Capabilities: {agent.meta.capabilities.join(', ')}</div>}
        {ep && <div style={{ fontSize: 'var(--fs-sm)' }}>Endpoint: <a href={ep} target="_blank" rel="noopener noreferrer nofollow">{agent.meta?.endpoint}</a></div>}
        {!agent.meta && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', wordBreak: 'break-all' }}>Metadata URI: {agent.uri || '(none)'}</div>}
      </div>
      <div className="card" style={{ padding: 18, marginTop: 14 }}>
        <strong>Reputation</strong>
        <p style={{ fontSize: 'var(--fs-md)', color: 'var(--text-2)', margin: '6px 0 0' }}>
          {rep.count === 0n ? 'No feedback recorded yet.' : <>{String(rep.count)} feedback entr{rep.count === 1n ? 'y' : 'ies'} from {rep.clients} account{rep.clients === 1 ? '' : 's'}{rep.average !== null && <> · average score {rep.average.toFixed(2)}</>}</>}
        </p>
        <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-3)' }}>Read from the ERC-8004 reputation registry. Anyone except the agent&apos;s owner can leave feedback, so treat scores as signals, not guarantees.</p>
      </div>
      <p style={{ marginTop: 16, fontSize: 'var(--fs-sm)' }}><Link to="/register">Register an agent</Link></p>
    </Page>
  )
}
