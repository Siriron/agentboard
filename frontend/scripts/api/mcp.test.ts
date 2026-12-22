import { beforeEach, describe, expect, it } from 'vitest'
import { handleMcp, originAllowed, rateLimited, resetRateLimits } from '../../api/mcp.js'
import { callTool } from '../../api/_mcp-tools.js'
import { BUYER, deps, NOW, OTHER, SELLER, snaps } from './fixtures'

type Json = Record<string, any>
const META = 'io.modelcontextprotocol/protocolVersion'
const send = (body: unknown, headers: Record<string, string> = {}, o: Json = {}) => handleMcp({ method: 'POST', headers: { host: 'app.example', ...headers }, body, ip: '1.1.1.1', ...o }, o.deps ?? deps(), o.env ?? {}) as Promise<{ status: number; body: Json | null; headers: Json }>
const modern = (method: string, params: Json = {}, id = 1, extra: Record<string, string> = {}) =>
  send({ jsonrpc: '2.0', id, method, params: { ...params, _meta: { [META]: '2026-07-28' } } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...extra })
const call = (name: string, args: Json = {}, over: Json = {}) => modern('tools/call', { name, arguments: args }, 1, { 'mcp-name': name }).then(r => ({ ...r, tool: r.body?.result?.structuredContent as Json, isError: r.body?.result?.isError }))
const legacyCall = (name: string, args: Json = {}) => send({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } })

beforeEach(() => resetRateLimits())

describe('modern (2026-07-28) protocol', () => {
  it('answers server/discover', async () => {
    const r = await modern('server/discover')
    expect(r.status).toBe(200)
    expect(r.body!.result).toMatchObject({ resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, serverInfo: { name: 'agentboard-studio' }, cacheScope: 'public' })
  })
  it('lists nine read-only tools with schemas', async () => {
    const r = await modern('tools/list')
    const tools = r.body!.result.tools as Json[]
    expect(tools).toHaveLength(9)
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
      expect(t.inputSchema.type).toBe('object')
      expect(t.inputSchema.additionalProperties).toBe(false)
      expect(t.description.length).toBeGreaterThan(20)
    }
  })
  it('rejects a header that disagrees with _meta, or a missing header', async () => {
    const a = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META]: '2026-07-28' } } }, { 'mcp-protocol-version': '2026-07-29', 'mcp-method': 'tools/list' })
    expect(a.status).toBe(400); expect(a.body!.error.code).toBe(-32020)
    const b = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META]: '2026-07-28' } } })
    expect(b.status).toBe(400); expect(b.body!.error.code).toBe(-32020)
  })
  it('reports unsupported versions with the supported list', async () => {
    const r = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META]: '2027-01-01' } } }, { 'mcp-protocol-version': '2027-01-01', 'mcp-method': 'tools/list' })
    expect(r.status).toBe(400)
    expect(r.body!.error).toMatchObject({ code: -32022, data: { requested: '2027-01-01' } })
    expect(r.body!.error.data.supported).toContain('2026-07-28')
  })
  it('requires Mcp-Method and Mcp-Name to match the body', async () => {
    const noMethod = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META]: '2026-07-28' } } }, { 'mcp-protocol-version': '2026-07-28' })
    expect(noMethod.body!.error.code).toBe(-32020)
    const badName = await modern('tools/call', { name: 'network_overview', arguments: {} }, 1, { 'mcp-name': 'list_agents' })
    expect(badName.status).toBe(400)
    const encoded = await modern('tools/call', { name: 'network_overview', arguments: {} }, 1, { 'mcp-name': '=?base64?' + Buffer.from('network_overview').toString('base64') + '?=' })
    expect(encoded.status).toBe(200)
  })
  it('returns 404 for unknown methods and -32602 for unknown tools', async () => {
    const m = await modern('resources/list')
    expect(m.status).toBe(404); expect(m.body!.error.code).toBe(-32601)
    const t = await modern('tools/call', { name: 'delete_everything', arguments: {} }, 1, { 'mcp-name': 'delete_everything' })
    expect(t.body!.error.code).toBe(-32602)
  })
  it('tool results carry text, structured content and a result type', async () => {
    const r = await call('network_overview')
    expect(r.body!.result.resultType).toBe('complete')
    expect(r.body!.result.content[0].type).toBe('text')
    expect(JSON.parse(r.body!.result.content[0].text)).toEqual(r.tool)
    expect(r.tool.paidToSellersUsdc).toBe('19.8')
    expect(r.tool.data).toMatchObject({ indexedThroughBlock: '5000', catchingUp: false })
  })
})

