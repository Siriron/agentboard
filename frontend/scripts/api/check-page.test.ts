import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { handleMcpTx } from '../../api/mcp-tx.js'
import { resetRateLimits } from '../../api/mcp.js'
import { ARC_USDC } from '../../api/_tx-tools.js'

const html = readFileSync('public/mcp-check.html', 'utf8')
const js = readFileSync('public/mcp-check.js', 'utf8')
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'))
const csp: string = vercel.headers[0].headers.find((h: { key: string }) => h.key === 'Content-Security-Policy').value

describe('MCP check page', () => {
  it('works under the site\'s content security policy: one external script, no inline script', () => {
    expect(csp).toMatch(/script-src 'self'(;|$)/)
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(html).toMatch(/<script src="\/mcp-check\.js"><\/script>/)
    expect(html).not.toMatch(/\son[a-z]+=/i)
  })
  it('calls only its own origin and never writes server text as HTML', () => {
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/)
    expect(js).not.toMatch(/https?:\/\//)
    expect(js).not.toMatch(/eth_sendTransaction|eth_sign|personal_sign/)
  })
  it('is valid JavaScript and every element it uses exists in the page', () => {
    execFileSync('node', ['--check', 'public/mcp-check.js'])
    for (const id of new Set([...js.matchAll(/\$\('([a-z]+)'\)/g)].map(m => m[1]))) expect(html, id).toMatch(new RegExp(`id="${id}"`))
  })
  it('turns the tool list and prepare_info into readable lines', () => {
    expect(js).toMatch(/\$\{tools\.length\} tools/)
    expect(js).toMatch(/\$\{r\.actions\.length\} actions/)
  })
  it('sends a request the real server answers in the shape the page reads', async () => {
    resetRateLimits()
    const deps = { client: {} as never, now: () => 1_800_000_000, capBase: 100_000_000n, terms: async () => null, bidTerms: async () => null }
    const req = (method: string, params: unknown) => ({ method: 'POST', headers: { host: 'h', 'content-type': 'application/json' }, ip: 'page', body: { jsonrpc: '2.0', id: 1, method, params } })
    const info = await handleMcpTx(req('tools/call', { name: 'prepare_info', arguments: {} }), deps, {}) as { status: number; body: any }
    expect(info.status).toBe(200)
    expect(info.body.result.structuredContent.contracts.map((c: { address: string }) => c.address)).toContain(ARC_USDC)
    expect(info.body.result.structuredContent.actions.map((a: { tool: string }) => a.tool)).toEqual(expect.arrayContaining(['prepare_hire', 'prepare_cancel_open_job']))
    const list = await handleMcpTx(req('tools/list', {}), deps, {}) as { body: any }
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['prepare_hire', 'prepare_cancel_open_job']))
  })
})
