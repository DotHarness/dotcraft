import { useCallback, useEffect, useRef, type RefObject } from 'react'
import type { PetProjection } from '../../pet/gpu/projection'
import type { PetRect } from '../../../shared/desktopPet'
import { PET_EDGE_HANDOFF, petEdgeArmed, petEdgeCue, petEdgeDistance } from '../../../shared/desktopPet'
import { useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import {
  adoptPetSource, petSourceCommand, petSourceDetached, petSourceOwner, petSourceSeat,
  releasePetSource, startPetSource, type PetSourceBinding, type PetSourceSurface
} from './desktopPetSource'
import { prefersReducedMotion } from '../../utils/appearance'
import { usePetActivity } from './usePetActivity'
import { createPetReadyCue, playPetSeatReturn, type PetReadyCue, type PetSeatReturnPlayback } from './petSeatReturn'

const CUE_START = 24
// The composer character's parent is scaled to 0.75.
const SEAT_SCALE = 0.75

export interface DesktopPetSourceOptions {
  threadId: string | null
  mascotName: string
  project: (value: PetProjection) => void
}

export function useDesktopPet(
  root: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  surface: PetSourceSurface,
  options: DesktopPetSourceOptions
): (() => void) | null {
  const putOnDesktop = useRef<(() => void) | null>(null)
  const replaced = useDesktopPluginRegistry(state => state.surfaces.some(surface => surface.surface === 'composer.mascot' && surface.kind === 'replace'))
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
      project: options.project,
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
    putOnDesktop.current = () => {
      if (petSourceDetached() || owns()) return
      finishLanding()
      const seat = petSourceSeat(element)
      if (!seat) return
      savedFocus = document.activeElement as HTMLElement
      startPetSource(binding, { seat, pointerHeld: false, point: { x: seat.x + seat.width / 2, y: seat.y + seat.height / 2 } })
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
      const center = { x: drag.seat.x + drag.seat.width / 2, y: drag.seat.y + drag.seat.height / 2 }
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const edge = petEdgeDistance({ x: center.x + x, y: center.y + y }, viewport, center)
      drag.armed = drag.distance >= CUE_START && petEdgeArmed(edge, drag.armed)
      element.dataset.petDrag = drag.armed ? 'armed' : 'dragging'
      if (!lifted) {
        lifted = true
        if (drag.stage) lift(drag.stage)
      }
      drag.mascot.style.translate = `${x / SEAT_SCALE}px ${y / SEAT_SCALE}px`
      const progress = drag.distance >= CUE_START ? petEdgeCue(edge) : 0
      if (progress > 0 || drag.armed) {
        cue ??= createPetReadyCue()
        cue.update(progress, drag.armed, { x: center.x + x, y: center.y + y })
      } else clearCue()
      // The window cannot draw past its own edge, so touching one hands the character over while held.
      if (drag.distance >= CUE_START && petEdgeDistance({ x: event.clientX, y: event.clientY }, viewport) <= PET_EDGE_HANDOFF) detach(event, true)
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
      putOnDesktop.current = null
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
  }, [root, enabled, activity, options.project])
  const put = useCallback(() => putOnDesktop.current?.(), [])
  return enabled && !replaced && window.api?.desktopPet ? put : null
}
