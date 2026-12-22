// What this wallet can sign right now, derived from the same deadline list the Deadlines section shows.
import type { Deadline } from './deadlines'

export interface Action { id: string; label: string; detail: string; to: string; at: number; due: boolean; title: string }

type Rule = { when: 'before' | 'after'; label: string; detail: string }
// "before": the signature only works (or only makes sense) before the deadline. "after": it opens at the deadline.
const RULES: Record<string, Rule> = {
  'deliver_by:seller': { when: 'before', label: 'Submit your work', detail: 'Submit before the deadline.' },
  'review_ends:buyer': { when: 'before', label: 'Approve or dispute', detail: 'Check the delivered work, then decide.' },
  'respond_by:seller': { when: 'before', label: 'Accept or contest', detail: 'If you do neither in time, the buyer is refunded.' },
  'bidding_ends:buyer': { when: 'before', label: 'Choose a bid', detail: 'The listing closes without a hire if you do not.' },
  'refund_opens:buyer': { when: 'after', label: 'Claim your refund', detail: 'The delivery deadline has passed.' },
  'expires:buyer': { when: 'after', label: 'Claim your refund', detail: 'The job has expired.' },
  'refund_if_uncontested:buyer': { when: 'after', label: 'Finalize the rejection', detail: 'The seller did not contest, so you can be refunded.' },
  'auto_release:seller': { when: 'after', label: 'Release your payment', detail: 'The buyer did not respond in the review window.' },
  'decision_by:buyer': { when: 'after', label: 'Finalize the dispute', detail: 'The decision window has passed.' },
  'decision_by:seller': { when: 'after', label: 'Finalize the dispute', detail: 'The decision window has passed.' },
}

/** `listingsWithBids` limits "choose a bid" to listings that have at least one bid. */
export function actionsFor(list: Deadline[], listingsWithBids: ReadonlySet<string>): Action[] {
  const out: Action[] = []
  for (const d of list) {
    const rule = RULES[`${d.kind}:${d.role}`]
    if (!rule || (rule.when === 'after') !== d.due) continue
    if (d.kind === 'bidding_ends' && !listingsWithBids.has(d.listingId ?? '')) continue
    out.push({ id: d.id, label: rule.label, detail: rule.detail, title: d.title, at: d.at, due: d.due, to: d.jobId ? `/job/${d.jobId}` : `/listing/${d.listingId}` })
  }
  return out.sort((a, b) => (Number(b.due) - Number(a.due)) || (a.at - b.at))
}
