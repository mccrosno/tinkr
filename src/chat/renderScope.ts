// Which chat the messages being drawn belong to. Markdown is drawn by a function that knows
// only the text, so ChatView provides the chat on screen and MessageBody passes it on as
// the render's `env`: that is how an inline mark limited to some chats (`when`) can tell.
// Outside a chat (an editor preview, a task's transcript) nothing is provided.

import type { ComputedRef, InjectionKey } from 'vue'
import type { ChatContext } from '../plugins/api'

export const CHAT_SCOPE: InjectionKey<ComputedRef<ChatContext | null>> = Symbol('chat-scope')
