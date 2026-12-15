import { describe, expect, it } from 'vitest'
import { jobDeadlines, jobLabel, listingDeadlines, walletDeadlines, JOB_STATUS } from './deadlines.mjs'

const B = '0x00000000000000000000000000000000000000b1'
const S = '0x00000000000000000000000000000000000000a5'
const X = '0x00000000000000000000000000000000000000c9'
const NOW = 1_700_000_000
const W = { reviewWindow: 3 * 86400, responseWindow: 2 * 86400, decisionWindow: 5 * 86400, timeoutProviderBps: 5000 }
const job = (o: Record<string, unknown>) => ({ id: '7', client: B, provider: S, status: JOB_STATUS.Funded, expiredAt: NOW + 10 * 86400, submittedT: null, disputedT: null, contested: false, windows: W, ...o })

describe('job deadlines', () => {
  it('funded: seller must deliver, buyer can be refunded', () => {
    const s = jobDeadlines(job({}), S, NOW)
    expect(s.map(d => d.kind)).toEqual(['deliver_by'])
    expect(s[0].role).toBe('seller')
    const b = jobDeadlines(job({}), B, NOW)
    expect(b.map(d => d.kind)).toEqual(['refund_opens'])
    expect(b[0].at).toBe(NOW + 10 * 86400)
  })
  it('flags urgency within a day and marks passed moments as due', () => {
    expect(jobDeadlines(job({ expiredAt: NOW + 3600 }), S, NOW)[0].urgent).toBe(true)
    expect(jobDeadlines(job({ expiredAt: NOW + 3 * 86400 }), S, NOW)[0].urgent).toBe(false)
    const due = jobDeadlines(job({ expiredAt: NOW - 5 }), B, NOW)[0]
    expect(due.due).toBe(true); expect(due.urgent).toBe(false)
  })
  it('submitted without dispute: buyer reviews, seller can get released after the window', () => {
    const j = job({ status: JOB_STATUS.Submitted, submittedT: NOW - 86400 })
    const at = NOW - 86400 + W.reviewWindow
    expect(jobDeadlines(j, B, NOW)).toMatchObject([{ kind: 'review_ends', at }])
    expect(jobDeadlines(j, S, NOW)).toMatchObject([{ kind: 'auto_release', at }])
  })
  it('submitted without known terms falls back to the outer expiry and says so', () => {
    const d = jobDeadlines(job({ status: JOB_STATUS.Submitted, submittedT: NOW - 10, windows: null }), S, NOW)
    expect(d).toHaveLength(1)
    expect(d[0].kind).toBe('expires')
    expect(d[0].detail).toMatch(/not published/)
  })
  it('disputed and uncontested: seller must respond, buyer is refunded otherwise', () => {
    const j = job({ status: JOB_STATUS.Submitted, submittedT: NOW - 5 * 86400, disputedT: NOW - 86400 })
    const at = NOW - 86400 + W.responseWindow
    expect(jobDeadlines(j, S, NOW)).toMatchObject([{ kind: 'respond_by', at }])
    expect(jobDeadlines(j, B, NOW)).toMatchObject([{ kind: 'refund_if_uncontested', at }])
  })
  it('contested: both sides see the decision time and the default split', () => {
    const j = job({ status: JOB_STATUS.Submitted, submittedT: NOW - 6 * 86400, disputedT: NOW - 3 * 86400, contested: true })
    const d = jobDeadlines(j, S, NOW)[0]
    expect(d.kind).toBe('decision_by')
    expect(d.at).toBe(NOW - 3 * 86400 + W.decisionWindow)
    expect(d.detail).toMatch(/50%/)
  })
  it('finished jobs and strangers produce nothing', () => {
    expect(jobDeadlines(job({ status: JOB_STATUS.Completed }), S, NOW)).toEqual([])
    expect(jobDeadlines(job({ status: JOB_STATUS.Expired }), B, NOW)).toEqual([])
    expect(jobDeadlines(job({}), X, NOW)).toEqual([])
  })
  it('matches addresses case-insensitively and never treats a self-hire as two roles', () => {
    expect(jobDeadlines(job({}), S.toUpperCase().replace('0X', '0x'), NOW)).toHaveLength(1)
    expect(jobDeadlines(job({ provider: B }), B, NOW).map(d => d.role)).toEqual(['buyer'])
  })
})

describe('listing and bid deadlines', () => {
  const L = (o: Record<string, unknown>) => ({ id: '3', client: B, status: 1, biddingEnds: NOW + 7200, title: 'Audit', ...o })
  const Bid = (o: Record<string, unknown>) => ({ listingId: '3', id: '0', provider: S, status: 1, validUntil: NOW + 3600, ...o })
  it('buyer sees when bidding ends, only while the listing is open', () => {
    expect(listingDeadlines([L({})], [], B, NOW)).toMatchObject([{ kind: 'bidding_ends', at: NOW + 7200 }])
    expect(listingDeadlines([L({ biddingEnds: NOW - 1 })], [], B, NOW)).toEqual([])
    expect(listingDeadlines([L({ status: 3 })], [], B, NOW)).toEqual([])
  })
  it('seller sees the earlier of bid validity and bidding end', () => {
    expect(listingDeadlines([L({})], [Bid({})], S, NOW)[0].at).toBe(NOW + 3600)
    expect(listingDeadlines([L({ biddingEnds: NOW + 600 })], [Bid({})], S, NOW)[0].at).toBe(NOW + 600)
  })
  it('ignores withdrawn or accepted bids and expired validity', () => {
    expect(listingDeadlines([L({})], [Bid({ status: 2 })], S, NOW)).toEqual([])
    expect(listingDeadlines([L({})], [Bid({ status: 3 })], S, NOW)).toEqual([])
    expect(listingDeadlines([L({})], [Bid({ validUntil: NOW - 1 })], S, NOW)).toEqual([])
  })
})

describe('wallet ordering', () => {
  it('puts items that are already due first, then soonest', () => {
    const jobs = [job({ id: '1', expiredAt: NOW + 5000 }), job({ id: '2', expiredAt: NOW + 100 }), job({ id: '3', expiredAt: NOW - 50 })]
    const out = walletDeadlines({ jobs, listings: [], bids: [] }, S, NOW)
    expect(out.map(d => d.jobId)).toEqual(['3', '2', '1'])
  })
})

describe('job labels', () => {
  it('prefers the sequence number and shortens long ids', () => {
    expect(jobLabel({ id: '12345678901234567890', number: '3' })).toBe('#3')
    expect(jobLabel({ id: '44884014938734748109469397392233938299427050293161174690299754895069744520295' })).toBe('#4488…0295')
    expect(jobLabel({ id: '104' })).toBe('#104')
  })
  it('uses the label in deadline titles', () => {
    const d = jobDeadlines(job({ id: '44884014938734748109469397392233938299427050293161174690299754895069744520295', number: '2' }), S, NOW)
    expect(d[0].title).toBe('Deliver job #2')
  })
})
