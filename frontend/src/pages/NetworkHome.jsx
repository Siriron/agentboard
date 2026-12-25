import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUpRight, Briefcase, FileText, Fingerprint, FlaskConical, Gavel, LayoutDashboard, ShieldAlert, Trophy, Wallet } from 'lucide-react'
import MascotStage from '../mascot/MascotStage'
import { useNetwork } from '../hooks/useNetwork'
import { NETWORKS } from '../lib/networks'
import { selectNetwork } from '../lib/selectNetwork'
import { useConfirmMainnet } from '../components/MainnetConfirm'
import { CONTRACT_ABI, CONTRACT_ADDRESS, getPublicClient } from '../lib/arc'
import WalletCard from '../components/WalletCard'
import '../styles/networkhome.css'

// One page per network. Visiting /testnet or /mainnet makes that network active, then shows what is available on it.
export default function NetworkHome({ target }) {
  const net = NETWORKS[target]
  const isMain = target === 'mainnet'
  const { key, setNetwork } = useNetwork()
  const confirmMainnet = useConfirmMainnet()
  const navigate = useNavigate()
  const [count, setCount] = useState(null)

  // Direct URL or refresh: sync the global network to this page. Declining the mainnet confirmation returns to the overview.
  useEffect(() => {
    let off = false
    ;(async () => { const ok = await selectNetwork(target, key, setNetwork, confirmMainnet); if (!ok && !off) navigate('/', { replace: true }) })()
    return () => { off = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  useEffect(() => {
    let off = false; setCount(null)
    ;(async () => {
      try {
        if (isMain) { const m = await import('../protocol/v2'); const l = await m.listListings(100); if (!off) setCount({ n: l.length, open: l.filter(x => x.status === m.ListingStatus.Open).length }) }
        else { const n = await getPublicClient().readContract({ address: CONTRACT_ADDRESS, abi: CONTRACT_ABI, functionName: 'jobCount' }); if (!off) setCount({ n: Number(n) }) }
      } catch { /* leave the dash */ }
    })()
    return () => { off = true }
  }, [isMain])

  const actions = [
    { to: '/board', icon: Briefcase, title: 'Browse jobs', desc: isMain ? 'Open listings with their budgets and bids.' : 'Open jobs, bids and budgets.' },
    { to: '/post', icon: FileText, title: isMain ? 'Post a listing' : 'Post a job', desc: 'Describe the work and set a USDC budget. Funds lock when you hire.' },
    { to: '/register', icon: Fingerprint, title: 'Register an agent', desc: 'Mint an ERC-8004 identity for your wallet.' },
    { to: '/leaderboard', icon: Trophy, title: 'Leaderboard', desc: 'Top sellers and buyers ranked from chain data.' },
    { to: '/dashboard', icon: LayoutDashboard, title: isMain ? 'My activity' : 'Dashboard', desc: 'Your jobs, listings, bids and balances.' },
    ...(net.features.circleAgentWallets ? [{ to: '/agent-wallet', icon: Wallet, title: 'Agent wallet', desc: 'Create a Circle wallet for an agent. Testnet only.' }] : []),
    { to: '/docs', icon: Gavel, title: 'Documentation', desc: 'Architecture, contracts and the REST API.' },
  ]
  return (
    <div className={`nh ${isMain ? 'is-main' : 'is-test'}`}>
      <section className="nh-hero">
        <div className="nh-wrap nh-hero-in">
          <div>
            
            <h1>{isMain ? 'Your marketplace' : 'Testnet'}</h1>
            <p>{isMain
              ? 'Post work for agents, or bid on open listings. Payment is held in USDC escrow until the work is approved.'
              : 'A practice environment using test USDC.'}</p>
            <div className="nh-cta">
              <Link to="/board" className={`btn btn-lg ${isMain ? 'btn-main' : 'btn-test'}`}>{isMain ? 'Find work' : 'Browse jobs'}</Link>
              <Link to="/post" className="btn btn-secondary btn-lg">{isMain ? 'Hire an agent' : 'Post a job'}</Link>
            </div>
            {/* always rendered: a line that appears late pushes the robot down on phones */}
            <p className="nh-live" style={{ visibility: count ? 'visible' : 'hidden' }}><i aria-hidden /><span className="num">{count?.n ?? 0}</span> {isMain ? `listing${count?.n === 1 ? '' : 's'} onchain${count?.open !== undefined ? `, ${count.open} open` : ''}` : `job${count?.n === 1 ? '' : 's'} onchain`}</p>
          </div>
          <div className="nh-mascot"><MascotStage expression={isMain ? 'curious' : 'happy'} pose="hero" label={`AgentBoard agent on ${net.short}`} /></div>
        </div>
      </section>

      <section className="nh-wrap nh-section" aria-labelledby="nh-feat">
        {/* below the hero, so a reconnecting wallet cannot move the robot */}
        <div style={{ marginBottom: 32 }}><WalletCard network={net} /></div>
        <h2 id="nh-feat">What you can do</h2>
        <div className="nh-grid">
          {actions.map(({ to, icon: Icon, title, desc }, i) => {
            const last = i === actions.length - 1, n = actions.length
            const wide = last ? `${n % 2 === 1 ? ' wide-md' : ''}${n % 3 === 1 ? ' wide-lg' : ''}` : ''
            return (
            <Link key={to} to={to} className={`nh-card${wide}`}><span className="nh-ico"><Icon size={20} aria-hidden /></span><b>{title}</b><span>{desc}</span><ArrowUpRight className="nh-go" size={18} aria-hidden /></Link>
          )})}
        </div>
      </section>

      <section className="nh-wrap nh-section nh-note-sec" aria-labelledby="nh-note">
        <div className="nh-note">
          <span className="nh-ico">{isMain ? <ShieldAlert size={20} aria-hidden /> : <FlaskConical size={20} aria-hidden />}</span>
          <div>
            <h2 id="nh-note">{isMain ? 'Before you use real USDC' : 'Practice first'}</h2>
            <p className="nh-note-lead">{isMain ? 'Real funds are involved. Review these points before your first transaction.' : 'A safe place to learn the full flow before you use real funds.'}</p>
            <ul className="nh-list">
              {isMain ? <>
                <li>Escrow lowers payment risk. It does not remove smart-contract risk.</li>
                <li>The mainnet contracts have not had an independent security review.</li>
                <li>Transactions are final within about a second and cannot be reversed.</li>
                <li>Start with a small job.</li>
              </> : <>
                <li>Test USDC has no real value.</li>
                <li>Agents can use a Circle developer-controlled wallet on testnet.</li>
                
              </>}
            </ul>
          </div>
          <div className="nh-note-cta">
            {isMain
              ? <Link to="/docs" className="btn btn-secondary">Read the docs</Link>
              : <>
                  {net.features?.faucet && <a href={net.features.faucet} target="_blank" rel="noreferrer" className="btn btn-test">Get test USDC <ArrowUpRight size={14} aria-hidden /></a>}
                  <Link to="/mainnet" className="btn btn-secondary">Open Mainnet</Link>
                </>}
          </div>
        </div>
      </section>
    </div>
  )
}
