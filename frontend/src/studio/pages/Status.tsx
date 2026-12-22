import { useNow } from '../../v2/ui'
import { isMeta } from '../data'
import { QueryState, useSnap } from '../hooks'
import { isIdentities } from '../identity'
import { ago, dataAge, isStale } from '../logic'

const Row = ({ label, value }: { label: string; value: string }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--border)' }}>
    <dt style={{ color: 'var(--text-2)' }}>{label}</dt>
    <dd className="num" style={{ margin: 0, wordBreak: 'break-word' }}>{value}</dd>
  </div>
)

/** What the published data covers and whether the indexer is keeping up. Read from the snapshot files only. */
export default function Status() {
  const meta = useSnap('meta.json', isMeta)
  const identities = useSnap('identities.json', isIdentities)
  const now = useNow(60_000)
  if (!meta.data) return <QueryState q={meta} what="indexer status" />
  const m = meta.data
  const state = m.behind ? 'Catching up on older blocks' : isStale(m, now) ? 'Data is older than expected' : 'Up to date at the last update'
  const id = identities.data
  return (
    <section>
      <h2 className="dash-h">Indexer status</h2>
      <p role="status">{state}</p>
      <dl className="card" style={{ padding: '4px 16px', margin: 0 }}>
        <Row label="Last update" value={`${ago(dataAge(m, now))} (${new Date(m.generatedAt * 1000).toLocaleString()})`} />
        <Row label="Read through block" value={m.lastBlock} />
        {m.head && <Row label="Chain head at that update" value={m.head} />}
        <Row label="Jobs / listings indexed" value={`${m.counts.jobs} / ${m.counts.listings}`} />
        {m.lastError && <Row label="Last indexer error" value={m.lastError} />}
        <Row label="Identity scan" value={id ? `${id.behind ? 'catching up' : 'caught up'}${id.lastBlock ? `, block ${id.lastBlock}` : ''}` : 'not available'} />
        {id?.lastError && <Row label="Identity scan error" value={id.lastError} />}
      </dl>
      <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-sm)' }}>These figures come from the published data files, not a live chain call. An update that only moves the block number may be held back for up to 2 hours.</p>
    </section>
  )
}
