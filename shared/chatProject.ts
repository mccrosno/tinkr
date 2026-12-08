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
}

export const CHAT_PROJECT_LIMITS = { name: 60, about: 4000, chats: 500, files: 200, projects: 50 }

export const isChatProjectId = (id: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)
