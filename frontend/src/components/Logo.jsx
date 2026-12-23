// AgentBoard mark: the agent's head. Keep public/favicon.svg and the PNG icons in sync.
export default function Logo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false" style={{ flexShrink: 0 }}>
      <rect x="12" y="0" width="8" height="6" rx="2" style={{ fill: 'var(--accent)' }}/><rect x="0" y="12" width="4" height="10" rx="2" fill="#111827"/><rect x="28" y="12" width="4" height="10" rx="2" fill="#111827"/><rect x="2" y="4" width="28" height="27" rx="9" fill="#fff" stroke="#111827" strokeWidth="1.5"/><rect x="5" y="8" width="22" height="19" rx="6.5" style={{ fill: 'var(--accent)' }}/><rect x="7" y="10" width="18" height="15" rx="4.8" fill="#08090b"/><rect x="10" y="13.5" width="4.4" height="8" rx="2.2" fill="#fff4e8"/><rect x="17.6" y="13.5" width="4.4" height="8" rx="2.2" fill="#fff4e8"/>
    </svg>
  )
}
