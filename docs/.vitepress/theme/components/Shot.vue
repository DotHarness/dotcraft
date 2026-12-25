<script setup lang="ts">
import { computed } from 'vue'
import { shot, type ShotName } from '../shots'

const props = defineProps<{ name: ShotName; alt: string }>()
const source = computed(() => shot(props.name))
</script>

<template>
  <span class="dc-shot">
    <img data-theme="light" :src="source.light" :width="source.width" :height="source.height" :alt="alt" loading="lazy" />
    <img data-theme="dark" :src="source.dark" :width="source.width" :height="source.height" :alt="alt" loading="lazy" />
  </span>
</template>
