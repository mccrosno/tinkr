// A plugin may subscribe while Tinkr is mounting its content (a slot, a file view). Vue
// would then give the watcher to that component and stop it when the component goes. In a
// scope of its own it lasts until it's disposed.

import { effectScope } from 'vue'

/** Run `subscribe`, which returns what ends it, apart from whatever component is mounting. */
export function detached(subscribe: () => () => void): () => void {
  const scope = effectScope(true)
  const end = scope.run(subscribe)!
  return () => {
    end()
    scope.stop()
  }
}
