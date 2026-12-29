import type { PetHandoff } from '../../../shared/desktopPet'

export function fadeForHandoff(element: Element, from: number, to: number, handoff: PetHandoff): Animation {
  return element.animate([{ opacity: from }, { opacity: to }], { duration: Math.max(handoff.duration, 1), fill: 'both' })
}
