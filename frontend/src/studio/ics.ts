// Calendar export (RFC 5545) for upcoming deadlines. Pure: the page only adds the download.
import type { Deadline } from './deadlines'

const crlf = '\r\n'
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const stamp = (t: number) => new Date(t * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

/** Lines longer than 75 octets are folded onto continuation lines that start with a space. */
export function fold(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const parts: string[] = []
  let cur = ''
  let bytes = 0
  let limit = 75
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (bytes + n > limit) { parts.push(cur); cur = ''; bytes = 0; limit = 74 }
    cur += ch; bytes += n
  }
  parts.push(cur)
  return parts.join(crlf + ' ')
}

export function buildIcs(deadlines: Deadline[], now: number, origin: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AgentBoard//Studio deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const d of deadlines) {
    if (d.at <= now) continue // moments that have already passed are not calendar events
    const path = d.jobId ? `/job/${d.jobId}` : `/listing/${d.listingId}`
    lines.push(
      'BEGIN:VEVENT',
      `UID:${d.id}@agentboard`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(d.at)}`,
      `DTEND:${stamp(d.at + 900)}`,
      `SUMMARY:${esc(d.title)}`,
      `DESCRIPTION:${esc(`${d.detail}\n${origin}${path}`)}`,
      `URL:${origin}${path}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(d.title)}`, 'TRIGGER:-PT24H', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(d.title)}`, 'TRIGGER:-PT1H', 'END:VALARM',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join(crlf) + crlf
}
