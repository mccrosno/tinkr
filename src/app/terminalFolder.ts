// Where a new terminal starts: the open folder, or the home folder when none is open.

import { host } from '../host'

/** `home` is the system's answer; tests pass their own. */
export async function terminalFolder(root: string | null, home: () => Promise<string> = () => host.path.home()): Promise<string> {
  return root ?? (await home())
}
