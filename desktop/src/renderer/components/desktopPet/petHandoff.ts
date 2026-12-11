import type { PetHandoff } from '../../../shared/desktopPet'

export function fadeForHandoff(element: Element, from: number, to: number, handoff: PetHandoff): Animation {
  const animation = element.animate([{ opacity: from }, { opacity: to }], { duration: Math.max(handoff.duration, 1), fill: 'both' })
  animation.startTime = Number(document.timeline.currentTime) + handoff.at - Date.now()
  return animation
}
