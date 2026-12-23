// Asks a deployed MCP server for its tool list, so the developer page shows what is really served.
export interface ToolInfo { name: string; description: string }

export async function listTools(path: string, fetchImpl: typeof fetch = fetch): Promise<ToolInfo[]> {
  const res = await fetchImpl(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const body = await res.json().catch(() => null) as { result?: { tools?: unknown }; error?: { message?: string } } | null
  const tools = body?.result?.tools
  if (!res.ok || !Array.isArray(tools)) throw new Error(body?.error?.message ?? `The server did not return a tool list (HTTP ${res.status}).`)
  return tools.filter((t): t is ToolInfo => typeof t?.name === 'string' && typeof t?.description === 'string')
}
