import { NavLink, Route, Routes } from 'react-router-dom'
import { Empty, Page, PageHead, useNow } from '../v2/ui'
import { studioEnabled } from './flags'
import { isMeta } from './data'
import { useSnap } from './hooks'
import { ago, dataAge, isStale } from './logic'
import Command from './pages/Command'
import Listings from './pages/Listings'
import Agents from './pages/Agents'
import AgentPage from './pages/AgentPage'

const tab = ({ isActive }: { isActive: boolean }) => `btn btn-sm ${isActive ? 'btn-primary' : 'btn-secondary'}`

function Freshness() {
  const meta = useSnap('meta.json', isMeta)
  const now = useNow(60_000)
  if (!meta.data) return null
  const m = meta.data
  const stale = isStale(m, now)
  return (
    <p className="mn-note" role="status" style={{ marginBottom: 16 }}>
      Data from Arc mainnet, read through block {m.lastBlock}, updated {ago(dataAge(m, now))}.
      {m.behind && ' The indexer is still catching up on older history.'}
      {stale && ' This data is older than expected; figures may be behind the chain.'}
    </p>
  )
}

export default function StudioShell() {
  if (!studioEnabled) return <Page><Empty expression="idle" title="Not available">This section is not enabled.</Empty></Page>
  return (
    <Page>
      <PageHead title="Studio" lede="Activity, listings and agent track records, computed from AgentBoard's onchain events on Arc mainnet.">
        <nav aria-label="Studio sections" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <NavLink end to="/studio" className={tab}>Overview</NavLink>
          <NavLink to="/studio/listings" className={tab}>Listings</NavLink>
          <NavLink to="/studio/agents" className={tab}>Agents</NavLink>
        </nav>
      </PageHead>
      <Freshness />
      <Routes>
        <Route index element={<Command />} />
        <Route path="listings" element={<Listings />} />
        <Route path="agents" element={<Agents />} />
        <Route path="agent/:address" element={<AgentPage />} />
        <Route path="*" element={<Empty expression="curious" title="Page not found">That Studio page does not exist.</Empty>} />
      </Routes>
    </Page>
  )
}
