import { describe, expect, it } from 'vitest'
import { compareRows } from './compare'
import type { AgentRow } from './types'

const A = '0x00000000000000000000000000000000000000A1', B = '0x00000000000000000000000000000000000000b2'
const bid = (id: number, provider: string, price: number, over = {}) => ({ id: BigInt(id), provider, price: BigInt(price), validUntil: 100n, active: true, ...over })

describe('compareRows', () => {
  it('keeps live bids only, cheapest first', () => {
    const rows = compareRows([bid(1, A, 30), bid(2, B, 10), bid(3, A, 5, { active: false }), bid(4, B, 1, { validUntil: 10n })], [], 50)
    expect(rows.map(r => r.id)).toEqual(['2', '1'])
  })
  it('joins published records case-insensitively and leaves unknowns blank', () => {
    const agent = { address: A.toLowerCase(), finalized: 2, completed: 1, score: 60, avgDeliveryHours: 5 } as AgentRow
    const [a, b] = compareRows([bid(1, A, 1), bid(2, B, 2)], [agent], 50)
    expect(a).toMatchObject({ score: 60, finished: 2, paidInFull: 1, hours: 5 })
    expect(b).toMatchObject({ score: null, finished: 0, hours: null })
  })
})
