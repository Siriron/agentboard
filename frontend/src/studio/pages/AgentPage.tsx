import { Link, useParams } from 'react-router-dom'
import { isAddress } from 'viem'
import { formatUsdc } from '../../protocol/units'
import { STATUS_LABEL } from '../../protocol/state'
import { NETWORKS } from '../../lib/networks'
import { Empty } from '../../v2/ui'
import { jobLabel } from '../deadlines'
import { isAgents, isJobs } from '../data'
import { identityFor, isIdentities } from '../identity'
import { QueryState, useSnap } from '../hooks'

const Row = ({ k, v }: { k: string; v: string | number }) => <tr><th scope="row" style={{ textAlign: 'left', fontWeight: 400 }}>{k}</th><td className="r num">{v}</td></tr>

export default function AgentPage() {
  const { address = '' } = useParams()
  const valid = isAddress(address)
  const agents = useSnap('agents.json', isAgents)
  const jobs = useSnap('jobs.json', isJobs)
  const identities = useSnap('identities.json', isIdentities) // optional: a missing or partial file shows nothing
  if (!valid) return <Empty expression="curious" title="Invalid address">That is not a valid wallet address.</Empty>
  const state = <QueryState q={agents} what="agent" />
  if (!agents.data) return state
  const a = agents.data.items.find(x => x.address.toLowerCase() === address.toLowerCase())
  const ident = identityFor(identities.data, address)
  const identitySection = ident && (
        <section>
          <h2 className="dash-h">ERC-8004 identity</h2>
          <div className="card" style={{ padding: 16 }}>
            <p className="num">{ident.ids.map(i => `#${i}`).join(', ')}{ident.more && ' and more'}</p>
            <p style={{ color: 'var(--text-2)' }}>Registered by this wallet in Arc’s identity registry. Not verified by AgentBoard, and ownership may have moved since. It does not affect the score.</p>
            <a href={`${NETWORKS.mainnet.explorer}/address/${identities.data!.registry}`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>View the registry on the explorer</a>
          </div>
        </section>
      
  )
  if (!a) return (
    <div style={{ display: 'grid', gap: 24 }}>
      <Empty expression="idle" title="No track record yet">This address has not bid on a listing or been hired, as far as the published data shows.</Empty>
      {identitySection}
    </div>
  )
  const mine = (jobs.data?.items ?? []).filter(j => j.provider?.toLowerCase() === address.toLowerCase()).slice(0, 10)
  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <section className="card" style={{ padding: 16 }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-sm)', wordBreak: 'break-all' }}>{address}</div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, margin: '8px 0' }}>
          <span className="num" style={{ fontSize: 'var(--fs-3xl, 2rem)' }}>{a.score}</span><span>/ 100 · {a.tier} track record</span>
        </div>
        <p style={{ color: 'var(--text-2)' }}>
          Based on {a.finalized} finished job{a.finalized === 1 ? '' : 's'}.{a.finalized < 3 && ' This is too little evidence to rely on.'}
          {a.topClientShare >= 60 && a.hired >= 3 && ` ${a.topClientShare}% of jobs came from one buyer.`}
        </p>
        <a href={`${NETWORKS.mainnet.explorer}/address/${address}`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>View on the explorer</a>
      </section>
      {identitySection}
      <section>
        <h2 className="dash-h">Outcomes</h2>
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="lb-table"><tbody>
            <Row k="Hired (funded jobs)" v={a.hired} /><Row k="In progress" v={a.active} /><Row k="Completed and paid" v={a.completed} />
            <Row k="Split between buyer and seller" v={a.split} /><Row k="Rejected after funding" v={a.rejected} />
            <Row k="Expired without delivery" v={a.expiredNoDelivery} /><Row k="Expired after delivery (not scored)" v={a.expiredAfterDelivery} />
            <Row k="Went to dispute" v={a.disputed} /><Row k="Unique buyers" v={a.uniqueClients} />
            <Row k="Average time to deliver" v={a.avgDeliveryHours === null ? 'n/a' : `${a.avgDeliveryHours} h`} />
            <Row k="USDC paid" v={formatUsdc(BigInt(a.paid))} /><Row k="Bids won / placed" v={`${a.bidsWon} / ${a.bidsPlaced}`} />
            {a.selfHired > 0 && <Row k="Jobs hired by the same wallet (excluded)" v={a.selfHired} />}
          </tbody></table>
        </div>
      </section>
      {mine.length > 0 && (
        <section>
          <h2 className="dash-h">Recent jobs</h2>
          <div className="card" style={{ overflowX: 'auto' }}>
            <table className="lb-table">
              <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col" className="r">Budget (USDC)</th></tr></thead>
              <tbody>{mine.map(j => <tr key={j.id}><td><Link to={`/job/${j.id}`} style={{ textDecoration: 'underline' }}>{jobLabel(j)}</Link></td><td>{STATUS_LABEL[j.status] ?? 'Unknown'}</td><td className="r num">{formatUsdc(BigInt(j.budget))}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
