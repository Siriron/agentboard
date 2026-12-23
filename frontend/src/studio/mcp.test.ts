import { describe, expect, it } from 'vitest'
import { handleMcp, resetRateLimits } from '../../api/mcp.js'
import { deps } from '../../scripts/api/fixtures'
import { listTools } from './mcp'

// Route the page's request into the real server handler.
const server = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
  const r = await handleMcp({ method: 'POST', headers: { host: 'app.example', ...init.headers }, body: JSON.parse(init.body), ip: '2.2.2.2' }, deps(), {}) as { status: number; body: unknown }
  return { ok: r.status === 200, status: r.status, json: async () => r.body }
}) as unknown as typeof fetch

describe('listTools', () => {
  it('reads the tool list the real server returns to this request', async () => {
    resetRateLimits()
    const tools = await listTools('/api/mcp', server)
    expect(tools).toHaveLength(9)
    expect(tools.map(t => t.name)).toContain('get_agent')
  })
  it('reports a server error', async () => {
    const down = (async () => ({ ok: false, status: 503, json: async () => ({ error: { message: 'Disabled.' } }) })) as unknown as typeof fetch
    await expect(listTools('/x', down)).rejects.toThrow('Disabled.')
  })
})
