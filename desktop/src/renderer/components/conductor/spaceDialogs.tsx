import { create } from 'zustand'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { ConductorSpaceDialog } from './ConductorSpaceDialog'
import { SpaceSettingsDialog, type SpaceSettingsSection } from './SpaceSettingsDialog'

type SpaceDialog = { kind: 'new' } | { kind: 'settings'; record: OwnedThreadRecord; section?: SpaceSettingsSection }

const useSpaceDialogStore = create<{ dialog: SpaceDialog | null }>(() => ({ dialog: null }))

export function openNewSpace(): void {
  useSpaceDialogStore.setState({ dialog: { kind: 'new' } })
}

export function openSpaceSettings(record: OwnedThreadRecord, section?: SpaceSettingsSection): void {
  useSpaceDialogStore.setState({ dialog: { kind: 'settings', record, section } })
}

export function SpaceDialogHost(): JSX.Element | null {
  const dialog = useSpaceDialogStore((state) => state.dialog)
  if (!dialog) return null
  const close = (): void => useSpaceDialogStore.setState({ dialog: null })
  return dialog.kind === 'settings'
    ? <SpaceSettingsDialog record={dialog.record} section={dialog.section} onClose={close} />
    : <ConductorSpaceDialog onClose={close} />
}
