import { describe, expect, it } from 'vitest'
import { checkFileHash, hashBytes, MAX_CHECK_BYTES } from './hashing'

const file = (bytes: Uint8Array, size = bytes.length) => ({ size, arrayBuffer: async () => bytes.buffer.slice(0) }) as unknown as File

describe('checkFileHash', () => {
  const bytes = new TextEncoder().encode('delivered work')
  it('matches the committed hash regardless of hex case', async () => {
    expect(await checkFileHash(file(bytes), hashBytes(bytes).toUpperCase().replace('0X', '0x'))).toBe('match')
  })
  it('reports a different file', async () => {
    expect(await checkFileHash(file(new TextEncoder().encode('other')), hashBytes(bytes))).toBe('mismatch')
  })
  it('refuses oversized files and reports unreadable ones', async () => {
    expect(await checkFileHash(file(bytes, MAX_CHECK_BYTES + 1), hashBytes(bytes))).toBe('too-large')
    const bad = { size: 1, arrayBuffer: async () => { throw new Error('x') } } as unknown as File
    expect(await checkFileHash(bad, hashBytes(bytes))).toBe('unreadable')
  })
})
