import { describe, expect, it } from 'vitest'
import { newestJobFirst } from './order.mjs'

const hash = (n: number) => String(10n ** 76n * BigInt(n))

describe('newestJobFirst', () => {
  it('orders by creation time even when hash ids run the other way', () => {
    const jobs = [
      { id: hash(9), number: '1', createdT: 100 },
      { id: hash(1), number: '2', createdT: 200 },
      { id: hash(5), number: '3', createdT: 300 },
    ]
    expect(jobs.sort(newestJobFirst).map(j => j.number)).toEqual(['3', '2', '1'])
  })
  it('breaks a time tie by job number, then by id', () => {
    const tie = [{ id: '1', number: '4', createdT: 5 }, { id: '2', number: '7', createdT: 5 }]
    expect(tie.sort(newestJobFirst).map(j => j.number)).toEqual(['7', '4'])
    const noNumber = [{ id: '3', createdT: 5 }, { id: '8', createdT: 5 }]
    expect(noNumber.sort(newestJobFirst).map(j => j.id)).toEqual(['8', '3'])
  })
  it('tolerates missing fields', () => {
    expect([{ id: 'x' }, { id: '2', createdT: 1 }].sort(newestJobFirst).map(j => j.id)).toEqual(['2', 'x'])
  })
})
