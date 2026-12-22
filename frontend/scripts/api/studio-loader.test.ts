import { beforeEach, describe, expect, it } from 'vitest'
import { clearSnapshotCache, isAddress, isDecimalId, iso, loadSnapshot, usdc } from '../../api/_studio.js'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
beforeEach(() => clearSnapshotCache())

describe('snapshot loader', () => {
  it('caches within the ttl and refetches after it', async () => {
    let calls = 0
    const f = (async () => { calls += 1; return ok({ schema: 1, items: [calls] }) }) as unknown as typeof fetch
    let t = 0
    const opts = { fetchImpl: f, ttlMs: 1000, nowMs: () => t }
    expect((await loadSnapshot('jobs', opts)).items).toEqual([1])
    t = 500; expect((await loadSnapshot('jobs', opts)).items).toEqual([1])
    t = 1500; expect((await loadSnapshot('jobs', opts)).items).toEqual([2])
    expect(calls).toBe(2)
  })
  it('serves the last good copy when a refresh fails, and fails clearly when there is none', async () => {
    let fail = false
    const f = (async () => (fail ? { ok: false, status: 500, json: async () => ({}) } : ok({ schema: 1, items: ['x'] }))) as unknown as typeof fetch
    let t = 0
    const opts = { fetchImpl: f, ttlMs: 10, nowMs: () => t }
    await loadSnapshot('agents', opts)
    fail = true; t = 100
    expect((await loadSnapshot('agents', opts)).items).toEqual(['x'])
    clearSnapshotCache()
    await expect(loadSnapshot('agents', opts)).rejects.toMatchObject({ name: 'Unavailable' })
  })
  it('rejects bodies with the wrong schema or shape, and unknown names', async () => {
    const bad = (body: unknown) => ({ fetchImpl: (async () => ok(body)) as unknown as typeof fetch })
    await expect(loadSnapshot('jobs', bad({ schema: 2, items: [] }))).rejects.toMatchObject({ name: 'Unavailable' })
    await expect(loadSnapshot('jobs', bad({ schema: 1, items: 'x' }))).rejects.toMatchObject({ name: 'Unavailable' })
    await expect(loadSnapshot('overview', bad({ schema: 1, jobs: 0 }))).resolves.toMatchObject({ jobs: 0 })
    await expect(loadSnapshot('../secrets', bad({}))).rejects.toThrow(/unknown snapshot/)
  })
  it('says when the indexer has not published yet', async () => {
    const f = (async () => ({ ok: false, status: 404, json: async () => ({}) })) as unknown as typeof fetch
    await expect(loadSnapshot('meta', { fetchImpl: f })).rejects.toThrow(/not published/)
  })
})

describe('helpers', () => {
  it('formats USDC base units without losing precision', () => {
    expect(usdc('9900')).toBe('0.0099'); expect(usdc('1000000')).toBe('1'); expect(usdc('12500000')).toBe('12.5')
    expect(usdc('123456789012345678')).toBe('123456789012.345678'); expect(usdc('nope')).toBe('0'); expect(usdc(null)).toBe('0')
  })
  it('validates addresses and ids strictly', () => {
    expect(isAddress('0x' + 'a'.repeat(40))).toBe(true)
    for (const v of ['0x' + 'a'.repeat(39), '0x' + 'g'.repeat(40), 'a'.repeat(42), 5, null]) expect(isAddress(v)).toBe(false)
    expect(isDecimalId('123')).toBe(true); expect(isDecimalId('12a')).toBe(false); expect(isDecimalId('1'.repeat(79))).toBe(false)
    expect(iso(0)).toBeNull(); expect(iso(1_800_000_000)).toBe('2027-01-15T08:00:00.000Z')
  })
})

describe('identities snapshot', () => {
  it('loads the wallet map (no schema or items) and rejects other shapes', async () => {
    const serve = (body: unknown) => ({ fetchImpl: (async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch })
    clearSnapshotCache()
    expect((await loadSnapshot('identities', serve({ wallets: {} }))).wallets).toEqual({})
    clearSnapshotCache()
    await expect(loadSnapshot('identities', serve({ wallets: [] }))).rejects.toThrow(/unexpected format/)
    clearSnapshotCache()
  })
})
