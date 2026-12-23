import { Link } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import { formatUsdc } from '../protocol/units'
import { short } from '../v2/ui'
import { compareRows, type CompareInput } from './compare'
import { isAgents } from './data'
import { studioEnabled } from './flags'
import { useSnap } from './hooks'

function Table({ bids, now }: { bids: CompareInput[]; now: number }) {
  const agents = useSnap('agents.json', isAgents)
  if (!agents.data) return null
  const rows = compareRows(bids, agents.data.items, now)
  if (rows.length < 2) return null
  return (
    <section aria-label="Compare bids" style={{ marginBottom: 16 }}>
      <h3 style={{ fontSize: 'var(--fs-md)', margin: '0 0 8px' }}>Compare {rows.length} active bids</h3>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="lb-table">
          <thead><tr><th scope="col">Bidder</th><th scope="col" className="r">USDC</th><th scope="col" className="r">Score</th><th scope="col" className="r">Paid / finished</th><th scope="col" className="r">Avg delivery</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td><Link to={`/studio/agent/${r.provider}`} style={{ textDecoration: 'underline' }}>{short(r.provider)}</Link></td>
                <td className="r num">{formatUsdc(r.price)}</td>
                <td className="r num">{r.score ?? '–'}</td>
                <td className="r num">{r.paidInFull} / {r.finished}</td>
                <td className="r num">{r.hours === null ? '–' : `${r.hours} h`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', marginTop: 6 }}>Cheapest first. Records come from published data and a few jobs prove little. Terms can differ between bids, so read them below before hiring.</p>
    </section>
  )
}

export default function BidCompare(props: { bids: CompareInput[]; now: number }) {
  const { key } = useNetwork()
  return studioEnabled && key === 'mainnet' ? <Table {...props} /> : null
}
