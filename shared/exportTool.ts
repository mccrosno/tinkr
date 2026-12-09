// What the agent's export_zip takes, as the sidecar passes it to the app.

/** A project (by id or exact name), or a chat; neither means the asking chat. */
export interface ExportChange {
  chatId?: string
  project?: string
  /** A new .zip, or a folder to put it in; left out, Downloads. */
  path?: string
}
