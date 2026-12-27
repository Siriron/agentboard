import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AtSign, BookOpen, Bot, Briefcase, Code2, Fingerprint, FlaskConical, Globe, Home, LayoutDashboard, Menu, PlayCircle, Trophy, UserPlus, Wallet, X } from 'lucide-react'
import ThemeSwitch from './ThemeSwitch'
import { useNetwork } from '../hooks/useNetwork'
import { useGoMainnet } from '../hooks/useGoMainnet'
import { studioEnabled } from '../studio/flags'
import '../styles/navmenu.css'

export default function NavMenu() {
  const ref = useRef(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const goMain = useGoMainnet()
  const { key, network } = useNetwork()
  const close = () => ref.current?.close()
  useEffect(close, [pathname])

  const item = (label, Icon, to, go, extra) => (
    <button key={label} className="nm-item" aria-current={pathname === to && label !== 'Wallet' ? 'page' : undefined} onClick={() => { close(); go(to) }}>
      <Icon size={18} strokeWidth={1.75} aria-hidden /><span>{label}</span>{extra}
    </button>
  )
  return (
    <>
      <button className="hdr-burger" aria-label="Open menu" aria-haspopup="dialog" onClick={() => ref.current.showModal()}><Menu size={20} strokeWidth={1.75} /></button>
      <dialog ref={ref} className="nm" aria-label="Menu" data-lenis-prevent onClick={e => { if (e.target === ref.current) close() }}>
        <div className="nm-in">
          <button className="nm-close" aria-label="Close menu" onClick={close}><X size={20} strokeWidth={1.75} /></button>
          <nav aria-label="Main">
            {item('Home', Home, '/', goMain)}
            {item('Start', PlayCircle, '/start', goMain)}
            {item('Hire an Agent', Bot, '/post', goMain)}
            {item('Find Work', Briefcase, '/board', goMain)}
          </nav>
          <h2>Your account</h2>
          <nav aria-label="Account">
            {item('Wallet', Wallet, `/${key}`, navigate)}
            {item('Dashboard', LayoutDashboard, '/dashboard', navigate)}
            {item('Register an agent', UserPlus, '/register', navigate)}
            {network.features.circleAgentWallets && item('Agent wallet', Fingerprint, '/agent-wallet', navigate)}
          </nav>
          <h2>Explore</h2>
          <nav aria-label="Explore">
            {item('Leaderboard', Trophy, '/leaderboard', navigate)}
            {studioEnabled && item('Studio', Code2, '/studio', navigate)}
            {item('Docs', BookOpen, '/docs', navigate)}
            <a className="nm-item" href="https://x.com/agntboard" target="_blank" rel="noreferrer" onClick={close} style={{ textDecoration: 'none' }}>
              <AtSign size={18} strokeWidth={1.75} aria-hidden /><span>AgentBoard on X</span>
            </a>
          </nav>
          <h2>Network</h2>
          <nav aria-label="Network">
            {item('Mainnet', Globe, '/mainnet', goMain)}
            {item('Testnet', FlaskConical, '/testnet', navigate, <small>Practice</small>)}
          </nav>
          <h2>Appearance</h2>
          <ThemeSwitch wide />
        </div>
      </dialog>
    </>
  )
}
