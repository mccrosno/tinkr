import { beforeEach, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { keepChatInFolder } from '../src/app/workspace'
import { useChat } from '../src/stores/chat'
import { useWorkspace } from '../src/stores/workspace'

beforeEach(() => setActivePinia(createPinia()))

test('the chat takes a folder that was open before anything was watching', () => {
  // At startup the last folder can be reopened before the app has finished loading.
  useWorkspace().root = '/work/app'
  keepChatInFolder()
  expect(useChat().projectRoot).toBe('/work/app')
})

test('and follows the folder from then on', async () => {
  const ws = useWorkspace()
  keepChatInFolder()
  expect(useChat().projectRoot).toBeNull()
  ws.root = '/work/app'
  await nextTick()
  expect(useChat().projectRoot).toBe('/work/app')
  ws.root = null
  await nextTick()
  expect(useChat().projectRoot).toBeNull()
})
