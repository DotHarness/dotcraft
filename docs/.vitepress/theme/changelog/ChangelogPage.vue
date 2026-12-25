<script setup lang="ts">
import Backdrop from '../home/Backdrop.vue'
import Icon from '../home/Icon.vue'
import type { Locale } from '../home/copy'
import { localHref } from '../home/home'
import '../home/home.css'
import '../home/controls.css'
import '../home/stage.css'
import '../home/figures.css'
import './changelog.css'
import LiveMascot from '../home/LiveMascot.vue'
import { data } from './changelog.data'
import Scene from './Scene.vue'
import { entries, formatDate, monthName } from './entries'

const props = defineProps<{ locale: Locale }>()
const releases = 'https://github.com/DotHarness/dotcraft/releases'
const t = {
  en: { title: 'Changelog', months: 'Months', learn: 'Learn more', all: 'Every release on GitHub' },
  zh: { title: '更新日志', months: '月份', learn: '了解更多', all: '在 GitHub 查看全部版本' }
}[props.locale]

const months = entries.filter((entry, i) => entry.date.slice(0, 7) !== entries[i - 1]?.date.slice(0, 7))
</script>

<template>
  <div class="dc-sheet cl-page">
    <header class="cl-hero">
      <Backdrop />
      <div class="dc-wrap">
        <h1>{{ t.title }}</h1>
        <nav class="cl-months" :aria-label="t.months">
          <a v-for="entry in months" :key="entry.id" class="dc-button" data-variant="secondary" :href="`#${entry.id}`">{{ monthName(entry.date, locale) }}</a>
        </nav>
        <LiveMascot class="cl-mascot" :markup="data.mascot" :size="128" />
      </div>
    </header>
    <div class="dc-wrap">
      <article v-for="(entry, i) in entries" :id="entry.id" :key="entry.id" class="cl-entry" :aria-labelledby="`${entry.id}-title`">
        <div class="cl-side">
          <div class="cl-side__pin">
            <time :datetime="entry.date">{{ formatDate(entry.date, locale) }}</time>
            <span class="cl-version">v{{ entry.version }}</span>
          </div>
        </div>
        <div class="cl-main">
          <h2 :id="`${entry.id}-title`"><a :href="`#${entry.id}`">{{ entry[locale].title }}</a></h2>
          <p>{{ entry[locale].body }}</p>
          <Scene :scene="entry.scene" :title="entry[locale].title" :locale="locale" :index="i" />
          <ul v-if="entry[locale].also.length" class="cl-also">
            <li v-for="line in entry[locale].also" :key="line">{{ line }}</li>
          </ul>
          <a v-if="entry.doc" class="cl-more" :href="localHref(locale, entry.doc)">{{ t.learn }}<Icon name="arrow-right" :size="14" :stroke="2" /></a>
        </div>
      </article>
      <footer class="cl-foot">
        <a class="dc-button" data-variant="secondary" data-size="prominent" :href="releases"><Icon name="github" :size="16" />{{ t.all }}</a>
      </footer>
    </div>
  </div>
</template>
