// Sections plugins add to a project's overview (`api.projects.registerSection`).

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { ProjectSection } from '../plugins/api'

export interface ProjectSectionEntry {
  /** "<plugin>.<id>". */
  key: string
  section: ProjectSection
  /** Runs the plugin's mount, catching what it throws. */
  mount(el: HTMLElement, project: { id: string; name: string }): () => void
}

export const useProjectSections = defineStore('projectSections', () => {
  const entries = shallowRef<ProjectSectionEntry[]>([])
  const add = (entry: ProjectSectionEntry) => {
    entries.value = [...entries.value.filter((e) => e.key !== entry.key), entry]
  }
  const remove = (entry: ProjectSectionEntry) => {
    entries.value = entries.value.filter((e) => e !== entry)
  }
  return { entries, add, remove }
})
