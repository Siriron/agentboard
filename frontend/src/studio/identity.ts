// ERC-8004 identity data published by scripts/indexer/identity.mjs. Validated like every other snapshot.
export type Identities = { lastBlock?: string; lastError?: string; behind: boolean; registry: string; wallets: Record<string, { ids: string[]; more?: boolean }> }

export const isIdentities = (v: unknown): v is Identities => {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  if (typeof o.behind !== 'boolean' || typeof o.registry !== 'string' || typeof o.wallets !== 'object' || o.wallets === null) return false
  return Object.values(o.wallets).every(r => {
    const row = r as { ids?: unknown } | null
    return !!row && Array.isArray(row.ids) && row.ids.every(i => typeof i === 'string' && /^\d{1,78}$/.test(i))
  })
}

/** Ids found so far. Absence is never shown as "no identity", so a scan still in progress cannot mislead. */
export function identityFor(data: Identities | undefined, address: string): { ids: string[]; more?: boolean } | null {
  const row = data?.wallets[address.toLowerCase()]
  return row && row.ids.length > 0 ? row : null
}
