import type { JSX } from 'react'

export function ProviderName({ name, serviceName, dimmed = false }: {
  name: string
  serviceName?: string
  dimmed?: boolean
}): JSX.Element {
  return (
    <>
      {name}
      {serviceName && (
        <>
          {' '}
          <span style={{ marginInlineStart: 3, color: dimmed ? 'var(--text-dimmed)' : 'var(--text-secondary)' }}>
            {serviceName}
          </span>
        </>
      )}
    </>
  )
}
