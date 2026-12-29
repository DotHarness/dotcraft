import { useState } from 'react'
import { SegmentedControl } from '@renderer/components/settings/ui/SegmentedControl'
import { Button } from '@renderer/components/ui/Button'
import { Message, RangePage } from '../components/parts'
import { TurnTable } from '../components/TurnTable'
import type { TurnPage } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useFilters } from '../lib/filters'
import { rangeReader, useRangeLoad } from '../lib/useLoad'

const STATUSES = ['all', 'completed', 'failed', 'cancelled'] as const

export function TurnsPage() {
  const { copy } = useObservatory()
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all')
  const params: Record<string, string> = status === 'all' ? {} : { status }
  const state = useRangeLoad(async ({ get }) => ({ first: await get<TurnPage>('turns', { params }) }), status)
  return (
    <RangePage
      title={copy.nav.turns}
      state={state}
      toolbar={(
        <div className="obs-toolbar">
          <SegmentedControl
            value={status}
            ariaLabel={copy.status}
            options={STATUSES.map((value) => ({ value, label: copy.statuses[value] }))}
            onChange={setStatus}
          />
        </div>
      )}
    >
      {(data) => {
        if (!data) return <TurnTable />
        if (data.first.items.length === 0) return <Message>{copy.turnsEmpty}</Message>
        return <TurnPages first={data.first} params={params} />
      }}
    </RangePage>
  )
}

/** Belongs to one first page: a new one starts over. */
interface EarlierTurns {
  first: TurnPage
  pages: TurnPage[]
  status: 'idle' | 'loading' | 'failed'
}

function TurnPages({ first, params }: { first: TurnPage; params: Record<string, string> }) {
  const { copy, request } = useObservatory()
  const [filters] = useFilters()
  const [earlier, setEarlier] = useState<EarlierTurns>({ first, pages: [], status: 'idle' })
  const { pages, status } = earlier.first === first ? earlier : { pages: [], status: 'idle' }
  const before = (pages.at(-1) ?? first).nextBefore

  const showEarlier = async (cursor: string) => {
    setEarlier({ first, pages, status: 'loading' })
    try {
      const { get } = rangeReader(filters, request, new AbortController().signal)
      const page = await get<TurnPage>('turns', { params: { ...params, before: cursor } })
      setEarlier({ first, pages: [...pages, page], status: 'idle' })
    } catch {
      setEarlier({ first, pages, status: 'failed' })
    }
  }

  return (
    <>
      <TurnTable turns={[first, ...pages].flatMap((page) => page.items)} />
      {before ? (
        <div className="obs-more">
          {status === 'failed' ? <span role="alert">{copy.loadFailed}</span> : null}
          <Button variant="ghost" loading={status === 'loading'} onClick={() => void showEarlier(before)}>
            {status === 'failed' ? copy.retry : copy.earlier}
          </Button>
        </div>
      ) : null}
    </>
  )
}
