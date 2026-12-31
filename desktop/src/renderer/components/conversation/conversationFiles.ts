import { createContext } from 'react'
import type { FileNavigationHint, ViewerImage } from '../../../shared/viewer/types'
import type { FileReveal } from '../../stores/detailPanelStore'
import type { WebLinkDestination } from '../../utils/webLinks'

export interface ConversationFile {
  readonly absolutePath: string
  readonly hint?: FileNavigationHint
  readonly reveal?: FileReveal
}

/** Without `open`, the chat's files cannot be read. */
export interface ConversationFiles {
  readonly workspacePath: string
  readonly open?: (file: ConversationFile) => void
  readonly openImage: (image: ViewerImage) => void
  readonly webDestination?: WebLinkDestination
}

export const ConversationFilesContext = createContext<ConversationFiles | null>(null)
