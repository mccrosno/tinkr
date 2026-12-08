<script setup lang="ts">
// One icon in the Files tree. A colored one is a picture (<img>), never markup in the page.
import type { FileIcon } from '../workspace/fileIcons'
import AppIcon from './AppIcon.vue'

defineProps<{ icon: FileIcon }>()
</script>

<template>
  <img v-if="'image' in icon" class="image" :src="icon.image" width="16" height="16" alt="" draggable="false" />
  <AppIcon v-else :icon="icon" :size="16" />
</template>

<style scoped>
.image { flex: none; object-fit: contain; }
</style>
