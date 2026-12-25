<script setup lang="ts">
import Icon from './Icon.vue'
import { useHome } from './home'
import { entries, formatDate } from '../changelog/entries'

const { locale, t, href } = useHome()
</script>

<template>
  <section class="dc-section" aria-labelledby="news-title">
    <div class="dc-wrap">
      <header class="dc-news__head">
        <h2 id="news-title">{{ t.news.title }}</h2>
        <a class="dc-button" data-variant="secondary" :href="href('/changelog')">{{ t.news.all }}</a>
      </header>
      <ul class="dc-news">
        <li v-for="entry in entries.slice(0, 4)" :key="entry.id">
          <a class="dc-news__row" :href="`${href('/changelog')}#${entry.id}`">
            <time :datetime="entry.date">{{ formatDate(entry.date, locale) }}</time>
            <span class="dc-news__title">{{ entry[locale].title }}</span>
            <Icon name="arrow-right" :size="16" :stroke="2" />
          </a>
        </li>
      </ul>
    </div>
  </section>
</template>
