import { lockSharedAnimationClock } from '@dotcraft/avatar/react'
import type { PetHandoff } from '../../../shared/desktopPet'
import { fadeForHandoff } from './petHandoff'

function relockHomeMascot(): void {
  document.querySelectorAll('[data-composer-mascot-motion]').forEach(lockSharedAnimationClock)
}

async function revealHomeMascot(handoff: PetHandoff | undefined): Promise<void> {
  const fades = handoff ? Array.from(document.querySelectorAll('[data-composer-mascot-motion]'), element => fadeForHandoff(element, 0, 1, handoff)) : []
  await Promise.all(fades.map(fade => fade.finished.catch(() => {})))
  fades.forEach(fade => fade.cancel())
  requestAnimationFrame(() => requestAnimationFrame(() => void window.api.desktopPet.command({ type: 'shown' })))
}

export function observeDesktopPetOwnership(): () => void {
  return window.api?.desktopPet?.onEvent(event => {
    if (event.type === 'return-seat') relockHomeMascot()
    if (event.type === 'ownership') {
      if (!event.detached) relockHomeMascot()
      document.documentElement.toggleAttribute('data-desktop-pet-detached', event.detached)
      if (!event.detached) void revealHomeMascot(event.handoff)
    } else if (event.type === 'return-seat' && !document.querySelector('[data-pet-owner]')) {
      const mascot = Array.from(document.querySelectorAll<HTMLElement>('.composer-mascot-jelly'))
        .find(element => element.getBoundingClientRect().width > 0)
      const rect = mascot?.getBoundingClientRect()
      void window.api.desktopPet.command({ type: 'seat', seat: rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null })
    }
  }) ?? (() => {})
}
