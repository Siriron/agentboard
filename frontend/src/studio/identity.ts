// ERC-8004 identity data published by scripts/indexer/identity.mjs. Validated like every other snapshot.
export type Identities = { behind: boolean; registry: string; wallets: Record<string, { n: number; ids: string[] }> }

export const isIdentities = (v: unknown): v is Identities => {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  if (typeof o.behind !== 'boolean' || typeof o.registry !== 'string' || typeof o.wallets !== 'object' || o.wallets === null) return false
  return Object.values(o.wallets).every(r => {
    const row = r as { n?: unknown; ids?: unknown } | null
    return !!row && typeof row.n === 'number' && Array.isArray(row.ids) && row.ids.every(i => typeof i === 'string' && /^\d{1,78}$/.test(i))
  })
}

/** Null while the scan is still catching up (a partial file must not be read as a full answer) or when unknown. */
export function identityFor(data: Identities | undefined, address: string): { n: number; ids: string[] } | null {
  if (!data || data.behind) return null
  const row = data.wallets[address.toLowerCase()]
  return row && row.ids.length > 0 ? row : null
}
