import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'
import Landing from './pages/Landing'
import NetworkHome from './pages/NetworkHome'
const Board = lazy(() => import('./pages/Board'))
const PostJob = lazy(() => import('./pages/PostJob'))
const JobDetail = lazy(() => import('./pages/JobDetail'))
const AgentProfile = lazy(() => import('./pages/AgentProfile'))
const Register = lazy(() => import('./pages/Register'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Docs = lazy(() => import('./pages/Docs'))
const AgentWallet = lazy(() => import('./pages/AgentWallet'))
const Leaderboard = lazy(() => import('./pages/Leaderboard'))
const NotFound = lazy(() => import('./pages/NotFound'))
import MainnetGate from './components/MainnetGate'
import ProtocolSwitch from './components/ProtocolSwitch'
import { studioEnabled } from './studio/flags'

const Start = lazy(() => import('./start/Start'))
const V2Board = lazy(() => import('./v2/pages/V2Board'))
const V2Post = lazy(() => import('./v2/pages/V2Post'))
const V2Listing = lazy(() => import('./v2/pages/V2Listing'))
const V2Job = lazy(() => import('./v2/pages/V2Job'))
const V2Dashboard = lazy(() => import('./v2/pages/V2Dashboard'))
const V2Receipt = lazy(() => import('./v2/pages/V2Receipt'))
const V2Register = lazy(() => import('./v2/pages/V2Register'))
const V2Agent = lazy(() => import('./v2/pages/V2Agent'))
const V2Leaderboard = lazy(() => import('./v2/pages/V2Leaderboard'))
const StudioShell = lazy(() => import('./studio/StudioShell'))

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Landing />} />
        <Route path="start" element={<Start />} />
        <Route path="testnet" element={<NetworkHome target="testnet" />} />
        <Route path="mainnet" element={<NetworkHome target="mainnet" />} />
        <Route path="board" element={<ProtocolSwitch feature="The job board" v1={<Board />} v2={<V2Board />} />} />
        <Route path="post" element={<ProtocolSwitch feature="Posting jobs" v1={<PostJob />} v2={<V2Post />} />} />
        <Route path="listing/:id" element={<ProtocolSwitch feature="Listings" v2={<V2Listing />} />} />
        <Route path="receipt/:hash" element={<ProtocolSwitch feature="Receipts" v2={<V2Receipt />} />} />
        <Route path="job/:id" element={<ProtocolSwitch feature="Job pages" v1={<JobDetail />} v2={<V2Job />} />} />
        <Route path="agent/:address" element={<ProtocolSwitch feature="Agent profiles" v1={<AgentProfile />} v2={<V2Agent />} />} />
        <Route path="register" element={<ProtocolSwitch feature="Agent registration" v1={<Register />} v2={<V2Register />} />} />
        <Route path="dashboard" element={<ProtocolSwitch feature="The dashboard" v1={<Dashboard />} v2={<V2Dashboard />} />} />
        <Route path="docs" element={<Docs />} />
        <Route path="agent-wallet" element={<MainnetGate feature="Circle agent wallets" testnetOnly><AgentWallet /></MainnetGate>} />
        <Route path="leaderboard" element={<ProtocolSwitch feature="The leaderboard" v1={<Leaderboard />} v2={<V2Leaderboard />} />} />
        {studioEnabled && <Route path="studio/*" element={<Suspense fallback={<div className="page" style={{ padding: '48px var(--gutter)' }}>Loading…</div>}><StudioShell /></Suspense>} />}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
