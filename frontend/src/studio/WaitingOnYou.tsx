import { Link } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import { useNow } from '../v2/ui'
import ActionList from './ActionList'
import { actionsFor } from './approvals'
import { isBids, isJobs, isListings } from './data'
import { walletDeadlines } from './deadlines'
import { studioEnabled } from './flags'
import { useSnap } from './hooks'

function Panel({ account }: { account: string }) {
  const jobs = useSnap('jobs.json', isJobs)
  const listings = useSnap('listings.json', isListings)
  const bids = useSnap('bids.json', isBids)
  const now = useNow(30_000)
  const list = jobs.data && listings.data
    ? walletDeadlines({ jobs: jobs.data.items, listings: listings.data.items, bids: bids.data?.items ?? [] }, account, now)
    : []
  const actions = actionsFor(list, new Set((listings.data?.items ?? []).filter(l => l.activeBids > 0).map(l => l.id)))
  return (
    <div style={{ marginBottom: 20 }}>
      {actions.length > 0 && <ActionList actions={actions} now={now} />}
      {/* With nothing to sign, only the link is shown: the published data can be behind, so no "all clear" claim. */}
      <Link to="/studio" style={{ textDecoration: 'underline', fontSize: 'var(--fs-sm)' }}>Deadlines, calendar and track records in Studio</Link>
    </div>
  )
}

/** Mainnet only, because the published data covers only mainnet. */
export default function WaitingOnYou({ account }: { account: string }) {
  const { key } = useNetwork()
  return studioEnabled && key === 'mainnet' ? <Panel account={account} /> : null
}
