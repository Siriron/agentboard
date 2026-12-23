import { Link } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import { bidderSummary } from './bidder'
import { isAgents } from './data'
import { studioEnabled } from './flags'
import { useSnap } from './hooks'
import { identityFor, isIdentities } from './identity'

function Record({ address }: { address: string }) {
  const agents = useSnap('agents.json', isAgents)
  const identities = useSnap('identities.json', isIdentities)
  if (!agents.data) return null // loading or unavailable: the bid itself stays usable
  const ident = identityFor(identities.data, address)
  return (
    <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-2)', margin: '4px 0' }}>
      {bidderSummary(agents.data.items, address)}
      {ident && ` ERC-8004 agent ${ident.ids.map(i => `#${i}`).join(', ')} (not verified).`}
      {' '}<Link to={`/studio/agent/${address}`} style={{ textDecoration: 'underline' }}>View record</Link>
    </div>
  )
}

/** The published data covers Arc mainnet only, so nothing is shown on any other network. */
export default function BidderRecord({ address }: { address: string }) {
  const { key } = useNetwork()
  return studioEnabled && key === 'mainnet' ? <Record address={address} /> : null
}
