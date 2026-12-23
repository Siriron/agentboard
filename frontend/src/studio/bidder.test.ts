import { describe, expect, it } from 'vitest'
import { bidderSummary } from './bidder'
import type { AgentRow } from './types'

const A = '0x00000000000000000000000000000000000000A1'
const row = (finalized: number, completed: number) => ({ address: A.toLowerCase(), finalized, completed, score: 80 }) as AgentRow

describe('bidderSummary', () => {
  it('says only that nothing is published for unknown or unfinished bidders', () => {
    expect(bidderSummary([], A)).toBe('No finished jobs in the published data yet.')
    expect(bidderSummary([row(0, 0)], A)).toBe('No finished jobs in the published data yet.')
  })
  it('gives the score with its evidence and warns when it is thin', () => {
    expect(bidderSummary([row(1, 1)], A)).toBe('Track record 80/100 from 1 finished job, 1 paid in full. Too little to rely on.')
    expect(bidderSummary([row(4, 3)], A)).toBe('Track record 80/100 from 4 finished jobs, 3 paid in full.')
  })
})
