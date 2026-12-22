import { describe, expect, it } from 'vitest'
import { identityFor, isIdentities } from './identity'

const A = '0x00000000000000000000000000000000000000A1'
const good = { behind: false, registry: '0xr', wallets: { [A.toLowerCase()]: { n: 1, ids: ['2821'] } } }

describe('identities snapshot', () => {
  it('accepts a valid file and rejects malformed ones', () => {
    expect(isIdentities(good)).toBe(true)
    expect(isIdentities(null)).toBe(false)
    expect(isIdentities({ ...good, behind: 'no' })).toBe(false)
    expect(isIdentities({ ...good, wallets: { x: { n: 1, ids: ['<script>'] } } })).toBe(false)
  })
  it('matches wallets case-insensitively', () => { expect(identityFor(good, A)).toEqual({ n: 1, ids: ['2821'] }) })
  it('shows nothing while catching up, when missing, or for unknown wallets', () => {
    expect(identityFor({ ...good, behind: true }, A)).toBeNull()
    expect(identityFor(undefined, A)).toBeNull()
    expect(identityFor(good, '0x00000000000000000000000000000000000000b2')).toBeNull()
  })
})
