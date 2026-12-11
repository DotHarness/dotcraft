import { useEffect, useRef, type RefObject } from 'react'
import type { PetRect } from '../../../shared/desktopPet'
import { inPetDetachZone } from '../../../shared/desktopPet'
import { useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import {
  adoptPetSource, petSourceCommand, petSourceDetached, petSourceOwner, petSourceSeat,
  releasePetSource, startPetSource, type PetSourceBinding, type PetSourceSurface
} from './desktopPetSource'
import { prefersReducedMotion } from '../../utils/appearance'
import { usePetActivity } from './usePetActivity'
import { createPetReadyCue, playPetSeatReturn, type PetReadyCue, type PetSeatReturnPlayback } from './petSeatReturn'

const DETACH_DISTANCE = 112
const REARM_DISTANCE = DETACH_DISTANCE - 18
const CUE_START = 24
// The composer character's parent is scaled to 0.75.
const SEAT_SCALE = 0.75

export interface DesktopPetSourceOptions {
  threadId: string | null
  mascotName: string
}

export function useDesktopPet(
  root: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  surface: PetSourceSurface,
  options: DesktopPetSourceOptions
): void {
  const latest = useRef(surface)
  latest.current = surface
  const name = useRef(options.mascotName)
  name.current = options.mascotName
  const threadId = useRef(options.threadId)
  threadId.current = options.threadId
  const activity = usePetActivity(options.threadId)
  useEffect(() => {
    const element = root.current
    if (!enabled || !element || !window.api?.desktopPet) return
    let sourcePointer: number | null = null
    let drag: { id: number; x: number; y: number; seat: PetRect; mascot: HTMLElement; stage: HTMLElement | null; distance: number; armed: boolean; offset: { x: number; y: number } } | null = null
    let cue: PetReadyCue | null = null
    let landing: { playback: PetSeatReturnPlayback; mascot: HTMLElement; stage: HTMLElement | null } | null = null
    let savedFocus: HTMLElement | null = null
    let suppressClick = false
    let lifted = false
    const releaseSourcePointer = (): void => {
      const pointer = sourcePointer
      sourcePointer = null
      if (pointer !== null && element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer)
    }
    // The columns around the composer clip overflow, so the held character rides on the viewport instead.
    const lift = (stage: HTMLElement): void => {
      const base = stage.offsetParent?.getBoundingClientRect()
      stage.style.width = `${stage.offsetWidth}px`
      stage.style.height = `${stage.offsetHeight}px`
      stage.style.left = `${(base?.left ?? 0) + stage.offsetLeft}px`
      stage.style.top = `${(base?.top ?? 0) + stage.offsetTop}px`
      stage.style.position = 'fixed'
    }
    const settle = (mascot: HTMLElement, stage: HTMLElement | null): void => {
      mascot.style.removeProperty('translate')
      mascot.style.removeProperty('transition')
      for (const property of ['position', 'left', 'top', 'width', 'height']) stage?.style.removeProperty(property)
    }
    const clearCue = (): void => {
      cue?.remove()
      cue = null
    }
    const finishLanding = (): void => {
      if (!landing) return
      const { playback, mascot, stage } = landing
      landing = null
      playback.cancel()
      settle(mascot, stage)
      element.removeAttribute('data-pet-drag')
    }
    const reset = (): void => {
      finishLanding()
      clearCue()
      if (drag) settle(drag.mascot, drag.stage)
      drag = null
      lifted = false
      element.removeAttribute('data-pet-drag')
    }
    const binding: PetSourceBinding = {
      root: element,
      surface: () => latest.current,
      name: () => name.current,
      threadId: () => threadId.current,
      activity,
      reset,
      release: restoreFocus => { releaseSourcePointer(); if (restoreFocus) savedFocus?.focus() }
    }
    const owns = (): boolean => petSourceOwner() === binding
    adoptPetSource(binding)
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || petSourceDetached() || owns()) return
      if (useDesktopPluginRegistry.getState().surfaces.some(surface => surface.surface === 'composer.mascot' && surface.kind === 'replace')) return
      const target = (event.target as Element).closest<HTMLElement>('.composer-mascot-jelly')
      if (!target) return
      // Seat a character grabbed mid-landing before measuring the seat.
      finishLanding()
      const seat = petSourceSeat(element)
      if (!seat) return
      savedFocus = document.activeElement as HTMLElement
      drag = {
        id: event.pointerId, x: event.clientX, y: event.clientY, seat, mascot: target, distance: 0, armed: false, offset: { x: 0, y: 0 },
        stage: target.closest<HTMLElement>('.composer-mascot-stage')
      }
    }
    const detach = (event: PointerEvent, pointerHeld: boolean): void => {
      if (!drag || owns()) return
      clearCue()
      sourcePointer = pointerHeld ? event.pointerId : null
      startPetSource(binding, { seat: drag.seat, pointerHeld,
        point: { x: drag.seat.x + drag.seat.width / 2 + event.clientX - drag.x,
          y: drag.seat.y + drag.seat.height / 2 + event.clientY - drag.y } })
    }
    const move = (event: PointerEvent): void => {
      if (owns()) {
        if (sourcePointer === event.pointerId) petSourceCommand({ type: 'source-drag', stage: 'move' })
        return
      }
      if (!drag || drag.id !== event.pointerId) return
      const x = event.clientX - drag.x
      const y = event.clientY - drag.y
      drag.distance = Math.hypot(x, y)
      if (drag.distance < 5) return
      drag.offset = { x, y }
      suppressClick = true
      if (!element.hasPointerCapture(event.pointerId)) element.setPointerCapture(event.pointerId)
      event.preventDefault()
      drag.armed = drag.armed ? drag.distance >= REARM_DISTANCE : drag.distance >= DETACH_DISTANCE
      element.dataset.petDrag = drag.armed ? 'armed' : 'dragging'
      if (!lifted) {
        lifted = true
        if (drag.stage) lift(drag.stage)
      }
      const center = { x: drag.seat.x + drag.seat.width / 2, y: drag.seat.y + drag.seat.height / 2 }
      drag.mascot.style.translate = `${x / SEAT_SCALE}px ${y / SEAT_SCALE}px`
      if (drag.distance >= CUE_START) {
        cue ??= createPetReadyCue()
        cue.update((drag.distance - CUE_START) / (DETACH_DISTANCE - CUE_START), drag.armed, { x: center.x + x, y: center.y + y })
      } else clearCue()
      if (drag.distance >= CUE_START && inPetDetachZone({ x: center.x + x, y: center.y + y },
        { width: window.innerWidth, height: window.innerHeight })) detach(event, true)
    }
    const returnToSeat = (): void => {
      if (!drag || drag.distance < 5 || prefersReducedMotion() || typeof drag.mascot.animate !== 'function') {
        reset()
        return
      }
      const { mascot, stage, offset } = drag
      clearCue()
      drag = null
      lifted = false
      element.dataset.petDrag = 'returning'
      const playback = playPetSeatReturn(mascot, offset, SEAT_SCALE, () => {
        settle(mascot, stage)
        element.removeAttribute('data-pet-drag')
      })
      landing = { playback, mascot, stage }
      void playback.finished.then(() => { if (landing?.playback === playback) landing = null })
    }
    const end = (event: PointerEvent): void => {
      if (sourcePointer === event.pointerId) {
        sourcePointer = null
        petSourceCommand({ type: 'source-drag', stage: 'end' })
        reset()
        if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
        return
      }
      if (owns()) return
      if (!drag || drag.id !== event.pointerId) return
      if (drag.armed && event.type === 'pointerup') {
        detach(event, false)
      } else returnToSeat()
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && (drag || sourcePointer !== null)) { event.preventDefault(); if (owns()) petSourceCommand({ type: 'return' }); else returnToSeat() }
    }
    const click = (event: MouseEvent): void => {
      if (owns() || suppressClick) { event.preventDefault(); event.stopPropagation() }
      suppressClick = false
    }
    element.addEventListener('pointerdown', down, true)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
    element.addEventListener('lostpointercapture', end)
    element.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    return () => {
      if (sourcePointer !== null && owns()) petSourceCommand({ type: 'source-drag', stage: 'end' })
      releasePetSource(binding)
      reset()
      element.removeEventListener('pointerdown', down, true)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', end)
      element.removeEventListener('pointercancel', end)
      element.removeEventListener('lostpointercapture', end)
      element.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [root, enabled, activity])
}
