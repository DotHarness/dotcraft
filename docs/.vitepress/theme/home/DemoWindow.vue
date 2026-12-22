<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import Icon from './Icon.vue'
import { useHome } from './home'
import { findDemo, fitDemo, setDemoTheme } from './demoEmbed'

const { locale, t } = useHome()
const { isDark } = useData()
const container = ref<HTMLElement>()
const frame = ref<HTMLIFrameElement>()
const src = ref('')
const ready = ref(false)
const active = ref(false)
let resize: ResizeObserver | undefined

async function mount(): Promise<void> {
  const page = await findDemo()
  if (page) src.value = `${page}?theme=${isDark.value ? 'dark' : 'light'}&lang=${locale}`
}

function fit(): void {
  if (container.value && frame.value) fitDemo(container.value, frame.value)
}

function onLoad(): void {
  fit()
  setDemoTheme(frame.value, isDark.value)
}

function onMessage(event: MessageEvent): void {
  if (!frame.value || event.source !== frame.value.contentWindow) return
  if (event.data?.type !== 'dotcraft-showcase:ready') return
  fit()
  setDemoTheme(frame.value, isDark.value)
  ready.value = true
}

function onDocumentClick(event: MouseEvent): void {
  if (!container.value?.contains(event.target as Node)) active.value = false
}

function onDocumentKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') active.value = false
}

watch(frame, fit, { flush: 'post' })
watch(isDark, (dark) => setDemoTheme(frame.value, dark))

onMounted(() => {
  window.addEventListener('message', onMessage)
  if (document.readyState === 'complete') void mount()
  else window.addEventListener('load', () => void mount(), { once: true })
  resize = new ResizeObserver(fit)
  if (container.value) resize.observe(container.value)
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onDocumentKey)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  resize?.disconnect()
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onDocumentKey)
})
</script>

<template>
  <div ref="container" class="dc-demo" :data-ready="ready || undefined" :data-active="active || undefined">
    <iframe v-if="src" ref="frame" class="dc-demo__frame" :title="t.demo.frame" :src="src" @load="onLoad" />
    <button v-if="ready && !active" class="dc-button dc-demo__launch" data-variant="outline" type="button" @click.stop="active = true">
      <Icon name="mouse-pointer-2" :size="15" :stroke="2" />
      <span>{{ t.demo.try }}</span>
    </button>
  </div>
</template>
