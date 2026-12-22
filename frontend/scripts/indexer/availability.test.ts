import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isPublicAddress, probe, publicLookup, runAvailability, safeUrl, selectLinks } from './availability.mjs'

describe('address and URL rules', () => {
  it('refuses private, local, mapped and platform addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '168.63.129.16', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '2002:7f00:1::', 'nonsense']) expect(isPublicAddress(ip), ip).toBe(false)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true)
  })
  it('refuses unsafe links, including IP literals written in other forms', () => {
    for (const u of ['http://a.com', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://[::1]', 'https://localhost', 'https://x.localhost', 'https://a.internal', 'https://intranet', 'https://u:p@a.com', 'https://a.com:8443', 'file:///etc/passwd', 'x']) expect(safeUrl(u), u).toBeNull()
    expect(safeUrl('https://example.com/a')?.hostname).toBe('example.com')
  })
  it('blocks a name that resolves to any private address', () => {
    const resolve = (list: { address: string; family: number }[]) => ((_h: string, _o: unknown, cb: (e: unknown, l: unknown) => void) => cb(null, list)) as never
    let error: { code?: string } | null = null
    publicLookup(resolve([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]))('a.com', {}, (e: never) => { error = e })
    expect(error!.code).toBe('EBLOCKED')
    let got = ''
    publicLookup(resolve([{ address: '8.8.8.8', family: 4 }]))('a.com', {}, (_e: unknown, a: string) => { got = a })
    expect(got).toBe('8.8.8.8')
  })
})

describe('probe', () => {
  const fake = (status: number | null) => ((_u: URL, _o: unknown, cb: (r: { statusCode: number }) => void) => ({ on() {}, destroy() {}, end() { if (status !== null) cb({ statusCode: status }) } })) as never
  it('reports the status, treats errors pages as not responding, and times out', async () => {
    const u = safeUrl('https://example.com')!
    expect(await probe(u, { request: fake(301) })).toEqual({ ok: true, status: 301 })
    expect(await probe(u, { request: fake(402) })).toEqual({ ok: true, status: 402 })
    expect(await probe(u, { request: fake(500) })).toEqual({ ok: false, status: 500 })
    expect(await probe(u, { request: fake(null), timeoutMs: 5 })).toEqual({ ok: false, status: 0 })
  })
})

describe('selection and run', () => {
  const l = (link: string, over = {}) => ({ status: 1, biddingEnds: 10_000, link, ...over })
  it('picks due links of open listings only, one per host', () => {
    const { open, picked } = selectLinks([l('https://a.com/1'), l('https://a.com/2'), l('https://b.com'), l('https://c.com', { status: 2 }), l('https://d.com', { biddingEnds: 1 }), l('http://e.com')], { 'https://b.com': { at: 4999 } }, 5000)
    expect(open).toEqual(['https://a.com/1', 'https://a.com/2', 'https://b.com'])
    expect(picked).toEqual(['https://a.com/1'])
  })
  it('writes results and drops links that are no longer open', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avail-'))
    fs.mkdirSync(path.join(dir, 'snapshots'))
    const file = (n: string) => path.join(dir, 'snapshots', n)
    fs.writeFileSync(file('listings.json'), JSON.stringify({ items: [l('https://a.com')] }))
    fs.writeFileSync(file('availability.json'), JSON.stringify({ links: { 'https://gone.com': { ok: true, status: 200, at: 1 } } }))
    await runAvailability({ dataDir: dir, now: 5000, check: async () => ({ ok: true, status: 200 }) })
    expect(JSON.parse(fs.readFileSync(file('availability.json'), 'utf8')).links).toEqual({ 'https://a.com': { ok: true, status: 200, at: 5000 } })
  })
})
