<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'
import { reducedMotion, useHome } from './home'
import { useScrollSteps } from '../components/scrollSteps'
import ConductingMascot from './ConductingMascot.vue'
import LiveMascot from './LiveMascot.vue'
import Shot from '../components/Shot.vue'
import { data } from './home.data'
import blender from './plugins/blender.svg?url'
import claudeCode from './plugins/claude-code.svg?url'
import feishu from './plugins/feishu.svg?url'
import github from './plugins/github.svg?url'
import playwright from './plugins/playwright.svg?url'
import telegram from './plugins/telegram.svg?url'
import unity from './plugins/unity.svg?url'
import wecom from './plugins/wecom.svg?url'

const { t: copy, href } = useHome()
const t = copy.story
const frames = ['home/story-ask', 'home/story-fix', 'home/story-remember'] as const
// In the order of the names in the copy.
const plugins = [github, playwright, blender, unity, claudeCode, telegram, feishu, wecom]

const track = ref<HTMLElement>()
const pin = ref<HTMLElement>()
const root = ref<HTMLElement>()
// Keep in step with the media query in story.css.
const { index: at, pinned, goTo, stepProgress } = useScrollSteps(track, pin, () => frames.length, '(min-width: 1101px) and (min-height: 620px)')
const autoplay = ref(false)
const inView = ref(false)
const held = ref(false)
const playing = computed(() => autoplay.value && !pinned.value)
const opening = ref(0)
let seen: IntersectionObserver | undefined

watch(at, (step) => { if (step === 0) opening.value++ })

function choose(next: number): void {
  autoplay.value = false
  goTo(next)
}

onMounted(() => {
  autoplay.value = !reducedMotion()
  seen = new IntersectionObserver(([entry]) => { inView.value = entry.isIntersecting }, { threshold: 0.5 })
  if (root.value) seen.observe(root.value)
})

onBeforeUnmount(() => seen?.disconnect())
</script>

<template>
  <section class="dc-section" aria-labelledby="story-title">
    <div class="dc-wrap">
      <div ref="track" class="dc-story-track" :style="{ '--steps': frames.length }">
        <div ref="pin" class="dc-story-pin">
          <div
            ref="root"
            class="dc-story"
            :data-running="(playing && inView && !held) || undefined"
            @pointerenter="held = true"
            @pointerleave="held = false"
            @focusin="held = true"
            @focusout="held = false"
          >
            <h2 id="story-title">{{ t.title }}</h2>
            <ol class="dc-story__steps">
              <li v-for="(step, i) in t.steps" :key="step.name" class="dc-story__step" :data-active="at === i || undefined">
                <button type="button" class="dc-story__name" :aria-expanded="at === i" :aria-controls="`story-step-${i}`" @click="choose(i)">{{ step.name }}</button>
                <div :id="`story-step-${i}`" class="dc-story__body" :inert="at !== i">
                  <div>
                    <p>{{ step.line }}</p>
                    <a :href="href(step.href)">{{ step.more }}<Icon name="arrow-right" :size="14" :stroke="2" /></a>
                  </div>
                </div>
                <span v-if="at === i && (pinned || playing)" class="dc-story__progress" aria-hidden="true">
                  <span v-if="pinned" :style="{ transform: `scaleX(${stepProgress()})` }" />
                  <span v-else data-timed @animationend="goTo((i + 1) % frames.length)" />
                </span>
              </li>
            </ol>
            <div class="dc-story__stage dc-field">
              <div v-for="(name, i) in frames" :key="name" class="dc-story__frame" :data-frame="name.slice(5)" :data-active="at === i || undefined" :aria-hidden="at !== i">
                <Shot :name="name" :alt="t.steps[i].alt" />
                <ConductingMascot v-if="name === 'home/story-ask'" class="dc-story__conductor" :markup="data.mascots.conducting" :opening="opening" />
                <LiveMascot v-if="name === 'home/story-fix'" class="dc-story__fixer" :markup="data.mascots.repair" :size="84" />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="dc-extras">
        <a class="dc-extra" :href="href(t.team.href)">
          <span class="dc-extra__name">{{ t.team.name }}<Icon name="arrow-right" :size="15" :stroke="2" /></span>
          <span class="dc-extra__line">{{ t.team.line }}</span>
          <span class="dc-team" aria-hidden="true">
            <LiveMascot v-for="(member, i) in data.team" :key="i" :markup="member" :size="66" />
          </span>
        </a>
        <a class="dc-extra" :href="href(t.plugins.href)">
          <span class="dc-extra__name">{{ t.plugins.name }}<Icon name="arrow-right" :size="15" :stroke="2" /></span>
          <span class="dc-extra__line">{{ t.plugins.line }}</span>
          <span class="dc-plugins">
            <span v-for="(icon, i) in plugins" :key="icon"><img :src="icon" alt="" width="36" height="36" />{{ t.plugins.names[i] }}</span>
          </span>
        </a>
      </div>
    </div>
  </section>
</template>
