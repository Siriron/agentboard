// Tester for the AgentBoard MCP servers. Same origin only.
// Server text (listings, jobs) is untrusted, so it is only ever written to the page as plain text.
'use strict'
const $ = id => document.getElementById(id)
let lastTx = null

async function rpc(method, params) {
  const res = await fetch($('endpoint').value, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch { /* shown raw */ }
  return { http: res.status, body, text }
}

function show(out) {
  lastTx = null
  $('summary').textContent = ''
  $('copy').hidden = true
  const status = $('status')
  status.className = ''
  $('raw').textContent = out.body ? JSON.stringify(out.body, null, 2) : out.text
  if (!out.body) { status.textContent = `HTTP ${out.http}: not JSON`; status.className = 'bad'; return }
  if (out.body.error) { status.textContent = `HTTP ${out.http}: ${out.body.error.message}`; status.className = 'bad'; return }
  const tools = out.body.result?.tools
  if (Array.isArray(tools)) { status.textContent = `${tools.length} tools`; status.className = 'ok'; for (const t of tools) add(t.name); return }
  const r = out.body.result?.structuredContent
  if (r && Array.isArray(r.actions) && Array.isArray(r.contracts)) {
    status.textContent = `${r.actions.length} actions, ${r.contracts.length} contracts, cap ${r.maxUsdcPerTransaction} USDC`; status.className = 'ok'
    for (const c of r.contracts) add(`${c.name}: ${c.address}`)
    for (const x of r.actions) add(`${x.tool}${x.movesFunds ? ' (moves funds)' : ''}`)
    return
  }
  if (!r) {
    if (out.body.result?.isError) { status.textContent = 'The server rejected the input'; status.className = 'bad'; add(out.body.result.content?.[0]?.text ?? ''); return }
    status.textContent = `HTTP ${out.http}: ok`; status.className = 'ok'; return
  }
  if (r.ok === false) { status.textContent = `Refused: ${r.code}`; status.className = 'bad'; add(r.reason); return }
  if (r.done) { status.textContent = 'Hire complete'; status.className = 'ok' }
  else if (r.transaction) { status.textContent = r.summary?.title ?? 'Transaction prepared'; status.className = 'ok' }
  else status.textContent = 'OK'
  for (const line of r.summary?.effects ?? []) add(line)
  if (r.transaction) {
    add(`To: ${r.transaction.to}`)
    lastTx = JSON.stringify(r.transaction)
    $('copy').hidden = false
  }
}
const add = text => { const li = document.createElement('li'); li.textContent = String(text); $('summary').appendChild(li) }

async function run(method, params) {
  $('status').className = ''; $('status').textContent = 'Working...'
  try { show(await rpc(method, params)) } catch (e) { show({ http: 0, body: null, text: String(e && e.message || e) }) }
}
const tool = (name, args) => run('tools/call', { name, arguments: args })

$('list').addEventListener('click', () => run('tools/list', {}))
$('info').addEventListener('click', () => tool('prepare_info', {}))
$('hire').addEventListener('click', () => {
  const args = { from: $('from').value.trim(), listing_id: $('listing').value.trim(), bid_id: $('bid').value.trim() }
  const d = Number($('days').value)
  if (Number.isInteger(d) && d > 0) args.deadline_days = d
  tool('prepare_hire', args)
})
$('cancel').addEventListener('click', () => tool('prepare_cancel_open_job', { from: $('from').value.trim(), job_id: $('job').value.trim() }))
$('wallet').addEventListener('click', async () => {
  try {
    if (!window.ethereum) throw new Error('No wallet found in this browser. Paste the address instead.')
    const [a] = await window.ethereum.request({ method: 'eth_requestAccounts' })
    $('from').value = a || ''
  } catch (e) { $('status').className = 'bad'; $('status').textContent = String(e && e.message || e) }
})
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(lastTx || ''); $('status').textContent = 'Transaction JSON copied'; $('status').className = 'ok' } catch { $('status').textContent = 'Copy failed. Select the raw response instead.'; $('status').className = 'bad' }
})
