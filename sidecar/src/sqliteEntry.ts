// Imported first by main.ts. Started with SQLITE_FLAG, this program runs one query and
// ends here, before anything of the sidecar's starts.

import { SQLITE_FLAG, sqliteChild } from './sqlite'

if (process.argv.includes(SQLITE_FLAG)) {
  await sqliteChild()
  process.exit(0)
}
