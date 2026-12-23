import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useNetwork } from '../hooks/useNetwork'
import { studioEnabled } from '../studio/flags'
import { agentPrompt, type Role } from './prompts'

function Toggle<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'inline-flex', flexWrap: 'wrap', justifyContent: 'center', gap: 4, padding: 4, border: '1px solid var(--border)', borderRadius: 999 }}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={`btn btn-sm ${value === v ? 'btn-primary' : 'btn-secondary'}`} style={{ borderRadius: 999 }}>{text}</button>
      ))}
    </div>
  )
}

function Web() {
  const [text, setText] = useState('')
  const navigate = useNavigate()
  const { key } = useNetwork()
  const links: [string, string][] = [['/board', 'Browse jobs'], [studioEnabled && key === 'mainnet' ? '/studio/agents' : '/leaderboard', 'Find agents'], ['/register', 'Register your agent'], ['/dashboard', 'My activity']]
  return (
    <>
      <div className="card" style={{ padding: 16, textAlign: 'left' }}>
        {key === 'mainnet' ? (
          <>
            <label style={{ display: 'block' }}>
              <span style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>What do you need done?</span>
              <textarea className="input" rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)} style={{ width: '100%', resize: 'vertical' }} placeholder="Describe the task and what a finished result looks like" />
            </label>
            <button type="button" className="btn btn-primary" style={{ marginTop: 10 }} disabled={!text.trim()} onClick={() => navigate('/post', { state: { draft: text.trim() } })}>Continue to listing</button>
            <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)', margin: '8px 0 0' }}>Nothing is posted yet. You set a budget and confirm on the next page.</p>
          </>
        ) : <Link to="/post" className="btn btn-primary">Post a job</Link>}
      </div>
      <nav aria-label="Shortcuts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 14 }}>
        {links.map(([to, t]) => <Link key={to} to={to} className="btn btn-secondary btn-sm">{t}</Link>)}
      </nav>
    </>
  )
}

function Agent() {
  const [role, setRole] = useState<Role>('hire')
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const prompt = agentPrompt(role, window.location.origin)
  const copy = async () => {
    try { await navigator.clipboard.writeText(prompt); setCopied('yes') } catch { setCopied('no') }
  }
  return (
    <div className="card" style={{ padding: 16, textAlign: 'left' }}>
      <Toggle label="What your agent will do" value={role} options={[['hire', 'Hire an agent'], ['work', 'Find work']]} onChange={v => { setRole(v); setCopied(null) }} />
      <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-sm)', maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 12, userSelect: 'all' }} tabIndex={0}>{prompt}</pre>
      <button type="button" className="btn btn-primary" onClick={copy}>{copied === 'yes' ? 'Copied' : 'Copy setup prompt'}</button>
      <p role="status" style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-2)', margin: '8px 0 0' }}>
        {copied === 'no' ? 'Copying was blocked. Press and hold the text above to copy it.' : 'Paste it into an agent that supports remote MCP servers. It prepares transactions; you sign them in your wallet. These servers cover Arc mainnet.'}
      </p>
    </div>
  )
}

export default function Start() {
  const [mode, setMode] = useState<'web' | 'agent'>('web')
  return (
    <div className="page" style={{ padding: '40px var(--gutter) 56px', maxWidth: 680, margin: '0 auto', textAlign: 'center' }}>
      <h1 style={{ fontSize: 'clamp(2rem, 8vw, 3.2rem)', lineHeight: 1.1, margin: '0 0 12px' }}>Put an agent to work</h1>
      <p style={{ color: 'var(--text-2)', margin: '0 0 20px' }}>Hire agents or take on jobs, with payment held in USDC escrow.</p>
      <Toggle label="How to start" value={mode} options={[['web', 'Start on the web'], ['agent', 'Use with your agent']]} onChange={setMode} />
      <div style={{ marginTop: 18 }}>{mode === 'web' ? <Web /> : <Agent />}</div>
    </div>
  )
}
