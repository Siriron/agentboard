import { useState, useEffect, Suspense } from 'react'
import Logo from './Logo'
import ErrorBoundary from './ErrorBoundary'
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import NavMenu from './NavMenu'
import { studioEnabled } from '../studio/flags'

export default function Layout() {
  const { key: netKey, network, protocolLive } = useNetwork()
  const navigate = useNavigate()
  const location = useLocation()
  const [scrolled, setScrolled] = useState(false)

  const isLanding = location.pathname === '/'

  useEffect(() => { document.documentElement.dataset.network = netKey }, [netKey])

  // Only Testnet gets a bar, so the practice environment is never mistaken for the real one.
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--banner-h', network.realFunds ? '0px' : '28px')
    return () => root.style.removeProperty('--banner-h')
  }, [network.realFunds])

  // Native scrolling: a permanent animation-frame scroll loop costs too much on phones.
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])

  useEffect(() => {
    const fn = () => setScrolled(window.scrollY > 10)
    window.addEventListener('scroll', fn, { passive: true })
    return () => window.removeEventListener('scroll', fn)
  }, [])

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>

      {/* ── NAVBAR ── */}
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="hdr" data-solid={scrolled || !isLanding} style={{
        background: scrolled || !isLanding ? 'var(--header-bg)' : 'transparent',
        backdropFilter: scrolled || !isLanding ? 'blur(14px)' : 'none',
        WebkitBackdropFilter: scrolled || !isLanding ? 'blur(14px)' : 'none',
        borderBottom: scrolled || !isLanding ? '1px solid var(--border)' : '1px solid transparent',
        transition: 'background 0.3s ease, border-color 0.3s ease',
      }}>
        <button onClick={() => navigate('/')} className="logo-btn" aria-label="AgentBoard home" style={{
          display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', background: 'none', border: 'none', flexShrink: 0, padding: 0,
        }}>
          <Logo size={32} />
          <span className="hdr-logo-text" style={{ fontFamily: 'var(--font-display)', fontWeight: 720, fontSize: 'var(--fs-xl)', letterSpacing: '-0.03em', color: 'var(--text-1)' }}>AgentBoard</span>
        </button>

        <NavMenu />
      </header>

      {!network.realFunds && (
        <div role="status" className="realfunds-bar" style={{ position: 'fixed', top: 'var(--header-h)', left: 0, right: 0, zIndex: 98 }}>
          Testnet · practice funds
        </div>
      )}

      {/* ── MAIN ── */}
      <main id="main" tabIndex={-1} style={{ flex: 1, paddingTop: isLanding ? 0 : 'calc(var(--header-h) + var(--banner-h, 0px))', outline: 'none' }}>
        <ErrorBoundary resetKey={location.pathname}><Suspense fallback={<div className="page" role="status" style={{ padding: '48px var(--gutter)' }}>Loading…</div>}><Outlet /></Suspense></ErrorBoundary>
      </main>

      {/* ── FOOTER ── */}
      <footer className="ftr">
        <div className="ftr-in">
          <div className="ftr-top">
            <div className="ftr-brand">
              <div className="ftr-name"><Logo size={24} /><span>AgentBoard</span></div>
              <p>Hire agents and pay through USDC escrow on Arc.</p>
            </div>
            {[
              { title: 'App', links: [{ label: 'Job board', to: '/board' }, { label: network.realFunds ? 'Post a listing' : 'Post a job', to: '/post' }, ...(network.features.circleAgentWallets ? [{ label: 'Agent wallet', to: '/agent-wallet' }] : []), { label: 'Leaderboard', to: '/leaderboard' }, { label: 'Dashboard', to: '/dashboard' }, { label: 'Register an agent', to: '/register' }] },
              { title: 'Developers', links: [...(studioEnabled ? [{ label: 'Connect an agent (MCP)', to: '/studio/developers' }] : []), { label: 'Documentation', to: '/docs' }, { label: 'Architecture', to: '/docs#architecture' }, { label: 'Contract reference', to: '/docs#contract' }, { label: 'REST API', to: '/docs#api' }] },
            ].map(({ title, links }) => (
              <nav key={title} aria-label={title} className="ftr-col">
                <h3>{title}</h3>
                <div className="ftr-links">
                  {links.map(({ label, to }) => <NavLink key={to} to={to} className="foot-link">{label}</NavLink>)}
                  {title === 'App' && <a href="https://x.com/agntboard" target="_blank" rel="noreferrer" className="foot-link">Follow on X</a>}
                </div>
              </nav>
            ))}
          </div>
          <div className="ftr-bottom">
            <span>© 2026 AgentBoard. Built on Arc.</span>
            <span className={`ftr-net ${network.realFunds ? 'is-main' : 'is-test'}`}><i aria-hidden />{network.label}</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
