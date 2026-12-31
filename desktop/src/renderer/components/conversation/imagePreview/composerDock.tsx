import { createContext, useContext, useMemo, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from './composerDock.module.css'

export interface ComposerDockHandle {
  readonly threadId: string
  readonly workspacePath: string
  readonly remoteWorkspace: boolean
  lend(slot: HTMLElement): () => void
  focus(): void
}

interface ComposerDockHost extends ComposerDockHandle {
  readonly host: HTMLElement
  setHome(home: HTMLElement | null): void
}

export const ComposerDockContext = createContext<ComposerDockHandle | null>(null)
const ComposerDockHostContext = createContext<ComposerDockHost | null>(null)

type MovableParent = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }

function place(host: HTMLElement, parent: MovableParent): void {
  if (parent.moveBefore && host.isConnected && parent.isConnected) parent.moveBefore(host, null)
  else parent.append(host)
}

export function ComposerDockProvider({ threadId, workspacePath, remoteWorkspace, children }: {
  threadId: string
  workspacePath: string
  remoteWorkspace: boolean
  children: ReactNode
}): JSX.Element {
  const [dock] = useState(() => {
    const host = document.createElement('div')
    host.className = styles.host
    let home: HTMLElement | null = null
    let slot: HTMLElement | null = null
    return {
      host,
      setHome(next: HTMLElement | null): void {
        home = next
        if (home && !slot) place(host, home)
      },
      lend(next: HTMLElement): () => void {
        if (home) home.style.minHeight = `${host.offsetHeight}px`
        slot = next
        place(host, next)
        return () => {
          if (slot !== next) return
          slot = null
          if (!home) {
            host.remove()
            return
          }
          home.style.minHeight = ''
          place(host, home)
        }
      },
      focus(): void {
        const editor = host.querySelector<HTMLElement>('[contenteditable="true"]')
        if (!editor) return
        editor.focus()
        const selection = window.getSelection()
        selection?.selectAllChildren(editor)
        selection?.collapseToEnd()
      }
    }
  })
  const value = useMemo(
    () => ({ ...dock, threadId, workspacePath, remoteWorkspace }),
    [dock, remoteWorkspace, threadId, workspacePath]
  )
  return (
    <ComposerDockHostContext.Provider value={value}>
      <ComposerDockContext.Provider value={value}>{children}</ComposerDockContext.Provider>
    </ComposerDockHostContext.Provider>
  )
}

export function ComposerDock({ children }: { children: ReactNode }): JSX.Element {
  const { host, setHome } = useContext(ComposerDockHostContext)!
  // The home precedes the portal so the host is in the document before the composer's layout effects run.
  return (
    <>
      <div ref={setHome} className={styles.home} />
      {createPortal(children, host)}
    </>
  )
}
