<script setup lang="ts">
// Rows of a reply drawn one after another: what MessageBody does at the top level, for the
// children of a layout. ReplyLayout.vue puts this into the elements a layout makes.
import type { ReplyRow } from '../chat/blocks/split'
import AsideGallery from './AsideGallery.vue'
import CardGallery from './CardGallery.vue'
import ReplyBlock from './ReplyBlock.vue'
import ReplyLayout from './ReplyLayout.vue'

defineProps<{ rows: ReplyRow[]; streaming?: boolean }>()
</script>

<template>
  <template v-for="row in rows" :key="row.key">
    <!-- eslint-disable-next-line vue/no-v-html -- safe: markdown-it escapes HTML (html: false) -->
    <div v-if="row.kind === 'html'" class="md-part" v-html="row.html" />
    <CardGallery v-else-if="row.kind === 'cards'" :cards="row.cards" :streaming="streaming" />
    <AsideGallery v-else-if="row.kind === 'asides'" :blocks="row.blocks" :streaming="streaming" />
    <ReplyLayout v-else-if="row.kind === 'layout'" :row="row" :streaming="streaming" />
    <ReplyBlock v-else v-bind="row.block" :streaming="streaming" />
  </template>
</template>
