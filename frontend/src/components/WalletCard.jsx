import { useState } from 'react'
import { Copy, LogOut, Repeat, Wallet } from 'lucide-react'
import { useWallet } from '../hooks/useWallet'
import { formatAddress } from '../lib/arc'
import '../styles/navmenu.css'

export default function WalletCard({ network }) {
  const { activeAddress, activeMode, openPicker, connecting, disconnect, error, wrongChain, switchChain } = useWallet()
  const [copied, setCopied] = useState(false)
  const wrong = activeMode === 'browser' && wrongChain
  const copy = () => navigator.clipboard?.writeText(activeAddress).then(() => setCopied(true), () => {})
  const status = connecting ? 'Connecting…' : !activeAddress ? 'Not connected' : wrong ? 'Wrong network' : 'Connected'
  return (
    <section className="wc" aria-label={`${network.label} wallet`}>
      <div>
        <b>{status}{activeAddress ? ` · ${formatAddress(activeAddress)}` : ''}</b>
        <p>{network.label} · {network.realFunds ? 'real USDC' : 'test USDC'}</p>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="wc-actions">
        {!activeAddress && <button className="btn btn-primary" onClick={openPicker} disabled={connecting}><Wallet size={16} strokeWidth={1.75} aria-hidden />Connect wallet</button>}
        {activeAddress && wrong && <button className="btn btn-warning" onClick={switchChain}><Repeat size={16} strokeWidth={1.75} aria-hidden />Switch to {network.label}</button>}
        {activeAddress && <>
          <button className="btn btn-secondary" onClick={copy}><Copy size={16} strokeWidth={1.75} aria-hidden />{copied ? 'Copied' : 'Copy address'}</button>
          <button className="btn btn-secondary" onClick={disconnect}><LogOut size={16} strokeWidth={1.75} aria-hidden />Disconnect</button>
        </>}
      </div>
    </section>
  )
}