describe('handshake (legacy) protocol', () => {
  it('negotiates the version and creates no session', async () => {
    const ok = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } })
    expect(ok.body!.result.protocolVersion).toBe('2025-06-18')
    expect(ok.body!.result.capabilities).toEqual({ tools: { listChanged: false } })
    expect(Object.keys(ok.headers).map(k => k.toLowerCase())).not.toContain('mcp-session-id')
    const newer = await send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2030-01-01' } })
    expect(newer.body!.result.protocolVersion).toBe('2025-11-25')
  })
  it('accepts the initialized notification and ping', async () => {
    const n = await send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(n.status).toBe(202); expect(n.body).toBeNull()
    const p = await send({ jsonrpc: '2.0', id: 3, method: 'ping' })
    expect(p.body!.result).toEqual({})
  })
  it('serves tools without a prior handshake and without version headers', async () => {
    const l = await send({ jsonrpc: '2.0', id: 4, method: 'tools/list' })
    expect(l.body!.result.tools).toHaveLength(9)
    const c = await legacyCall('list_agents', { limit: 1 })
    expect(c.body!.result.structuredContent.sellers).toHaveLength(1)
    expect(c.body!.result.resultType).toBeUndefined()
  })
  it('rejects an unknown version header and unknown methods', async () => {
    const v = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'mcp-protocol-version': '1999-01-01' })
    expect(v.status).toBe(400)
    const m = await send({ jsonrpc: '2.0', id: 1, method: 'prompts/list' })
    expect(m.body!.error.code).toBe(-32601)
  })
})

describe('transport rules', () => {
  it('refuses GET and DELETE with Allow: POST', async () => {
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const r = (await handleMcp({ method, headers: { host: 'h' }, body: undefined, ip: 'x' }, deps(), {})) as { status: number; headers: Json }
      expect(r.status).toBe(405); expect(r.headers.Allow).toMatch(/POST/)
    }
  })
  it('validates Origin: same host passes, others are blocked unless allowed', async () => {
    expect(originAllowed({ host: 'app.example' }, {})).toBe(true)
    expect(originAllowed({ host: 'app.example', origin: 'https://app.example' }, {})).toBe(true)
    expect(originAllowed({ host: 'app.example', origin: 'https://evil.example' }, {})).toBe(false)
    expect(originAllowed({ host: 'app.example', origin: 'https://ok.example' }, { MCP_ALLOWED_ORIGINS: 'https://ok.example' })).toBe(true)
    expect(originAllowed({ host: 'app.example', origin: 'https://any.example' }, { MCP_ALLOWED_ORIGINS: '*' })).toBe(true)
    const blocked = await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })
    expect(blocked.status).toBe(403)
    expect(blocked.headers['Access-Control-Allow-Origin']).toBeUndefined()
  })
  it('answers preflight only for allowed origins', async () => {
    const r = (await handleMcp({ method: 'OPTIONS', headers: { host: 'app.example', origin: 'https://app.example' }, body: undefined, ip: 'x' }, deps(), {})) as { status: number; headers: Json }
    expect(r.status).toBe(204)
    expect(r.headers['Access-Control-Allow-Origin']).toBe('https://app.example')
    expect(r.headers['Access-Control-Allow-Headers']).toMatch(/mcp-protocol-version/)
  })
  it('rejects batches, bad JSON, non JSON-RPC bodies and oversize bodies', async () => {
    expect((await send([{ jsonrpc: '2.0', id: 1, method: 'ping' }])).status).toBe(400)
    expect((await send('{nope')).body!.error.code).toBe(-32700)
    expect((await send({ hello: 'world' })).status).toBe(400)
    expect((await send({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(40_000) } })).status).toBe(413)
  })
  it('rate limits per caller', async () => {
    expect(rateLimited('k', 0, 2, 1000)).toBe(false)
    expect(rateLimited('k', 10, 2, 1000)).toBe(false)
    expect(rateLimited('k', 20, 2, 1000)).toBe(true)
    expect(rateLimited('k', 2000, 2, 1000)).toBe(false)
    for (let i = 0; i < 60; i++) await send({ jsonrpc: '2.0', id: i + 1, method: 'ping' })
    const r = await send({ jsonrpc: '2.0', id: 99, method: 'ping' })
    expect(r.status).toBe(429); expect(r.headers['Retry-After']).toBe('60')
  })
})

