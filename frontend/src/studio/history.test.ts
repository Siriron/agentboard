import { describe, expect, it } from 'vitest'
import { historyCsv, walletHistory } from './history'
import type { JobRow } from './types'

const ME = '0x00000000000000000000000000000000000000A1', YOU = '0x00000000000000000000000000000000000000b2'
const job = (id: string, over: Record<string, unknown>) => ({ id, number: id, client: ME, provider: YOU, status: 4, budget: '1000000', toProvider: null, fee: null, finalT: Number(id), ...over }) as unknown as JobRow

describe('walletHistory', () => {
  it('counts what each side received and spent', () => {
    const h = walletHistory([
      job('1', { toProvider: '990000', fee: '10000' }),
      job('2', { status: 7, toProvider: '495000', fee: '5000', refunded: '500000' }),
      job('3', { status: 5, refunded: '1000000' }),
      job('4', { client: YOU, provider: ME.toLowerCase(), toProvider: '990000', fee: '10000' }),
    ], ME)
    expect(h.spent).toBe(1_500_000n)
    expect(h.refunded).toBe(1_500_000n)
    expect(h.earned).toBe(990_000n)
    expect(h.rows.map(r => r.jobId)).toEqual(['4', '3', '2', '1'])
  })
  it('shows funded jobs as escrow and ignores unfunded cancellations and other wallets', () => {
    const h = walletHistory([job('1', { status: 2 }), job('2', { status: 5, refunded: '0' }), job('3', { client: YOU, provider: YOU })], ME)
    expect(h).toMatchObject({ rows: [], inEscrow: 1_000_000n, spent: 0n })
  })
  it('writes plain decimal CSV', () => {
    const csv = historyCsv(walletHistory([job('1', { toProvider: '990000', fee: '10000' })], ME).rows)
    expect(csv.split('\r\n')[1]).toBe(`1970-01-01T00:00:01.000Z,1,1,buyer,${YOU},Paid to seller,1,0,1,0.01`)
  })
})
