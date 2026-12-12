import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { PlanTab } from '../components/detail/PlanTab'
import { UserMessageBlock } from '../components/conversation/UserMessageBlock'
import { useConversationStore } from '../stores/conversationStore'
import {
  markUserMessageSent,
  resetUserMessageEntranceState,
  USER_MESSAGE_ENTRANCE_DURATION_MS,
  USER_MESSAGE_ENTRANCE_MAX_OFFSET_PX
} from '../utils/userMessageEntrance'
import { installDesktopApiMock } from './desktopApiMock'

function wrap(ui: JSX.Element): JSX.Element {
  return <LocaleProvider loadSettings={false}>{ui}</LocaleProvider>
}

class FakeKeyframeEffect {
  target: Element | null
  keyframes: Keyframe[]
  constructor(target: Element | null, keyframes: Keyframe[] = []) {
    this.target = target
    this.keyframes = keyframes
  }
  setKeyframes(next: Keyframe[] | null): void {
    this.keyframes = Array.isArray(next) ? next : []
  }
}

interface AnimateCall {
  target: HTMLElement
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  animation: { effect: FakeKeyframeEffect; finished: Promise<unknown>; cancel: ReturnType<typeof vi.fn>; resolve: () => void }
}

describe('PlanTab intro and user message entrance animation', () => {
  const originalAnimate = HTMLElement.prototype.animate
  const originalKeyframeEffect = globalThis.KeyframeEffect
  let animateCalls: AnimateCall[] = []

  beforeEach(() => {
    installDesktopApiMock({})
    resetUserMessageEntranceState()
    useConversationStore.getState().reset()
    animateCalls = []

    ;(globalThis as unknown as { KeyframeEffect: typeof FakeKeyframeEffect }).KeyframeEffect = FakeKeyframeEffect
    HTMLElement.prototype.animate = function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions
    ) {
      let resolve!: () => void
      const finished = new Promise<void>((r) => { resolve = r })
      const initialKeyframes = Array.isArray(keyframes) ? keyframes : []
      const effect = new FakeKeyframeEffect(this, initialKeyframes)
      const cancel = vi.fn()
      const animation = { effect, finished, cancel, resolve }
      animateCalls.push({
        target: this,
        keyframes: initialKeyframes,
        options: typeof options === 'number' ? { duration: options } : (options ?? {}),
        animation
      })
      return animation as unknown as Animation
    }
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    resetUserMessageEntranceState()
    HTMLElement.prototype.animate = originalAnimate
    ;(globalThis as unknown as { KeyframeEffect: typeof KeyframeEffect }).KeyframeEffect = originalKeyframeEffect
  })

  it('renders plan.intro when non-empty and omits it when blank', () => {
    useConversationStore.getState().onPlanUpdated({
      intro: 'Check workspace configuration and apply the planned updates.',
      todos: [
        { id: '1', content: 'Check configuration', status: 'completed' },
        { id: '2', content: 'Apply updates', status: 'in_progress' }
      ]
    })

    const { container, rerender } = render(wrap(<PlanTab />))
    expect(screen.getByText('Check workspace configuration and apply the planned updates.')).toBeInTheDocument()

    useConversationStore.getState().onPlanUpdated({
      intro: '   ',
      todos: [{ id: '1', content: 'Single task', status: 'pending' }]
    })
    rerender(wrap(<PlanTab />))
    expect(screen.getByText('Single task')).toBeInTheDocument()
    expect(container.querySelector('p')).toBeNull()
  })

  it('clamps rise distance to composer clearance and re-measures after scroll settles', async () => {
    markUserMessageSent('msg-post-scroll')
    let bubbleBottom = 810

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-composer-card')) {
        return { top: 750, bottom: 840, left: 0, right: 600, width: 600, height: 90, x: 0, y: 750, toJSON: () => ({}) } as DOMRect
      }
      if (this.hasAttribute('data-user-message-id')) {
        return { top: bubbleBottom - 50, bottom: bubbleBottom, left: 0, right: 400, width: 400, height: 50, x: 0, y: bubbleBottom - 50, toJSON: () => ({}) } as DOMRect
      }
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })

    try {
      render(
        wrap(
          <div data-conversation-surface="">
            <UserMessageBlock messageId="local-msg-post-scroll" entranceId="msg-post-scroll" text="Scrolled into view" />
            <div data-composer-card="" />
          </div>
        )
      )

      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0]!.options).toEqual({
        duration: USER_MESSAGE_ENTRANCE_DURATION_MS,
        easing: 'ease-out'
      })
      expect(animateCalls[0]!.keyframes).toEqual([
        { opacity: 0, transform: 'translateY(0px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ])

      bubbleBottom = 736
      await Promise.resolve()

      expect(animateCalls[0]!.animation.effect.keyframes[0]).toEqual({
        opacity: 0,
        transform: 'translateY(6px)'
      })
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('uses the 16px fallback offset without a composer card and skips historical messages', () => {
    render(wrap(<UserMessageBlock messageId="hist-1" entranceId="hist-1" text="Old message" />))
    expect(animateCalls).toHaveLength(0)

    markUserMessageSent('msg-rise-fallback')
    render(wrap(<UserMessageBlock messageId="local-msg-rise-fallback" entranceId="msg-rise-fallback" text="Fresh message" />))
    expect(animateCalls).toHaveLength(1)
    expect(animateCalls[0]!.keyframes[0]).toEqual({
      opacity: 0,
      transform: `translateY(${USER_MESSAGE_ENTRANCE_MAX_OFFSET_PX}px)`
    })
  })

  it('uses fade-only keyframes for mid-turn guidance messages', () => {
    markUserMessageSent('msg-steer-1')

    render(
      wrap(
        <UserMessageBlock
          messageId="steer-1"
          entranceId="msg-steer-1"
          entranceMode="fade"
          text="Switch approach"
        />
      )
    )

    expect(animateCalls).toHaveLength(1)
    expect(animateCalls[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
    expect(animateCalls[0]!.options).toEqual({
      duration: USER_MESSAGE_ENTRANCE_DURATION_MS,
      easing: 'ease-out'
    })
  })

  it('skips animation when prefers-reduced-motion is enabled', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    }))
    markUserMessageSent('msg-reduced')

    try {
      render(wrap(<UserMessageBlock messageId="local-msg-reduced" entranceId="msg-reduced" text="Quiet" />))
      expect(animateCalls).toHaveLength(0)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it('re-targets the running animation seamlessly when optimistic message swaps to confirmed item', () => {
    markUserMessageSent('msg-handoff')
    const { rerender, container } = render(
      wrap(<UserMessageBlock key="local-msg-handoff" messageId="local-msg-handoff" entranceId="msg-handoff" text="Hello" />)
    )

    expect(animateCalls).toHaveLength(1)
    const { animation } = animateCalls[0]!
    const firstEl = container.querySelector('[data-user-message-id="local-msg-handoff"]')
    expect(animation.effect.target).toBe(firstEl)

    rerender(
      wrap(<UserMessageBlock key="server-1" messageId="server-1" entranceId="msg-handoff" text="Hello" />)
    )

    expect(animateCalls).toHaveLength(1)
    const secondEl = container.querySelector('[data-user-message-id="server-1"]')
    expect(animation.effect.target).toBe(secondEl)
    expect(animation.cancel).not.toHaveBeenCalled()
    animation.resolve()
  })
})
