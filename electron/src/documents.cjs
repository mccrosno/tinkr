// `open_document`: hand a chat project's file to the system's program for it (a port of `open_document` and
// `check_document` in the old src-tauri/src/plugins.rs). Only a document, never something that runs, and only from the
// projects' files folder, or from a project's own folder that the page was already given.
const fs = require('node:fs')
const path = require('node:path')

/** The same list as `OPENABLE` in src/chat/filePreview.ts (a test keeps them equal). */
const DOCUMENTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf']
/** Formats a chat can write as plain text, so they are not opened from a folder the chat can write in. */
const OLD_FORMATS = ['doc', 'xls', 'ppt', 'rtf']

const extensionOf = (file) => path.extname(file).slice(1).toLowerCase()

/** Throws unless `file` really is a document inside `root`, once links and `..` are followed. */
function checkDocument(file, root) {
  let real, base
  try {
    real = fs.realpathSync(file)
  } catch (e) {
    throw `couldn't find ${file}: ${e.message}`
  }
  try {
    base = fs.realpathSync(root)
  } catch (e) {
    throw `couldn't find ${root}: ${e.message}`
  }
  const inside = path.relative(base, real)
  const within = inside !== '' && !inside.startsWith('..') && !path.isAbsolute(inside)
  if (!within || !fs.statSync(real).isFile() || !DOCUMENTS.includes(extensionOf(real))) throw `not a project document: ${file}`
}

/**
 * The command. `scope` says which folders the page may use, `projectsDir` is the projects' files folder, and `open`
 * hands a path to the system (Electron's `shell.openPath`, which resolves to an error message, or an empty string).
 */
function createOpenDocument({ scope, projectsDir, open }) {
  return async ({ path: file, folder }) => {
    // Chats can write in a project folder, and these old formats can be written as plain text.
    if (folder !== undefined && folder !== null && OLD_FORMATS.includes(extensionOf(file))) throw 'open that one from the file manager'
    let root = projectsDir
    if (folder !== undefined && folder !== null) {
      if (!scope.allowed(folder)) throw "that folder isn't open"
      root = folder
    }
    checkDocument(file, root)
    const problem = await open(file)
    if (problem) throw problem
  }
}

module.exports = { DOCUMENTS, checkDocument, createOpenDocument }
