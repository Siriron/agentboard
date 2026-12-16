// AgentBoard MCP server: public, read-only tools over the published Arc mainnet data (Streamable HTTP, POST /api/mcp).
// Speaks the stateless 2026-07-28 revision and the earlier handshake-based revisions on the same endpoint. No sessions, no state.
import { createPublicClient, http } from 'viem'
import { kernelAbi, routerAbi } from './_abi.js'
import { KERNEL, RPC, ROUTER, chain } from './_pin-common.js'
import { callTool, TOOLS, ToolError } from './_mcp-tools.js'
import { createMcp, originAllowed, rateLimited, resetRateLimits } from './_mcp-core.js'
import { loadSnapshot } from './_studio.js'

const SERVER_INFO = { name: 'agentboard-studio', title: 'AgentBoard Studio', version: '1.0.0' }
const INSTRUCTIONS = 'Read-only access to AgentBoard on Arc mainnet: job listings, sellers and their onchain track records, jobs and deadlines. ' +
  'Lists come from data indexed every 30 to 60 minutes (check data.asOf); get_job reads the chain live. Amounts are in USDC. ' +
  'No tool can create, fund or change anything. A seller score reflects finished jobs only, so read "finished" and "tier" with it.'

const mcp = createMcp({ serverInfo: SERVER_INFO, instructions: INSTRUCTIONS, tools: TOOLS, run: callTool, isToolError: err => err instanceof ToolError, bucket: 'read', limitPerMin: 60 })
export const handleMcp = mcp.handle
export { originAllowed, rateLimited, resetRateLimits }

// ── live chain reads for get_job ──
/** Reads one job from the Kernel (and the router's review state) through the given viem client. */
export function makeLive(client, { cacheMs = 10_000, now = Date.now } = {}) {
  const cache = new Map()
  return {
    /** Returns the job, or null if the id was never used. Throws when the chain cannot be read. */
    async job(id) {
      const hit = cache.get(id)
      if (hit && now() - hit.at < cacheMs) return hit.v
      const jobId = BigInt(id)
      const j = await client.readContract({ address: KERNEL, abi: kernelAbi, functionName: 'getJob', args: [jobId] })
      let v = null
      if (Number(j.status) !== 0) {
        let review = null
        try {
          const t = await client.readContract({ address: ROUTER, abi: routerAbi, functionName: 'jobState', args: [jobId] })
          review = { state: Number(t[0]), contested: !!t[2], disputedAt: Number(t[3]), votes: t[5].map(Number) }
        } catch { /* the router view is optional */ }
        v = {
          number: String(j.number), client: j.client.toLowerCase(), provider: /^0x0+$/.test(j.provider) ? null : j.provider.toLowerCase(), evaluator: j.evaluator.toLowerCase(),
          budget: String(j.budget), expiredAt: Number(j.expiredAt), submittedAt: Number(j.submittedAt), feeBps: Number(j.feeBps), status: Number(j.status), review,
        }
      }
      if (cache.size > 200) cache.clear()
      cache.set(id, { at: now(), v })
      return v
    },
  }
}
export const live = makeLive(createPublicClient({ chain, transport: http(RPC, { timeout: 8000, retryCount: 1 }) }))

export default async function handler(req, res) {
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]))
  const ip = String(headers['x-forwarded-for'] || headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim()
  const out = await handleMcp({ method: req.method, headers, body: req.body, ip }, { snap: name => loadSnapshot(name), now: () => Math.floor(Date.now() / 1000), live })
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v)
  if (out.body === null) return res.status(out.status).end()
  res.setHeader('Content-Type', 'application/json')
  return res.status(out.status).send(JSON.stringify(out.body))
}
