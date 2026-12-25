<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { reducedMotion } from './home'
import { bringToLife, setPose } from './mascotLife'

defineProps<{ markup: string; size: number }>()
const root = ref<HTMLElement>()
let stop: (() => void) | undefined
let settle = 0

function greet(): void {
  if (!stop || !root.value) return
  setPose(root.value, 'greeting')
  window.clearTimeout(settle)
  settle = window.setTimeout(() => root.value && setPose(root.value, 'idle'), 1900)
}

onMounted(() => {
  if (!root.value || reducedMotion()) return
  stop = bringToLife(root.value)
})

onBeforeUnmount(() => {
  window.clearTimeout(settle)
  stop?.()
})
</script>

<template>
  <span ref="root" class="dc-robot" :style="{ '--size': `${size}px` }" aria-hidden="true" @pointerenter="greet" v-html="markup" />
</template>
