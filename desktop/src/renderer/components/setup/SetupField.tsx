import type { JSX, ReactNode } from 'react'

export function SetupField({ label, error, children }: { label: string; error?: string | null; children: ReactNode }): JSX.Element {
  return (
    <label className="workspace-setup__field">
      <span className="workspace-setup__field-label">{label}</span>
      {children}
      {error ? <span className="workspace-setup__field-error">{error}</span> : null}
    </label>
  )
}
