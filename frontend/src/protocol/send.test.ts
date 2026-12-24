import { describe, expect, it } from 'vitest'
import { configureV2, send, SubmittedError, type V2Env } from './v2core'
import { explainError } from './errors'
import { parseUsdc } from './units'

function setup(wait: (a: { onReplaced: (r: { reason: string }) => void }) => Promise<unknown>) {
  const pc = { getGasPrice: async () => 1n, simulateContract: async () => ({ request: {} }), waitForTransactionReceipt: wait }
  configureV2({ client: () => pc, signer: async () => ({ account: '0x1', wc: { writeContract: async () => '0xabc' } }) } as unknown as V2Env)
}
const call = () => send({ address: '0x1', abi: [], functionName: 'x' })

describe('send', () => {
  it('does not report a cancelled replacement as success', async () => {
    setup(async a => { a.onReplaced({ reason: 'cancelled' }); return { status: 'success' } })
    await expect(call()).rejects.toBeInstanceOf(SubmittedError)
  })
  it('flags a receipt timeout as already sent', async () => {
    setup(async () => { throw new Error('timeout') })
    await expect(call()).rejects.toThrow(/Do not resend/)
  })
  it('accepts a repriced transaction and returns its hash', async () => {
    setup(async a => { a.onReplaced({ reason: 'repriced' }); return { status: 'success', transactionHash: '0xdef' } })
    await expect(call()).resolves.toEqual({ hash: '0xdef' })
  })
  it('shows the amount rule for bad input', () => {
    try { parseUsdc('1,5'); expect.unreachable() } catch (e) { expect(explainError(e)).toMatch(/6 decimals/) }
  })
})
