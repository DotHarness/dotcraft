import type { UsageRange } from '../../../stores/usageStore'
import { SegmentedControl, type SegmentedOption } from '../ui/SegmentedControl'
import type { TFn } from './usageLabels'

export function RangeToggle({
  value,
  onChange,
  t
}: {
  value: UsageRange
  onChange: (range: UsageRange) => void
  t: TFn
}): JSX.Element {
  const options: SegmentedOption<UsageRange>[] = [
    { value: '7d', label: t('settings.usage.range.7d') },
    { value: '30d', label: t('settings.usage.range.30d') }
  ]
  return <SegmentedControl value={value} options={options} onChange={onChange} ariaLabel={t('settings.usage.range.label')} />
}
