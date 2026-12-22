import { describe, expect, it } from 'vitest'
import { actionsFor } from './approvals'
import { jobDeadlines, JOB } from './deadlines'
import type { JobRow } from './types'

const BUYER = '0x00000000000000000000000000000000000000a1'
const SELLER = '0x00000000000000000000000000000000000000b2'
const job = (over: Partial<JobRow>) => ({ id: '1', client: BUYER, provider: SELLER, status: JOB.Funded, budget: '1', expiredAt: 1000, windows: { reviewWindow: 100, responseWindow: 100, decisionWindow: 100 }, ...over }) as unknown as JobRow
const labels = (j: JobRow, who: string, now: number) => actionsFor(jobDeadlines(j, who, now), new Set()).map(a => a.label)

describe('actionsFor', () => {
  it('funded: the seller submits before expiry, the buyer claims a refund after it', () => {
    expect(labels(job({}), SELLER, 500)).toEqual(['Submit your work'])
    expect(labels(job({}), BUYER, 500)).toEqual([])
    expect(labels(job({}), SELLER, 2000)).toEqual([])
    expect(labels(job({}), BUYER, 2000)).toEqual(['Claim your refund'])
  })
  it('submitted: the buyer reviews first, then the seller can release', () => {
    const j = job({ status: JOB.Submitted, submittedT: 500 })
    expect(labels(j, BUYER, 550)).toEqual(['Approve or dispute'])
    expect(labels(j, SELLER, 550)).toEqual([])
    expect(labels(j, BUYER, 700)).toEqual([])
    expect(labels(j, SELLER, 700)).toEqual(['Release your payment'])
  })
  it('offers "choose a bid" only when the listing has a bid', () => {
    const d = [{ id: 'x', kind: 'bidding_ends', role: 'buyer' as const, at: 9, since: 0, listingId: '4', title: 't', detail: '', urgent: false, due: false }]
    expect(actionsFor(d, new Set())).toEqual([])
    expect(actionsFor(d, new Set(['4']))[0]).toMatchObject({ label: 'Choose a bid', to: '/listing/4' })
  })
})
