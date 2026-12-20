import { describe, expect, it } from 'vitest'
import { studioRpcUrls, studioTransport } from '../../api/_pin-common.js'

describe('studio RPC endpoints', () => {
  it('uses only the primary endpoint when no backups are set', () => {
    expect(studioRpcUrls({})).toEqual(['https://rpc.mainnet.arc.io'])
    expect(studioRpcUrls({ ARC_MAINNET_RPC: 'https://a.example/rpc' })).toEqual(['https://a.example/rpc'])
  })
  it('appends backups in order, without duplicates, https only', () => {
    const env = { ARC_MAINNET_RPC: 'https://a.example/rpc', ARC_MAINNET_RPC_BACKUPS: ' https://b.example/rpc, http://insecure.example, https://a.example/rpc,not a url,, https://c.example/rpc ' }
    expect(studioRpcUrls(env)).toEqual(['https://a.example/rpc', 'https://b.example/rpc', 'https://c.example/rpc'])
  })
  it('builds a transport for one or several endpoints', () => {
    expect(typeof studioTransport({})).toBe('function')
    expect(typeof studioTransport({ ARC_MAINNET_RPC_BACKUPS: 'https://b.example/rpc' })).toBe('function')
  })
})
