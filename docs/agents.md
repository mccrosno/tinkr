# Agents and memory

How Tinkr works with agents other than Claude, and the memory and past-chat search that every agent shares.

## Memory and past chats

Any agent can save a note, for one project or for everywhere, and every agent finds it in later chats. Agents can also search and read earlier conversations: Claude's (including those from the CLI and Claude Desktop's Code tab) and the other agents' chats made in Tinkr. You read, edit and delete the notes in Settings, Memory.

**Both are on for every agent by default.** What an agent gets from them is sent to its provider, so a note or a chat from one agent can reach another company; OpenCode's free models may keep what they're sent and train on it. Switch either off per agent in Settings, Memory.

A note holds up to 20000 characters (4000 before 3.2.0), so one topic needn't be split over several. Agents can list a whole scope in one call, page through a long list, move a note to another scope, merge several into one (the merged ones are deleted), and link notes with `[[id or title]]`, which `memory_read` resolves to ids. Merging and moving are asked about like replacing a note, and the question shows every note that would be deleted. Searching past chats can be limited to one chat project, shows which project each chat is in, and takes up to 100 results at a time.

Agents save notes on their own as they learn things worth keeping. Turn off "Save memories automatically" in Settings, Memory to have them save only when you ask, with a question before each new one.

Tinkr asks you before a memory is replaced or deleted, before a new one from a chat that has read content from outside the project (and before every new one from agents other than Claude), and, outside Bypass permissions, before another project's chats are searched or read. This is a safeguard, not a sandbox:

- A shell command is judged only by its text, so a script that fetches something isn't noticed.
- Shell commands, and some edits by other agents, can write memory files without being asked about as memories.
- An agent with memory or past chats switched off can still read those files with its ordinary file tools and commands.

## Other agents

Claude is the agent Tinkr is built around. A new chat can use another one instead; Settings, Agents sets the default, shows which are installed and gives each one's install and sign-in commands for your system (the ones below are for Windows; on Linux and macOS, Gemini and Grok install with `curl -fsSL <the same address, ending install.sh> | bash`). Each is a separate program with its own account and limits, and what you send goes to its maker.

| Agent | Install | Sign in |
|---|---|---|
| Codex (OpenAI) | `npm install -g @openai/codex @agentclientprotocol/codex-acp` | `codex login` |
| Gemini (Google's Antigravity CLI) | `irm https://antigravity.google/cli/install.ps1 \| iex` | `agy acp --login` |
| Grok (xAI) | `irm https://x.ai/cli/install.ps1 \| iex` | `grok login` |
| OpenCode | `npm install -g @opencode/cli` | `opencode auth login` |

Their chats do less than Claude's:

- **Manual, Auto or bypass.** In Manual the agent asks before it changes files or runs commands, and may read without asking. Auto is picked per chat: Codex (in a chat with a folder) and Grok use their own reviewer, which approves or blocks actions; OpenCode and Gemini change files in the chat's folder and ordinary Tinkr settings without asking, and still ask about commands.
- A card for a file in another folder can offer **Allow files in any folder for this chat**. Commands are still asked about, and so are settings folders, other sensitive files and plugins. This one is in Claude chats too.
- A permission card may offer to allow the same thing for the rest of the chat: one exact command, edits inside the chat's folder, or one of Tinkr's tools. "Allowed" under the message box lists these and takes them back. Gemini offers it for Tinkr's tools only.
- **Bypass permissions** is in the mode picker, marked as a warning. A chat you put in it runs commands and changes files without asking. Questions still wait for you, Tinkr's own refusals still apply, some [memory](#memory-and-past-chats) changes are still asked about, and no chat starts in it.
- They have the same Tinkr tools as Claude, including shared memory, past-chat search and the tools your plugins offer.
- Settings, Account shows each one's sign-in and usage, as far as it reports them, and `/usage` does the same in its chats. A few of its own commands, such as `/compact`, are in the slash menu.
- Edits they ask Tinkr about are shown for review. A file changed by a command they run is not.
- No attachments, forking, rewinding, `/btw`, Plan mode, or messages added to a running turn. Background tasks always run Claude.
- They don't get what you wrote for Claude (`~/.claude/CLAUDE.md`, skills): Tinkr switches that reading off in OpenCode and Grok. A project's `AGENTS.md` is the way to give them instructions.
- Tinkr keeps its own copy of these chats in its config folder. Deleting one there may leave the agent's copy.

OpenCode's free models may keep what you send and train on it ([OpenCode Zen](https://opencode.ai/docs/zen)).

**Local models.** In Settings, Agents, give the address of a server with OpenAI's API (Ollama: `http://localhost:11434/v1`, LM Studio: `http://localhost:1234/v1`). Its models then appear in an OpenCode chat's model picker, marked "(local)".
