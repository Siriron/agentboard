import { describe, expect, it } from 'vitest'
import { buildIcs, fold } from './ics'
import type { Deadline } from './deadlines'

const NOW = 1_700_000_000
const d = (o: Partial<Deadline>): Deadline => ({ id: 'deliver_by:7:seller', kind: 'deliver_by', role: 'seller', at: NOW + 3600, since: NOW - 100, jobId: '7', title: 'Deliver job #7', detail: 'Submit before this time, or the buyer, can be refunded.', urgent: true, due: false, ...o })

describe('calendar export', () => {
  it('writes a valid calendar with CRLF line endings and UTC times', () => {
    const out = buildIcs([d({})], NOW, 'https://example.org')
    expect(out.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(out.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(out).toContain('UID:deliver_by:7:seller@agentboard')
    expect(out).toContain('DTSTART:20231114T231320Z')
    expect(out).toContain('URL:https://example.org/job/7')
    expect(out.match(/BEGIN:VALARM/g)).toHaveLength(2)
    expect(out.replace(/\r\n/g, '').includes('\n')).toBe(false)
  })
  it('escapes commas, semicolons, backslashes and newlines in text', () => {
    const out = buildIcs([d({ title: 'a, b; c\\d' })], NOW, 'https://example.org').replace(/\r\n /g, '')
    expect(out).toContain('SUMMARY:a\\, b\\; c\\\\d')
    expect(out).toContain('DESCRIPTION:Submit before this time\\, or the buyer\\, can be refunded.\\nhttps://example.org/job/7')
  })
  it('links listings and skips moments that have already passed', () => {
    const out = buildIcs([d({ jobId: undefined, listingId: '3', id: 'bidding_ends:3:buyer' }), d({ at: NOW - 5, id: 'x' })], NOW, 'https://example.org')
    expect(out).toContain('URL:https://example.org/listing/3')
    expect(out.match(/BEGIN:VEVENT/g)).toHaveLength(1)
  })
  it('folds long lines at 75 octets without splitting a multibyte character', () => {
    const long = 'SUMMARY:' + 'é'.repeat(100)
    const folded = fold(long)
    const enc = new TextEncoder()
    for (const [i, line] of folded.split('\r\n').entries()) expect(enc.encode(i === 0 ? line : line.slice(1)).length).toBeLessThanOrEqual(i === 0 ? 75 : 74)
    expect(folded.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join('')).toBe(long)
    expect(fold('short')).toBe('short')
  })
  it('exports an empty but valid calendar when nothing is upcoming', () => {
    const out = buildIcs([], NOW, 'https://example.org')
    expect(out).toBe('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//AgentBoard//Studio deadlines//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nEND:VCALENDAR\r\n')
  })
})
