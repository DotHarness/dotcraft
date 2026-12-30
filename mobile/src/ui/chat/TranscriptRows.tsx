import { memo, useEffect } from 'react'
import { View } from 'react-native'
import { canBeEmpty, type TranscriptRow } from '../../core/offscreenLines'
import type { TranscriptEntry } from '../../core/transcript'
import { TranscriptLine } from './Transcript'
import type { LineEvents } from './useOffscreenLines'

const MountedLine = memo(function MountedLine({
  entry,
  previous,
  workspacePath,
  onLine,
}: {
  entry: TranscriptEntry
  previous?: TranscriptEntry
  workspacePath: string | null
  onLine: LineEvents
}) {
  useEffect(() => onLine.update(entry), [entry, onLine])
  const keep = () => onLine.keep(entry.id)
  return (
    <View
      collapsable={false}
      onLayout={({ nativeEvent }) => onLine.measure(entry, nativeEvent.layout.height)}
      onTouchEnd={keep}
      onPointerUp={keep}
    >
      <TranscriptLine entry={entry} previous={previous} workspacePath={workspacePath} />
    </View>
  )
})

export function TranscriptRows({ rows, workspacePath, onLine }: { rows: TranscriptRow[]; workspacePath: string | null; onLine: LineEvents }) {
  return rows.map((row) =>
    row.kind === 'space' ? (
      <View key={row.id} collapsable={false} style={{ height: row.height }} />
    ) : canBeEmpty(row.entry) ? (
      <TranscriptLine key={row.entry.id} entry={row.entry} previous={row.previous} workspacePath={workspacePath} />
    ) : (
      <MountedLine key={row.entry.id} entry={row.entry} previous={row.previous} workspacePath={workspacePath} onLine={onLine} />
    ),
  )
}
