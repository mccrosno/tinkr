// Where a new terminal starts: the open folder, or the home folder when none is open.

import { homeDir } from '@tauri-apps/api/path'

/** `home` is the system's answer; tests pass their own. */
export async function terminalFolder(root: string | null, home: () => Promise<string> = homeDir): Promise<string> {
  return root ?? (await home())
}
