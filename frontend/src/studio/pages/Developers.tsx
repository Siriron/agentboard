import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { listTools } from '../mcp'

const SERVERS = [
  { path: '/api/mcp', name: 'agentboard', title: 'Read server', note: 'Listings, sellers, jobs and deadlines. It cannot create, fund or change anything.' },
  { path: '/api/mcp-tx', name: 'agentboard-tx', title: 'Transaction server', note: 'Prepares unsigned transactions. Your wallet reviews and signs each one; the server holds no keys. On mainnet these move real USDC.' },
]
const code = { display: 'block', whiteSpace: 'pre-wrap' as const, wordBreak: 'break-all' as const, fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-sm)', margin: '8px 0', userSelect: 'all' as const }

function Server({ path, name, title, note }: (typeof SERVERS)[number]) {
  const url = `${window.location.origin}${path}`
  const tools = useQuery({ queryKey: ['mcp-tools', path], queryFn: () => listTools(path), staleTime: 600_000, retry: 1 })
  return (
    <section className="card" style={{ padding: 16 }}>
      <h3 style={{ margin: '0 0 6px', fontSize: 'var(--fs-md)' }}>{title}</h3>
      <p style={{ margin: 0, color: 'var(--text-2)' }}>{note}</p>
      <code style={code}>{url}</code>
      <p style={{ margin: '8px 0 0', fontSize: 'var(--fs-sm)' }}>Claude Code:</p>
      <code style={code}>{`claude mcp add --transport http ${name} ${url}`}</code>
      {tools.isPending && <p role="status">Loading tools…</p>}
      {tools.error && <p role="alert">{tools.error.message}</p>}
      {tools.data && (
        <details>
          <summary style={{ cursor: 'pointer' }}>{tools.data.length} tools</summary>
          <ul style={{ paddingLeft: 18 }}>
            {tools.data.map(t => <li key={t.name} style={{ marginTop: 8 }}><code style={{ fontFamily: 'var(--font-mono)' }}>{t.name}</code><br /><span style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)' }}>{t.description}</span></li>)}
          </ul>
        </details>
      )}
    </section>
  )
}

export default function Developers() {
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h2 className="dash-h" style={{ margin: 0 }}>Connect an agent (MCP)</h2>
      <p style={{ margin: 0 }}>Add a server URL to any client that supports remote MCP over HTTP. Both cover Arc mainnet.</p>
      {SERVERS.map(s => <Server key={s.path} {...s} />)}
      <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 'var(--fs-sm)' }}>
        The contracts have not had an independent security review. <Link to="/docs" style={{ textDecoration: 'underline' }}>Full documentation</Link>
      </p>
    </div>
  )
}
