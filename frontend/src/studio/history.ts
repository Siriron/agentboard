// A wallet's settled job payments, from the published Studio data. Amounts are USDC base units (6 decimals).
import { formatUnits } from 'viem'
import { STATUS_LABEL } from '../protocol/state'
import type { JobRow } from './types'

export interface HistoryRow {
  at: number; jobId: string; jobNumber: string | null; role: 'buyer' | 'seller'; counterparty: string; outcome: string
  budget: bigint
  /** USDC that reached this wallet: the seller's payment, or the buyer's refund. */
  received: bigint
  /** USDC this wallet spent: what the buyer did not get back. Zero for sellers. */
  spent: bigint
  /** Platform fee taken out of the escrow before the seller was paid. */
  fee: bigint
}
export interface History { rows: HistoryRow[]; earned: bigint; spent: bigint; refunded: bigint; inEscrow: bigint }

const COMPLETED = 4, REJECTED = 5, EXPIRED = 6, SPLIT = 7, FUNDED = 2, SUBMITTED = 3
const big = (v: string | null | undefined) => BigInt(v ?? 0)

export function walletHistory(jobs: JobRow[], wallet: string): History {
  const me = wallet.toLowerCase()
  const out: History = { rows: [], earned: 0n, spent: 0n, refunded: 0n, inEscrow: 0n }
  for (const j of jobs) {
    const buyer = j.client.toLowerCase() === me, seller = j.provider?.toLowerCase() === me
    if (!buyer && !seller) continue
    const budget = big(j.budget)
    if (buyer && (j.status === FUNDED || j.status === SUBMITTED)) out.inEscrow += budget
    if (![COMPLETED, REJECTED, EXPIRED, SPLIT].includes(j.status)) continue
    const refunded = big(j.refunded), toProvider = big(j.toProvider), fee = big(j.fee)
    // A job cancelled before funding moved no money.
    if (refunded === 0n && toProvider === 0n && fee === 0n) continue
    const base = { at: j.finalT ?? 0, jobId: j.id, jobNumber: j.number ?? null, outcome: STATUS_LABEL[j.status] ?? 'Settled', budget }
    if (seller) {
      out.earned += toProvider
      out.rows.push({ ...base, role: 'seller', counterparty: j.client, received: toProvider, spent: 0n, fee })
    }
    if (buyer) {
      const spent = toProvider + fee
      out.spent += spent; out.refunded += refunded
      out.rows.push({ ...base, role: 'buyer', counterparty: j.provider ?? '', received: refunded, spent, fee })
    }
  }
  out.rows.sort((a, b) => b.at - a.at || (a.jobId < b.jobId ? -1 : 1))
  return out
}

/** Every field is a number, address or fixed label, so no cell can be read as a spreadsheet formula. */
export function historyCsv(rows: HistoryRow[]): string {
  const usdc = (v: bigint) => formatUnits(v, 6)
  const head = 'date_utc,job_id,job_number,role,counterparty,outcome,budget_usdc,received_usdc,spent_usdc,platform_fee_usdc'
  const lines = rows.map(r => [
    r.at ? new Date(r.at * 1000).toISOString() : '', r.jobId, r.jobNumber ?? '', r.role, r.counterparty, r.outcome,
    usdc(r.budget), usdc(r.received), usdc(r.spent), usdc(r.fee),
  ].join(','))
  return [head, ...lines].join('\r\n') + '\r\n'
}
