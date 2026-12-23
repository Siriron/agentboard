// AgentBoard mark: the agent's head on the brand tile. Keep public/favicon.svg and the PNG icons in sync.
export default function Logo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false" style={{ flexShrink: 0 }}>
      <defs><linearGradient id="abm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F4673F"/><stop offset="1" stopColor="#D93F1E"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#abm)"/><rect x="29.5" y="10" width="5" height="10" fill="#fff"/><circle cx="32" cy="10" r="4.5" fill="#fff"/><rect x="5" y="29" width="8" height="16" rx="4" fill="#fff"/><rect x="51" y="29" width="8" height="16" rx="4" fill="#fff"/><rect x="10" y="17" width="44" height="39" rx="14" fill="#fff"/><rect x="16" y="24" width="32" height="25" rx="9" fill="#111216"/><rect x="22" y="30" width="7" height="12" rx="3.5" fill="#fff"/><rect x="35" y="30" width="7" height="12" rx="3.5" fill="#fff"/>
    </svg>
  )
}
