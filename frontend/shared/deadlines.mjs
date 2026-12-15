// Deadlines that matter to a wallet, derived from the published job, listing and bid snapshots.
// One implementation shared by the Studio pages, the MCP server and the Atom feed so they cannot disagree.
//
// Contract facts this relies on (AgentKernel / EvaluatorRouter):
//  - A Funded or Submitted job can be refunded to the buyer by anyone once `expiredAt` has passed.
//  - Submitting pushes the expiry to at least 30 days out, which is longer than every review, response and decision window.
//  - After a submission the buyer has `reviewWindow` to approve or dispute; once it passes with no dispute anyone can release payment.
//  - A dispute gives the seller `responseWindow` (from the dispute time) to accept or contest; if it passes uncontested the buyer is refunded.
//  - A contested dispute has `decisionWindow` (from the dispute time) for the deciders; after it the router settles by majority or the agreed default.
//  - The windows are not stored in a view; they are known only for jobs whose accepted bid carried verified terms.

export const JOB_STATUS = { Open: 1, Funded: 2, Submitted: 3, Completed: 4, Rejected: 5, Expired: 6, Split: 7 }
const DAY = 86400
export const URGENT_WITHIN = DAY

/** "#3" when the job's sequence number is known, otherwise a shortened id. Job ids are 77-digit numbers. */
export function jobLabel(job) {
  if (job.number !== undefined && job.number !== null && job.number !== '') return `#${job.number}`
  const id = String(job.id)
  return id.length <= 8 ? `#${id}` : `#${id.slice(0, 4)}…${id.slice(-4)}`
}

const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase()

/**
 * @typedef {{ id: string, kind: string, role: 'buyer'|'seller', at: number, since: number, jobId?: string, listingId?: string,
 *   title: string, detail: string, urgent: boolean, due: boolean }} Deadline
 * `since` is when the situation began (used as the entry time in feeds).
 * `due` means the moment has already passed and the action is available now.
 */
function item(base, now) {
  return { ...base, id: `${base.kind}:${base.jobId ?? base.listingId}:${base.role}`, urgent: base.at > now && base.at - now <= URGENT_WITHIN, due: base.at <= now }
}
const since = job => job.disputedT || job.submittedT || job.fundedT || job.createdT || 0

/** Deadlines for one job from the point of view of `address`. Finished jobs return nothing. */
export function jobDeadlines(job, address, now) {
  const buyer = same(job.client, address)
  const seller = same(job.provider, address) && !buyer
  if (!buyer && !seller) return []
  const out = []
  const jobId = job.id
  const w = job.windows ?? null
  const label = `job ${jobLabel(job)}`

  if (job.status === JOB_STATUS.Funded && job.expiredAt) {
    if (seller) out.push(item({ kind: 'deliver_by', role: 'seller', at: job.expiredAt, jobId, since: since(job), title: `Deliver ${label}`, detail: 'Submit your work before this time. After it, anyone can refund the buyer.' }, now))
    if (buyer) out.push(item({ kind: 'refund_opens', role: 'buyer', at: job.expiredAt, jobId, since: since(job), title: `Refund opens on ${label}`, detail: 'If the work has not been delivered by then, anyone can refund you. You can extend the deadline while the job is funded.' }, now))
  }

  if (job.status === JOB_STATUS.Submitted) {
    if (!job.disputedT) {
      if (w && job.submittedT) {
        const at = job.submittedT + w.reviewWindow
        if (buyer) out.push(item({ kind: 'review_ends', role: 'buyer', at, jobId, since: since(job), title: `Review ${label}`, detail: 'Approve or dispute before this time. After it, anyone can release the payment to the seller.' }, now))
        if (seller) out.push(item({ kind: 'auto_release', role: 'seller', at, jobId, since: since(job), title: `Payment on ${label} can be released`, detail: 'If the buyer does not respond, the payment can be released to you from this time. Anyone can trigger it.' }, now))
      } else if (job.expiredAt) {
        const detail = 'The review terms for this job are not published, so only the outer limit is known. After it, anyone can refund the buyer.'
        out.push(item({ kind: 'expires', role: buyer ? 'buyer' : 'seller', at: job.expiredAt, jobId, since: since(job), title: `${label} expires`, detail }, now))
      }
    } else if (w) {
      if (!job.contested) {
        const at = job.disputedT + w.responseWindow
        if (seller) out.push(item({ kind: 'respond_by', role: 'seller', at, jobId, since: since(job), title: `Respond to the dispute on ${label}`, detail: 'Accept the rejection or contest it before this time. If you do neither, the buyer is refunded.' }, now))
        if (buyer) out.push(item({ kind: 'refund_if_uncontested', role: 'buyer', at, jobId, since: since(job), title: `Dispute on ${label}`, detail: 'If the seller does not contest by this time, anyone can finalize the rejection and you are refunded.' }, now))
      } else {
        const at = job.disputedT + w.decisionWindow
        const share = w.timeoutProviderBps != null ? ` The agreed default gives the seller ${w.timeoutProviderBps / 100}%.` : ''
        const role = buyer ? 'buyer' : 'seller'
        out.push(item({ kind: 'decision_by', role, at, jobId, since: since(job), title: `Decision due on ${label}`, detail: `The deciders should settle the dispute before this time. After it the router settles by majority vote or the agreed default.${share}` }, now))
      }
    } else if (job.expiredAt) {
      out.push(item({ kind: 'expires', role: buyer ? 'buyer' : 'seller', at: job.expiredAt, jobId, since: since(job), title: `${label} expires`, detail: 'The dispute terms for this job are not published, so only the outer limit is known. After it, anyone can refund the buyer.' }, now))
    }
  }
  return out
}

/** Listing and bid deadlines for `address`. Only listings still open for bids matter. */
export function listingDeadlines(listings, bids, address, now) {
  const out = []
  for (const l of listings) {
    if (l.status !== 1 || l.biddingEnds <= now) continue
    if (same(l.client, address)) out.push(item({ kind: 'bidding_ends', role: 'buyer', at: l.biddingEnds, listingId: l.id, since: l.createdT || 0, title: `Bidding ends on listing #${l.id}`, detail: `${l.title ? `“${l.title}”: ` : ''}Choose a bid before this time or the listing closes without a hire.` }, now))
  }
  const byId = new Map(listings.map(l => [l.id, l]))
  for (const b of bids) {
    if (b.status !== 1 || !same(b.provider, address)) continue
    const l = byId.get(b.listingId)
    if (!l || l.status !== 1 || l.biddingEnds <= now) continue
    const at = Math.min(b.validUntil, l.biddingEnds)
    if (at <= now) continue
    out.push(item({ kind: 'bid_expires', role: 'seller', at, listingId: l.id, since: b.placedT || 0, title: `Your bid on listing #${l.id} expires`, detail: `${l.title ? `“${l.title}”: ` : ''}The buyer can only accept your bid until this time.` }, now))
  }
  return out
}

/** Everything for a wallet, soonest first. Items already due come first so they are not missed. */
export function walletDeadlines({ jobs, listings, bids }, address, now) {
  const all = [...jobs.flatMap(j => jobDeadlines(j, address, now)), ...listingDeadlines(listings, bids, address, now)]
  return all.sort((a, b) => (Number(b.due) - Number(a.due)) || (a.at - b.at) || (a.id < b.id ? -1 : 1))
}
