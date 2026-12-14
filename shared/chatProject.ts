// A chat project: a named group of chats the user makes. Not to be confused with
// "project" elsewhere in the code, which means the open folder.
//
// The app keeps the projects (src/app/chatProjects.ts) and tells the sidecar, with each
// message, which one the chat is in. The sidecar never decides membership itself.

/** What a turn is told about the chat's project. */
export interface ChatProjectContext {
  /** Safe as a folder name: see `isChatProjectId`. */
  id: string
  name: string
  /** Written only by the user; every chat in the project is told it. May be ''. */
  about: string
  /** Session ids of the project's chats: they may search and read each other. */
  chats: string[]
  /** Files the user added to the project, as absolute paths. */
  files: string[]
  /** The project's own folder, if it has one: its shared documents and gallery. */
  home?: string
}

/**
 * One project in the list every turn is given, so chats_search can filter by project and name each
 * result's. Only names and chat ids: reading another project's chat is still asked about.
 */
export interface ChatProjectEntry {
  id: string
  name: string
  /** Session ids of the project's chats. */
  chats: string[]
}

/** `addAtOnce`: files one add_file may copy in, which keeps its approval card readable. */
export const CHAT_PROJECT_LIMITS = { name: 60, about: 4000, chats: 500, files: 200, projects: 50, addAtOnce: 20 }

export const isChatProjectId = (id: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)

/** What `change_project` can do. */
export const PROJECT_OPS = ['create', 'rename', 'set_about', 'append_about', 'delete', 'add_folder', 'remove_folder', 'add_file', 'remove_file', 'rename_file', 'move_chat'] as const
export type ProjectOp = (typeof PROJECT_OPS)[number]

/**
 * Asked about every time, in every mode: they widen what chats may read (a folder, a file,
 * or a chat's membership) or can't be undone (delete, remove_file). The rest can be allowed "for this chat".
 */
export const RISKY_PROJECT_OPS: readonly ProjectOp[] = ['delete', 'add_folder', 'add_file', 'remove_file', 'move_chat']

/** One change to a chat project, as the agent asks for it. */
export interface ProjectChange {
  op: ProjectOp
  /** A project's id or its exact name. Not needed for `create`, or for `move_chat` out of every project. */
  project?: string
  /** create, rename: the name. */
  name?: string
  /** create, set_about, append_about: the text. */
  text?: string
  /** add_folder, remove_folder: a folder path. */
  folder?: string
  /** add_file: where the file is now. */
  path?: string
  /** add_file: several files at once, approved together. */
  paths?: string[]
  /** remove_file, rename_file: the file's name in the project. */
  file?: string
  /** rename_file: the new name (a name only, no folders; the extension is kept if it is left off). */
  newName?: string
  /** move_chat: the chat to move (session id or start_chat id); left out, the asking chat. */
  chatId?: string
}
