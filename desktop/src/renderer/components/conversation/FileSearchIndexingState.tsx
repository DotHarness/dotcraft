import type { CSSProperties } from 'react'

export function FileSearchIndexingState({ label }: { label: string }): JSX.Element {
  return (
    <div style={indexingContainerStyle}>
      <style>{indexingAnimationCss}</style>
      <div style={indexingLabelStyle}>{label}</div>
      <div
        role="progressbar"
        aria-label={label}
        aria-busy="true"
        style={progressTrackStyle}
      >
        <div style={progressFillStyle} />
      </div>
      <div style={skeletonStackStyle} aria-hidden="true">
        {[0, 1, 2].map((row) => (
          <div key={row} style={skeletonRowStyle}>
            <div style={{ ...skeletonBlockStyle, width: row === 0 ? '42%' : row === 1 ? '34%' : '48%' }} />
            <div style={{ ...skeletonBlockStyle, width: row === 0 ? '26%' : row === 1 ? '32%' : '20%', marginLeft: 'auto', opacity: 0.7 }} />
          </div>
        ))}
      </div>
    </div>
  )
}

const indexingAnimationCss = `
@keyframes file-search-progress {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(260%); }
}
@keyframes file-search-skeleton-pulse {
  0%, 100% { opacity: 0.38; }
  50% { opacity: 0.78; }
}
`

const indexingContainerStyle: CSSProperties = {
  padding: '8px 12px 10px',
  display: 'flex',
  flexDirection: 'column',
  gap: '8px'
}

const indexingLabelStyle: CSSProperties = {
  fontSize: '12px',
  color: 'var(--text-dimmed)'
}

const progressTrackStyle: CSSProperties = {
  position: 'relative',
  height: '3px',
  overflow: 'hidden',
  borderRadius: '999px',
  background: 'var(--bg-tertiary)'
}

const progressFillStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '38%',
  borderRadius: '999px',
  background: 'var(--accent)',
  animation: 'file-search-progress 1.15s ease-in-out infinite'
}

const skeletonStackStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px'
}

const skeletonRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  height: '18px'
}

const skeletonBlockStyle: CSSProperties = {
  height: '10px',
  borderRadius: '4px',
  background: 'var(--border-default)',
  animation: 'file-search-skeleton-pulse 1.2s ease-in-out infinite'
}
