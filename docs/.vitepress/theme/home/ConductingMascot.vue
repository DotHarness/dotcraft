<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CONDUCT_STORY_CHANNELS, CONDUCT_STORY_DURATION, conductStoryKeyframes, type ConductStoryChannel } from '../../../../sdk/typescript/packages/avatar/src/conductStory'
import { reducedMotion } from './home'

const props = defineProps<{ markup: string; opening: number }>()
const root = ref<HTMLElement>()
const FERMATA_MS = 16480
const CRESCENDO_MS = 10440
let story: Animation[] = []
let seen: IntersectionObserver | undefined

onMounted(() => {
  const mascot = root.value
  if (!mascot) return
  const still = reducedMotion()
  for (const channel of Object.keys(CONDUCT_STORY_CHANNELS) as ConductStoryChannel[]) {
    const { selector } = CONDUCT_STORY_CHANNELS[channel]
    for (const part of mascot.querySelectorAll(selector)) {
      const animation = part.animate(conductStoryKeyframes(channel), { duration: CONDUCT_STORY_DURATION, iterations: Infinity })
      animation.pause()
      animation.currentTime = still ? FERMATA_MS : CRESCENDO_MS
      story.push(animation)
    }
  }
  if (still) return
  seen = new IntersectionObserver(([entry]) => {
    for (const animation of story) entry.isIntersecting ? animation.play() : animation.pause()
  }, { threshold: 0.6 })
  seen.observe(mascot)
})

watch(() => props.opening, () => {
  for (const animation of story) if (animation.playState === 'running') animation.currentTime = CRESCENDO_MS
})

onBeforeUnmount(() => {
  seen?.disconnect()
  for (const animation of story) animation.cancel()
  story = []
})
</script>

<template>
  <span ref="root" class="dc-robot" aria-hidden="true" v-html="markup" />
</template>
