import { expect, test } from 'bun:test'
// @ts-ignore plain CommonJS
import { message, messageButtons } from '../src/dialogs.cjs'

test('the plugin\'s button choices become labels and the one Escape stands for', () => {
  expect(messageButtons(undefined)).toEqual({ labels: ['Ok'], cancel: 0 })
  expect(messageButtons('OkCancel')).toEqual({ labels: ['Ok', 'Cancel'], cancel: 1 })
  expect(messageButtons('YesNo')).toEqual({ labels: ['Yes', 'No'], cancel: 1 })
  expect(messageButtons('YesNoCancel')).toEqual({ labels: ['Yes', 'No', 'Cancel'], cancel: 2 })
  expect(messageButtons({ OkCancelCustom: ['Allow', 'Keep off'] })).toEqual({ labels: ['Allow', 'Keep off'], cancel: 1 })
  expect(messageButtons({ YesNoCancelCustom: ['Save', "Don't", 'Cancel'] })).toEqual({ labels: ['Save', "Don't", 'Cancel'], cancel: 2 })
  expect(messageButtons({ OkCustom: 'Got it' })).toEqual({ labels: ['Got it'], cancel: 0 })
})

test('the answer is the label of the button pressed, so the page can compare it with the one it asked for', async () => {
  let shown: any
  const press = (response: number) => async (o: any) => { shown = o; return { response } }
  expect(await message(press(0), { message: 'Allow it?', title: 'Plugin', kind: 'warning', buttons: { OkCancelCustom: ['Allow', 'Keep off'] } })).toBe('Allow')
  expect(shown).toMatchObject({ message: 'Allow it?', title: 'Plugin', type: 'warning', buttons: ['Allow', 'Keep off'], defaultId: 0, cancelId: 1 })
  expect(await message(press(1), { message: 'x', buttons: { OkCancelCustom: ['Allow', 'Keep off'] } })).toBe('Keep off')
  expect(await message(press(0), { message: 'x' })).toBe('Ok')
})
