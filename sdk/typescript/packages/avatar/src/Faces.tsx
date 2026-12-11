import type { JSX } from 'react'

function ProfileFace({ kind, mark, accent }: { kind: number; mark: string; accent: string }) {
  return <g className={kind === 0 ? undefined : 'dca-part-eyes'} data-profile-face={kind} strokeLinecap="round" strokeLinejoin="round">
    {kind === 0 && <><g className="dca-part-eyes"><path d="M384 562 478 626 384 690" stroke={mark} strokeWidth="44" /></g><path className="dca-part-caret" d="M524 688h120" stroke={accent} strokeWidth="34" /></>}
    {kind === 1 && <><path d="M376 576 452 618 376 660M648 576 572 618 648 660" stroke={mark} strokeWidth="38" /><path d="M474 696q38 26 76 0" stroke={mark} strokeWidth="28" /></>}
    {kind === 2 && <><path d="M389 612h58M577 612h58" stroke={mark} strokeWidth="30" /><path d="M493 700h42" stroke={mark} strokeWidth="20" /></>}
    {kind === 3 && <><rect x="381" y="581" width="45" height="87" rx="16" fill={mark} /><rect x="598" y="581" width="45" height="87" rx="16" fill={mark} /><path d="M487 700h50" stroke={mark} strokeWidth="22" /></>}
    {kind === 4 && <><rect x="378" y="568" width="64" height="98" rx="32" fill={mark} /><circle cx="612" cy="618" r="28" fill={mark} /><path d="M484 696q28 20 56 0" stroke={mark} strokeWidth="26" /></>}
  </g>
}
export function Faces({ mark, accent, baseFace = 0 }: { mark: string; accent: string; baseFace?: number }): JSX.Element {
  return (
    <>
      <g className="dca-part-face dca-part-face-neutral"><ProfileFace kind={baseFace} mark={mark} accent={accent} /></g>
      <g className="dca-part-face dca-part-face-happy">
        <g className="dca-part-eyes">
          <path d="M376 576 452 618 376 660" stroke={mark} strokeWidth="38" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M648 576 572 618 648 660" stroke={mark} strokeWidth="38" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <path d="M470 698q42 28 84 0" stroke={accent} strokeWidth="28" strokeLinecap="round" fill="none" />
      </g>
      <g className="dca-part-face dca-part-face-operator">
        <g className="dca-part-eyes">
          <rect x="381" y="581" width="45" height="87" rx="16" fill={mark} />
          <rect x="598" y="581" width="45" height="87" rx="16" fill={mark} />
        </g>
        <path d="M487 700h50" stroke={accent} strokeWidth="22" strokeLinecap="round" />
      </g>
      <g className="dca-part-face dca-part-face-sleep">
        <path d="M373 618c26 20 56 20 82 0" stroke={mark} strokeWidth="26" strokeLinecap="round" fill="none" />
        <path d="M569 618c26 20 56 20 82 0" stroke={mark} strokeWidth="26" strokeLinecap="round" fill="none" />
        <path d="M488 704h48" stroke={accent} strokeWidth="20" strokeLinecap="round" />
      </g>
    </>
  )
}
