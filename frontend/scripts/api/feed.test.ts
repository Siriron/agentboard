import { afterEach, describe, expect, it } from 'vitest'
import { buildFeed, eventTitle } from '../../api/_feed.js'
import feedHandler from '../../api/feed.js'
import { clearSnapshotCache } from '../../api/_studio.js'
import { BUYER, NOW, OTHER, SELLER, snaps } from './fixtures'

const ORIGIN = 'https://app.example'
const entries = (xml: string) => [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => ({
  id: /<id>(.*?)<\/id>/.exec(m[1])![1], title: /<title>(.*?)<\/title>/.exec(m[1])![1], updated: /<updated>(.*?)<\/updated>/.exec(m[1])![1], summary: /<summary>(.*?)<\/summary>/.exec(m[1])![1], href: /href="(.*?)"/.exec(m[1])![1],
}))

describe('atom feed', () => {
  const build = (address: string, over: Record<string, unknown> = {}) => buildFeed({ address, snaps: { ...snaps, ...over }, now: NOW, origin: ORIGIN }) as string

  it('is a well-formed Atom document with a stable feed id', () => {
    const xml = build(SELLER)
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">')).toBe(true)
    expect(xml).toContain(`<id>urn:agentboard:feed:${SELLER}</id>`)
    expect(xml).toContain(`href="${ORIGIN}/api/feed?address=${SELLER}"`)
    expect(xml.trimEnd().endsWith('</feed>')).toBe(true)
    expect((xml.match(/<entry>/g) ?? []).length).toBe((xml.match(/<\/entry>/g) ?? []).length)
  })

  it('lists deadlines and events for the wallet, newest first, with valid timestamps', () => {
    const list = entries(build(SELLER))
    expect(list.length).toBeGreaterThan(3)
    for (const e of list) { expect(Number.isNaN(Date.parse(e.updated))).toBe(false); expect(e.href.startsWith(ORIGIN)).toBe(true) }
    const times = list.map(e => Date.parse(e.updated))
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(list.some(e => e.title.startsWith('Payment on job #104 can be released'))).toBe(true)
    expect(list.some(e => e.title === 'Work submitted on job #104')).toBe(true)
  })

  it('adds a separate "due within a day" entry for urgent items, with its own id', () => {
    const list = entries(build(BUYER))
    const base = list.find(e => e.title === 'Bidding ends on listing #3')!
    const soon = list.find(e => e.title === 'Due within a day: Bidding ends on listing #3')!
    expect(base.id).not.toBe(soon.id)
    expect(soon.id).toContain('urn:agentboard:soon:')
    expect(Date.parse(soon.updated) / 1000).toBe(NOW + 7200 - 86400)
  })

  it('escapes markup that came from listing titles', () => {
    const xml = build(SELLER)
    expect(xml).not.toContain('<my>')
    expect(xml).toContain('Review &lt;my&gt; contract &amp; report')
  })

  it('keeps ids stable across runs so readers notify only once', () => {
    const ids = (xml: string) => entries(xml).map(e => e.id).sort()
    expect(ids(build(SELLER))).toEqual(ids(buildFeed({ address: SELLER, snaps, now: NOW + 600, origin: ORIGIN })))
  })

  it('is empty but valid for a wallet with nothing going on, and works without bids data', () => {
    const quiet = build('0x00000000000000000000000000000000000000ee')
    expect(entries(quiet)).toEqual([])
    expect(quiet).toContain('<updated>')
    expect(() => build(SELLER, { bids: undefined })).not.toThrow()
  })

  it('does not include other wallets\' events', () => {
    const mine = entries(build(OTHER)).filter(e => e.id.includes(':event:'))
    expect(mine).toEqual([])
  })

  it('titles events readably', () => {
    expect(eventTitle({ type: 'job_completed', jobId: '5' })).toBe('Job #5 completed and paid')
    expect(eventTitle({ type: 'bid_placed', listingId: '9' })).toBe('New bid on listing #9')
    expect(eventTitle({ type: 'job_funded', jobId: '4488401493873474810946939739223393829942705029316117469029975489506974452029', jobNumber: '4' })).toBe('Job #4 funded')
    expect(eventTitle({ type: 'job_funded', jobId: '4488401493873474810946939739223393829942705029316117469029975489506974452029' })).toBe('Job #4488…2029 funded')
    expect(eventTitle({ type: 'something_new' })).toBe('something new')
  })
})

describe('feed endpoint', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch; clearSnapshotCache() })
  const res = () => {
    const r: Record<string, any> = { headers: {} as Record<string, string>, code: 200, body: undefined as unknown }
    r.setHeader = (k: string, v: string) => { r.headers[k] = v }
    r.status = (c: number) => { r.code = c; return r }
    r.json = (b: unknown) => { r.body = b; return r }
    r.send = (b: unknown) => { r.body = b; return r }
    return r
  }
  const stubData = () => {
    globalThis.fetch = (async (url: string) => {
      const name = /\/([a-z]+)\.json$/.exec(String(url))![1]
      return snaps[name] ? { ok: true, status: 200, json: async () => snaps[name] } : { ok: false, status: 404, json: async () => ({}) }
    }) as unknown as typeof fetch
  }

  it('serves the feed with Atom headers and caching', async () => {
    stubData()
    const r = res()
    await feedHandler({ method: 'GET', query: { address: SELLER }, headers: { host: 'app.example', 'x-forwarded-host': 'app.example' } }, r)
    expect(r.code).toBe(200)
    expect(r.headers['Content-Type']).toBe('application/atom+xml; charset=utf-8')
    expect(r.headers['Cache-Control']).toMatch(/s-maxage=300/)
    expect(String(r.body)).toContain('https://app.example/job/104')
  })
  it('rejects bad addresses and wrong methods', async () => {
    stubData()
    const a = res(); await feedHandler({ method: 'GET', query: { address: 'nope' }, headers: {} }, a); expect(a.code).toBe(400)
    const b = res(); await feedHandler({ method: 'POST', query: { address: SELLER }, headers: {} }, b); expect(b.code).toBe(405)
    const c = res(); await feedHandler({ method: 'GET', query: {}, headers: {} }, c); expect(c.code).toBe(400)
  })
  it('returns 503 with a clear message when the data is not published', async () => {
    globalThis.fetch = (async () => ({ ok: false, status: 404, json: async () => ({}) })) as unknown as typeof fetch
    const r = res()
    await feedHandler({ method: 'GET', query: { address: SELLER }, headers: { host: 'h' } }, r)
    expect(r.code).toBe(503)
    expect((r.body as { error: string }).error).toMatch(/not published/)
  })
  it('ignores a hostile Host header when building links', async () => {
    stubData()
    const r = res()
    await feedHandler({ method: 'GET', query: { address: SELLER }, headers: { host: 'evil.example"><script>' } }, r)
    expect(String(r.body)).not.toContain('<script>')
    expect(String(r.body)).toContain('https://localhost/job/104')
  })
})
