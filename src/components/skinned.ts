// Whether a skin other than Tinkr's draws a target now. Views keep their own Vue markup until
// one does, so the window is exactly as before for anyone not using skins (3.1.0 step 2: the
// title bar and Stop switch to <SkinnedView> only then).

import { onScopeDispose, ref, type Ref } from 'vue'
import { DEFAULT_SKIN, skinRegistry } from '../kit/skin/registry'
import '../kit/skin/targets'

export function useSkinned(target: string): Ref<boolean> {
  const read = () => skinRegistry.resolve(target).def.id !== DEFAULT_SKIN
  const on = ref(read())
  onScopeDispose(skinRegistry.onDidChange((targets) => void (targets.has(target) && (on.value = read()))))
  return on
}
