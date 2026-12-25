<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Locale } from '../home/copy'
import { reducedMotion } from '../home/home'
import LiveMascot from '../home/LiveMascot.vue'
import Shot from '../components/Shot.vue'
import { data } from './changelog.data'
import type { Entry } from './entries'

const FRAME_MS = 3800
const props = defineProps<{ scene: Entry['scene']; title: string; locale: Locale; index: number }>()
const root = ref<HTMLElement>()
const at = ref(0)
let timer = 0
let seen: IntersectionObserver | undefined

const frames = props.scene.kind === 'frames' ? props.scene.frames : []

function stop(): void {
  window.clearInterval(timer)
  timer = 0
}

function choose(next: number): void {
  seen?.disconnect()
  stop()
  at.value = next
}

onMounted(() => {
  if (frames.length < 2 || !root.value || reducedMotion()) return
  seen = new IntersectionObserver(([entry]) => {
    stop()
    if (entry.isIntersecting) timer = window.setInterval(() => { at.value = (at.value + 1) % frames.length }, FRAME_MS)
  }, { threshold: 0.6 })
  seen.observe(root.value)
})

onBeforeUnmount(() => {
  seen?.disconnect()
  stop()
})
</script>

<template>
  <div ref="root" class="cl-scene">
    <div class="cl-stage dc-field" :data-kind="scene.kind" :style="{ '--field-x': `${(index * 37) % 101}%` }">
      <template v-if="scene.kind === 'frames'">
        <span
          v-for="(frame, i) in scene.frames"
          :key="frame.shot"
          class="cl-frame"
          :data-active="at === i || undefined"
          :aria-hidden="at !== i"
          :style="{ '--shot-width': `${frame.width / 8.6}%`, '--shot-radius': frame.radius }"
        >
          <Shot :name="`changelog/${frame.shot}`" :alt="frame.label[locale] ? `${title}: ${frame.label[locale]}` : title" />
        </span>
      </template>
      <template v-else-if="scene.kind === 'phones'">
        <Shot v-for="name in scene.shots" :key="name" class="cl-phone" :name="`changelog/${name}`" :alt="title" />
      </template>
      <template v-else>
        <LiveMascot v-for="(pet, i) in data.pets" :key="i" :markup="pet" :size="132" />
      </template>
    </div>
    <div v-if="frames.length > 1" class="cl-steps">
      <button v-for="(frame, i) in frames" :key="frame.shot" type="button" class="dc-button" data-size="sm" :data-variant="at === i ? 'secondary' : 'ghost'" :aria-pressed="at === i" @click="choose(i)">
        {{ frame.label[locale] }}
      </button>
    </div>
  </div>
</template>
