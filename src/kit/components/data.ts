// The data components (phase 2 of SPEC.md "Plugin UI components"): Tinkr's reply table,
// Markdown, code colouring and diff card, made into components panels can use. Each wraps
// the code replies use (chat/blocks/tableView.ts, chat/markdown.ts, chat/highlight.ts,
// chat/blocks/diff.ts) instead of copying it, so a panel and a reply show data the same way.

import type { ComponentDefinition } from '../../plugins/api'
import { codeBlock } from './data/codeBlock'
import { diff } from './data/diff'
import { markdown } from './data/markdown'
import { table } from './data/table'

export const DATA_COMPONENTS: ComponentDefinition[] = [table, markdown, codeBlock, diff]
