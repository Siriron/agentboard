import { useQuery } from '@tanstack/react-query'
import { Empty, ErrorBox, Loading } from '../v2/ui'
import { fetchSnapshot, NotPublishedError } from './data'

/** One published snapshot file, cached for two minutes. A missing file is not retried. */
export function useSnap<T>(name: string, guard: (v: unknown) => v is T) {
  return useQuery({
    queryKey: ['studio', name],
    queryFn: () => fetchSnapshot(name, guard),
    staleTime: 120_000,
    retry: (n, e) => !(e instanceof NotPublishedError) && n < 1,
  })
}

/** Renders the loading, unpublished or error state for a query, or null once data is ready. */
export function QueryState({ q, what }: { q: { isLoading: boolean; error: unknown; refetch: () => unknown }; what: string }) {
  if (q.isLoading) return <Loading what={what} />
  if (q.error instanceof NotPublishedError) {
    return <Empty expression="idle" title="No data published yet">The Studio indexer has not produced its first snapshot. It runs on a schedule, so check back shortly.</Empty>
  }
  if (q.error) return <ErrorBox error={q.error} retry={() => { void q.refetch() }} />
  return null
}
