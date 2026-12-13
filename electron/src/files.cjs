// Two checked ways to touch files outside what the page may open freely: a chat folder's data files (`read_data_file`) and a new
// export archive (`new_export`). Ports of `data_file` and `create_new_zip` in src-tauri/src/config.rs.
const fs = require('node:fs')
const path = require('node:path')

const DATA_FILES = ['csv', 'tsv', 'json', 'jsonl', 'ndjson'] // the same list as `formatOf` in shared/data/read.ts
const MAX_DATA_BYTES = 20 * 1024 * 1024 // the same limit as `DATA_LIMITS.fileBytes` in shared/data/table.ts

/** Where `file` (relative to `folder`, or a full path) really is, if it may be read. Throws a message. */
function dataFile(folder, file) {
  // Just reaching for a network path can send the Windows sign-in to that server.
  if (file.startsWith('\\\\') || file.startsWith('//')) throw "network files aren't read"
  let real, root
  try { real = fs.realpathSync(path.resolve(folder, file)) } catch { throw `there is no file ${file}` } // follows links and `..`, and fails if there is nothing there
  try { root = fs.realpathSync(folder) } catch (e) { throw String(e.message ?? e) }
  const rel = path.relative(root, real)
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw `${file} is outside the chat's folder`
  // The type of the file it leads to, so a link named .csv can't open something else.
  if (!DATA_FILES.includes(path.extname(real).slice(1).toLowerCase())) throw `${file} isn't a CSV, TSV, JSON or JSON Lines file`
  const meta = fs.statSync(real)
  if (!meta.isFile()) throw `${file} isn't a file`
  if (meta.size > MAX_DATA_BYTES) throw `${file} is larger than 20 MB`
  return real
}

/** `read_data_file`: only in a folder the user has opened. */
function readDataFile(scope, folder, file) {
  if (!scope.allowed(folder)) throw "that folder isn't open"
  const real = dataFile(folder, file)
  try { return fs.readFileSync(real) } catch (e) { throw `couldn't read ${file}: ${e.message}` }
}

/** Makes an empty zip at `p`; never replaces a file. */
function createNewZip(p) {
  if (!path.isAbsolute(p) || path.extname(p).toLowerCase() !== '.zip') throw `not a full path to a .zip file: ${p}`
  try { fs.closeSync(fs.openSync(p, 'wx')) } // 'wx' fails if anything is already there, in one step
  catch (e) { throw `couldn't make ${p}: ${e.message}` }
}

/** `new_export`: make the empty zip and let the page write it. */
function newExport(scope, p) {
  createNewZip(p)
  scope.allowFile(p)
}

module.exports = { dataFile, readDataFile, createNewZip, newExport, DATA_FILES, MAX_DATA_BYTES }
