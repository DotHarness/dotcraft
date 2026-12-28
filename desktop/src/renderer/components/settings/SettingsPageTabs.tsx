import { useContext, type ComponentProps, type JSX } from 'react'
import { SettingsScrollToTopContext } from './settingsHeaderSlot'
import { SegmentedControl } from './ui/SegmentedControl'

export function SettingsPageTabs<T extends string>({ onChange, ...props }: ComponentProps<typeof SegmentedControl<T>>): JSX.Element {
  const scrollToTop = useContext(SettingsScrollToTopContext)
  return (
    <SegmentedControl<T>
      {...props}
      onChange={(value) => {
        onChange(value)
        scrollToTop()
      }}
    />
  )
}
