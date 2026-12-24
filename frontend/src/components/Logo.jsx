// AgentBoard mark: the agent's head. Keep public/favicon.svg and the PNG icons in sync.
export default function Logo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false" style={{ flexShrink: 0 }}>
      <defs><linearGradient id="abO" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff8a4c"/><stop offset="1" stopColor="#f0441b"/></linearGradient><linearGradient id="abS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff"/><stop offset="1" stopColor="#dfe6f0"/></linearGradient></defs><rect x="29" y="6" width="6" height="9" fill="url(#abO)"/><circle cx="32" cy="6.5" r="6" fill="url(#abO)"/><circle cx="30" cy="4.6" r="1.8" fill="#fff" opacity=".85"/><rect x="0" y="27" width="10" height="21" rx="5" fill="url(#abO)"/><rect x="54" y="27" width="10" height="21" rx="5" fill="url(#abO)"/><rect x="6" y="13" width="52" height="49" rx="18" fill="url(#abS)" stroke="url(#abO)" strokeWidth="3"/><rect x="11.5" y="21" width="41" height="33" rx="12" fill="#0b0c10" stroke="url(#abO)" strokeWidth="3"/><path d="M17 31c0-4 3-6 7-6h8" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="2" strokeLinecap="round"/><rect x="19.5" y="30" width="9" height="16" rx="4.5" fill="#fff6ec"/><rect x="35.5" y="30" width="9" height="16" rx="4.5" fill="#fff6ec"/><circle cx="25.5" cy="34" r="1.6" fill="#ff8a4c"/><circle cx="41.5" cy="34" r="1.6" fill="#ff8a4c"/>
    </svg>
  )
}