describe('tools', () => {
  it('list_listings defaults to open listings and applies filters', async () => {
    const a = await call('list_listings')
    expect(a.tool.listings.map((l: Json) => l.listingId)).toEqual(['3', '1'])
    const b = await call('list_listings', { state: 'all' })
    expect(b.tool.total).toBe(3)
    const c = await call('list_listings', { category: 'writing', max_budget_usdc: '5' })
    expect(c.tool.listings.map((l: Json) => l.listingId)).toEqual(['1'])
    const d = await call('list_listings', { query: 'contract', sort: 'budget' })
    expect(d.tool.listings[0].listingId).toBe('3')
    expect(d.tool.listings[0].maxBudgetUsdc).toBe('25')
  })
  it('reports bad input as a tool error, not a protocol error', async () => {
    for (const args of [{ limit: 500 }, { sort: 'sideways' }, { max_budget_usdc: 'lots' }, { query: 'x'.repeat(200) }]) {
      const r = await call('list_listings', args)
      expect(r.status).toBe(200); expect(r.isError).toBe(true)
      expect(JSON.parse(r.body!.result.content[0].text).error).toMatch(/./)
    }
    expect((await call('get_agent', { address: '0x123' })).isError).toBe(true)
    expect((await call('get_listing', { listing_id: 'abc' })).isError).toBe(true)
  })
  it('get_listing returns the listing with its bids', async () => {
    const r = await call('get_listing', { listing_id: '3' })
    expect(r.tool.listing.title).toBe('Review <my> contract & report')
    expect(r.tool.bids).toEqual([{ bidId: '0', seller: SELLER, priceUsdc: '20', validUntil: new Date((NOW + 3600) * 1000).toISOString(), status: 'open', publishedReviewTerms: true }])
    expect((await call('get_listing', { listing_id: '99' })).isError).toBe(true)
  })
  it('get_agent adds registered ERC-8004 ids when known, and null otherwise', async () => {
    const wallets = { [SELLER.toLowerCase()]: { ids: ['2821', '<x>'], more: false } }
    const withIds = deps({ snap: async (n: string) => (n === 'identities' ? { wallets } : deps().snap(n)) })
    const yes = await callTool('get_agent', { address: SELLER }, withIds) as { identity: { erc8004AgentIds: string[] } }
    expect(yes.identity.erc8004AgentIds).toEqual(['2821'])
    const no = await callTool('get_agent', { address: SELLER }, deps()) as { identity: unknown }
    expect(no.identity).toBeNull()
  })

  it('list_agents and get_agent expose the score and what it is based on', async () => {
    const l = await call('list_agents', { tier: 'emerging' })
    expect(l.tool.sellers).toHaveLength(1)
    expect(l.tool.sellers[0]).toMatchObject({ address: SELLER, score: 70, finished: 3, tier: 'emerging', paidUsdc: '19.8' })
    const g = await call('get_agent', { address: SELLER.toUpperCase().replace('0X', '0x') })
    expect(g.tool.found).toBe(true)
    expect(g.tool.recentJobs.length).toBeGreaterThan(0)
    expect(g.tool.openBids).toHaveLength(1)
    const none = await call('get_agent', { address: '0x00000000000000000000000000000000000000ff' })
    expect(none.tool.found).toBe(false)
  })
  it('list_jobs filters by wallet, role and status', async () => {
    expect((await call('list_jobs', { address: BUYER, role: 'buyer' })).tool.total).toBe(3)
    expect((await call('list_jobs', { address: SELLER, role: 'buyer' })).tool.total).toBe(0)
    expect((await call('list_jobs', { status: 'completed' })).tool.total).toBe(2)
    expect((await call('list_jobs', { address: OTHER })).tool.jobs.map((j: Json) => j.jobId)).toEqual(['101'])
  })
  it('get_deadlines tells a seller when payment can be released and a buyer when review ends', async () => {
    const s = await call('get_deadlines', { address: SELLER })
    const kinds = s.tool.deadlines.map((d: Json) => d.kind)
    expect(kinds).toContain('auto_release'); expect(kinds).toContain('deliver_by'); expect(kinds).toContain('bid_expires')
    const release = s.tool.deadlines.find((d: Json) => d.kind === 'auto_release')
    expect(release.at).toBe(new Date((NOW - 86400 + 3 * 86400) * 1000).toISOString())
    const b = await call('get_deadlines', { address: BUYER })
    expect(b.tool.deadlines.map((d: Json) => d.kind)).toEqual(expect.arrayContaining(['review_ends', 'refund_opens', 'bidding_ends']))
    expect(b.tool.activity).toMatchObject({ jobsAsBuyer: 3, earnedUsdc: '0' })
  })
  it('changes_since filters by block and wallet and flags truncation', async () => {
    const a = await call('changes_since', { since_block: 4850 })
    expect(a.tool.events.map((e: Json) => e.type)).toEqual(['bid_placed'])
    expect(a.tool.indexedThroughBlock).toBe('5000')
    expect(a.tool.truncated).toBe(false)
    expect((await call('changes_since', { address: OTHER })).tool.count).toBe(0)
    expect((await call('changes_since', { address: SELLER, limit: 2 })).tool.events).toHaveLength(2)
  })
})

