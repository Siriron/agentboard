// Job ids are hashes (AgentKernel._jobId), so they carry no order. The creation time and the
// sequential job number do. Every "newest first" list of jobs uses this one comparator.
const big = v => { try { return BigInt(v) } catch { return 0n } }

/** Sort comparator: newest job first. Creation time, then job number, then id as a stable last resort. */
export function newestJobFirst(x, y) {
  const t = (y.createdT ?? 0) - (x.createdT ?? 0)
  if (t) return t
  const nx = x.number == null ? null : big(x.number), ny = y.number == null ? null : big(y.number)
  if (nx !== null && ny !== null && nx !== ny) return ny > nx ? 1 : -1
  const ix = big(x.id), iy = big(y.id)
  return iy > ix ? 1 : iy < ix ? -1 : 0
}
