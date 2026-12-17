// Evaluation terms a bid commits to, and how the router hashes them. Shared by the indexer (to verify published terms)
// and the transaction server (to build bids), so both use one definition.
import { encodeAbiParameters, getAddress, keccak256 } from 'viem'

export const DAY = 86400
/** The router's limits (EvaluatorRouter constants). */
export const TERMS_LIMITS = { minWindow: DAY, maxReview: 7 * DAY, maxResponse: 7 * DAY, maxDecision: 14 * DAY }
export const MODES = { arbitrator: 0, validator: 1, panel: 2 } // Mode.Client, Mode.Validator, Mode.Panel

const uint = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null)

/** Terms in canonical form, or null unless every field is well formed. Does not apply the router's limits (see checkTerms). */
export function normaliseConfig(c) {
  if (!c || typeof c !== 'object') return null
  const mode = uint(Number(c.mode), 2), review = uint(Number(c.reviewWindow), 0xffffffff), response = uint(Number(c.responseWindow), 0xffffffff)
  const decision = uint(Number(c.decisionWindow), 0xffffffff), bps = uint(Number(c.timeoutProviderBps), 10_000)
  if ([mode, review, response, decision, bps].some(x => x === null) || !Array.isArray(c.validators) || c.validators.length > 5) return null
  try {
    const validators = c.validators.map(v => getAddress(String(v)))
    return { mode, reviewWindow: review, responseWindow: response, decisionWindow: decision, timeoutProviderBps: bps, validators }
  } catch { return null }
}

/** The router's `computeConfigHash`: keccak256(abi.encode(mode, review, response, decision, timeoutBps, validators, arbitrator)). */
export function evalConfigHash(cfg, arbitrator) {
  return keccak256(encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint16' }, { type: 'address[]' }, { type: 'address' }],
    [cfg.mode, cfg.reviewWindow, cfg.responseWindow, cfg.decisionWindow, cfg.timeoutProviderBps, cfg.validators, getAddress(arbitrator)],
  ))
}

/**
 * The router's `configure` rules. Returns a plain-language problem, or null if the terms would be accepted.
 * parties: { client, provider } as addresses (either may be unknown).
 */
export function checkTerms(c, parties = {}) {
  const L = TERMS_LIMITS
  if (c.reviewWindow < L.minWindow || c.reviewWindow > L.maxReview) return 'The review window must be between 1 and 7 days.'
  if (c.responseWindow < L.minWindow || c.responseWindow > L.maxResponse) return 'The response window must be between 1 and 7 days.'
  if (c.decisionWindow < L.minWindow || c.decisionWindow > L.maxDecision) return 'The decision window must be between 1 and 14 days.'
  if (c.responseWindow > c.decisionWindow) return 'The response window cannot be longer than the decision window.'
  if (c.timeoutProviderBps > 10_000) return 'The seller\'s share on timeout cannot exceed 100%.'
  const n = c.validators.length
  if (c.mode === 0 && n !== 0) return 'The arbitrator mode takes no validators.'
  if (c.mode === 1 && n !== 1) return 'The validator mode needs exactly one validator.'
  if (c.mode === 2 && n !== 3 && n !== 5) return 'The panel mode needs 3 or 5 validators.'
  const seen = new Set()
  for (const v of c.validators) {
    const x = v.toLowerCase()
    if (/^0x0+$/.test(x)) return 'A validator cannot be the zero address.'
    if (parties.client && x === parties.client.toLowerCase()) return 'The buyer cannot be a validator.'
    if (parties.provider && x === parties.provider.toLowerCase()) return 'The seller cannot be a validator.'
    if (seen.has(x)) return 'Validators must all be different.'
    seen.add(x)
  }
  return null
}
