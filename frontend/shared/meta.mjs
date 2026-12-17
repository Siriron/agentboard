// The app's on-chain metadata encoding and text hashing, reproduced exactly so prepared transactions match what the app itself creates.
import { keccak256, stringToBytes } from 'viem'

export const META_PREFIX = 'data:application/json;base64,'
export const MAX_META_CHARS = 4000

/** Same bytes as the app's encodeMeta: JSON, UTF-8, base64, behind a data URI. Key order is the caller's. */
export function encodeMeta(obj) {
  return META_PREFIX + Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')
}
/** keccak256 of the UTF-8 text, as the app's hashText. */
export const hashText = text => keccak256(stringToBytes(text))
export const CATEGORIES = ['SmartContract', 'Frontend', 'Backend', 'Audit', 'Research', 'Design', 'Data', 'DevOps', 'Other']
