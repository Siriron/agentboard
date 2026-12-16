// Shared MCP protocol layer: transport rules, version negotiation for the stateless 2026-07-28 revision and the handshake revisions.
// Each server supplies its own tools; this file knows nothing about AgentBoard.
const MODERN = ['2026-07-28']
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'
const MAX_BODY = 32_000

const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } })
const reply = (status, body, extra = {}) => ({ status, body, headers: extra })

/** Same host, or an origin listed in MCP_ALLOWED_ORIGINS ("*" allows any). Requests without an Origin header (non-browser clients) pass. */
export function originAllowed(headers, env = process.env) {
  const origin = headers.origin
  if (!origin) return true
  const list = String(env.MCP_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  if (list.includes('*') || list.includes(origin)) return true
  try { return new URL(origin).host === headers.host } catch { return false }
}

// Best-effort per-instance limiter. It does not span instances; edge protection and the snapshot cache are the real backstop.
const buckets = new Map()
export function rateLimited(key, nowMs = Date.now(), limit = 60, windowMs = 60_000) {
  const b = buckets.get(key)
  if (!b || nowMs - b.start >= windowMs) {
    if (buckets.size > 5000) for (const [k, v] of buckets) if (nowMs - v.start >= windowMs) buckets.delete(k)
    buckets.set(key, { start: nowMs, n: 1 })
    return false
  }
  b.n += 1
  return b.n > limit
}
export const resetRateLimits = () => buckets.clear()

const decodeName = v => {
  const m = /^=\?base64\?(.*)\?=$/.exec(v)
  if (!m) return v
  try { return Buffer.from(m[1], 'base64').toString('utf8') } catch { return null }
}

function toolResult(modern, payload, isError = false, serverInfo) {
  const text = JSON.stringify(payload, null, 2)
  const out = { content: [{ type: 'text', text }], ...(isError ? { isError: true } : { structuredContent: payload }) }
  return modern ? { resultType: 'complete', ...out, _meta: { [META_SERVER]: serverInfo } } : out
}


/** cfg: { serverInfo, instructions, tools, run(name, args, deps), isToolError(err), bucket, limitPerMin } */
export function createMcp(cfg) {
  async function runTool(name, args, deps, modern) {
      if (!cfg.tools.some(t => t.name === name)) return { error: { code: -32602, message: `Unknown tool: ${name}` } }
      try {
        return { result: toolResult(modern, await cfg.run(name, args ?? {}, deps), false, cfg.serverInfo) }
      } catch (err) {
        if (cfg.isToolError(err) || err?.name === 'Unavailable') return { result: toolResult(modern, { error: err.message }, true, cfg.serverInfo) }
        console.error('mcp tool failed', name, err?.message)
        return { result: toolResult(modern, { error: 'The tool failed unexpectedly. Try again shortly.' }, true, cfg.serverInfo) }
      }
    }
  
  /**
   * Handle one HTTP request. `req` = { method, headers (lower-case keys), body, ip }.
   * `deps` = { snap, now, live } as the tools expect. Returns { status, body, headers }.
   */
  async function handle(req, deps, env = process.env) {
    const cors = {}
    if (req.headers.origin && originAllowed(req.headers, env)) {
      cors['Access-Control-Allow-Origin'] = req.headers.origin
      cors.Vary = 'Origin'
    }
    const done = (status, body, extra) => reply(status, body, { ...cors, ...extra })
  
    if (!originAllowed(req.headers, env)) return reply(403, rpcError(null, -32000, 'Origin not allowed'))
    if (req.method === 'OPTIONS') {
      return done(204, null, { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id', 'Access-Control-Max-Age': '600' })
    }
    if (req.method !== 'POST') return done(405, rpcError(null, -32600, 'Use POST.'), { Allow: 'POST, OPTIONS' })
    if (rateLimited(`${cfg.bucket}:${req.ip || 'unknown'}`, Date.now(), cfg.limitPerMin)) return done(429, rpcError(null, -32029, 'Too many requests. Try again in a minute.'), { 'Retry-After': '60' })
  
    let msg = req.body
    if (typeof msg === 'string') { try { msg = JSON.parse(msg) } catch { return done(400, rpcError(null, -32700, 'Invalid JSON.')) } }
    if (msg === undefined || msg === null) return done(400, rpcError(null, -32700, 'Empty body.'))
    if (JSON.stringify(msg).length > MAX_BODY) return done(413, rpcError(null, -32600, 'Request too large.'))
    if (Array.isArray(msg)) return done(400, rpcError(null, -32600, 'Batch requests are not supported. Send one message per request.'))
    if (typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return done(400, rpcError(null, -32600, 'Not a JSON-RPC 2.0 request.'))
  
    const hasId = msg.id !== undefined && msg.id !== null
    const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {}
    if (!hasId) return done(202, null) // notifications are accepted and need no reply
  
    const headerVersion = req.headers['mcp-protocol-version']
    const metaVersion = params._meta?.[META_VERSION]
    const modern = metaVersion !== undefined || (headerVersion !== undefined && !LEGACY.includes(headerVersion) && headerVersion >= '2026-07-28')
  
    if (modern) {
      if (typeof metaVersion !== 'string' || headerVersion === undefined) return done(400, rpcError(msg.id, -32020, 'Header mismatch: MCP-Protocol-Version header and _meta protocol version are both required.'))
      if (headerVersion !== metaVersion) return done(400, rpcError(msg.id, -32020, `Header mismatch: MCP-Protocol-Version '${headerVersion}' does not match _meta '${metaVersion}'.`))
      if (!MODERN.includes(metaVersion)) return done(400, rpcError(msg.id, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY.slice(0, 1)], requested: metaVersion }))
      if (req.headers['mcp-method'] !== msg.method) return done(400, rpcError(msg.id, -32020, 'Header mismatch: Mcp-Method is missing or does not match the request method.'))
      if (msg.method === 'tools/call') {
        const named = req.headers['mcp-name'] === undefined ? undefined : decodeName(req.headers['mcp-name'])
        if (named !== params.name) return done(400, rpcError(msg.id, -32020, 'Header mismatch: Mcp-Name is missing or does not match the tool name.'))
      }
      switch (msg.method) {
        case 'server/discover':
          return done(200, { jsonrpc: '2.0', id: msg.id, result: { resultType: 'complete', supportedVersions: MODERN, capabilities: { tools: {} }, serverInfo: cfg.serverInfo, instructions: cfg.instructions, ttlMs: 3_600_000, cacheScope: 'public', _meta: { [META_SERVER]: cfg.serverInfo } } })
        case 'tools/list':
          return done(200, { jsonrpc: '2.0', id: msg.id, result: { resultType: 'complete', tools: cfg.tools, _meta: { [META_SERVER]: cfg.serverInfo } } })
        case 'tools/call': {
          const r = await runTool(params.name, params.arguments, deps, true)
          return done(200, r.error ? { jsonrpc: '2.0', id: msg.id, error: r.error } : { jsonrpc: '2.0', id: msg.id, result: r.result })
        }
        default:
          return done(404, rpcError(msg.id, -32601, `Method not found: ${msg.method}`))
      }
    }
  
    // Handshake-based revisions. No session is created, so clients that skip `initialize` are served too.
    if (headerVersion !== undefined && !LEGACY.includes(headerVersion)) return done(400, rpcError(msg.id, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: headerVersion }))
    switch (msg.method) {
      case 'initialize': {
        const asked = params.protocolVersion
        return done(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: { listChanged: false } }, serverInfo: cfg.serverInfo, instructions: cfg.instructions } })
      }
      case 'ping': return done(200, { jsonrpc: '2.0', id: msg.id, result: {} })
      case 'tools/list': return done(200, { jsonrpc: '2.0', id: msg.id, result: { tools: cfg.tools } })
      case 'tools/call': {
        const r = await runTool(params.name, params.arguments, deps, false)
        return done(200, r.error ? { jsonrpc: '2.0', id: msg.id, error: r.error } : { jsonrpc: '2.0', id: msg.id, result: r.result })
      }
      default:
        return done(200, rpcError(msg.id, -32601, `Method not found: ${msg.method}`))
    }
  }
  return { handle }
}