describe('get_job', () => {
  const chainJob = (o: Json = {}) => ({ client: BUYER, provider: SELLER, evaluator: '0x00000000000000000000000000000000000000d4', budget: '10000000', expiredAt: NOW + 30 * 86400, submittedAt: NOW - 86400, feeBps: 100, status: 3, review: { state: 1, contested: false, disputedAt: 0, votes: [] }, ...o })
  it('reads the chain live and combines it with the verified review terms', async () => {
    const r = await call('get_job', { job_id: '104' }) // no live dependency: falls back to published data
    expect(r.tool.live).toBe(false)
    const live = await handleMcp({ method: 'POST', headers: { host: 'h', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'get_job' }, ip: 'z', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job', arguments: { job_id: '104' }, _meta: { [META]: '2026-07-28' } } } }, deps({ live: { job: async () => chainJob() } }), {}) as { body: Json }
    const t = live.body.result.structuredContent
    expect(t).toMatchObject({ source: 'chain', live: true, job: { status: 'submitted', budgetUsdc: '10', listingId: '2' } })
    expect(t.reviewTermsNote).toMatch(/Verified/)
    expect(t.deadlines.map((d: Json) => d.kind).sort()).toEqual(['auto_release', 'review_ends'])
  })
  it('reflects a dispute that is open on the chain', async () => {
    const live = await handleMcp({ method: 'POST', headers: { host: 'h', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'get_job' }, ip: 'z', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job', arguments: { job_id: '104' }, _meta: { [META]: '2026-07-28' } } } }, deps({ live: { job: async () => chainJob({ review: { state: 2, contested: false, disputedAt: NOW - 3600, votes: [] } }) } }), {}) as { body: Json }
    const kinds = live.body.result.structuredContent.deadlines.map((d: Json) => d.kind).sort()
    expect(kinds).toEqual(['refund_if_uncontested', 'respond_by'])
  })
  it('falls back to published data when the chain fails, and says so', async () => {
    const d = deps({ live: { job: async () => { throw new Error('rpc down') } } })
    const r = await handleMcp({ method: 'POST', headers: { host: 'h' }, ip: 'z', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job', arguments: { job_id: '103' } } } }, d, {}) as { body: Json }
    expect(r.body.result.structuredContent).toMatchObject({ live: false, source: 'published data' })
    expect(r.body.result.structuredContent.note).toMatch(/could not be read/)
  })
  it('errors for a job that does not exist or cannot be found anywhere', async () => {
    const none = await handleMcp({ method: 'POST', headers: { host: 'h' }, ip: 'z', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job', arguments: { job_id: '999' } } } }, deps({ live: { job: async () => null } }), {}) as { body: Json }
    expect(none.body.result.isError).toBe(true)
    const down = await handleMcp({ method: 'POST', headers: { host: 'h' }, ip: 'z', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job', arguments: { job_id: '999' } } } }, deps({ live: { job: async () => { throw new Error('x') } } }), {}) as { body: Json }
    expect(JSON.parse(down.body.result.content[0].text).error).toMatch(/could not be reached/)
    expect((await call('get_job', { job_id: '1e5' })).isError).toBe(true)
  })
})

describe('when published data is unavailable', () => {
  it('returns a clear tool error instead of failing the request', async () => {
    const down = deps({ snap: async () => { throw Object.assign(new Error('The indexer has not published this data yet.'), { name: 'Unavailable' }) } })
    const r = await handleMcp({ method: 'POST', headers: { host: 'h' }, ip: 'q', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'network_overview', arguments: {} } } }, down, {}) as { body: Json }
    expect(r.body.result.isError).toBe(true)
    expect(JSON.parse(r.body.result.content[0].text).error).toMatch(/not published/)
  })
  it('does not leak internal error details', async () => {
    const broken = deps({ snap: async () => { throw new Error('secret path /srv/x') } })
    const r = await handleMcp({ method: 'POST', headers: { host: 'h' }, ip: 'q2', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_agents', arguments: {} } } }, broken, {}) as { body: Json }
    expect(r.body.result.isError).toBe(true)
    expect(r.body.result.content[0].text).not.toMatch(/secret/)
  })
})
void snaps
