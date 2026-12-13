// The plugin authoring kit's contents. `?raw` makes Vite put a file's text in the app,
// so the API and token files are the very ones Tinkr is built from and can't drift.

import apiTypes from '../api.ts?raw'
import tokens from '../../styles/tokens.css?raw'
import ballCode from '../../../examples/plugins/bouncing-ball/index.js?raw'
import ballManifest from '../../../examples/plugins/bouncing-ball/plugin.json?raw'
import petCode from '../../../examples/plugins/pet/index.js?raw'
import petManifest from '../../../examples/plugins/pet/plugin.json?raw'
import chatCode from '../../../examples/plugins/rgb-chat/index.js?raw'
import chatManifest from '../../../examples/plugins/rgb-chat/plugin.json?raw'
import { examplesDoc } from './examples'
import guide from './guide.md?raw'
import skill from './skill.md?raw'
import { partsDoc } from '../../ui/parts'
import { skinRegistry } from '../../kit/skin/registry'
import '../../kit/skin/targets'
import { viewsDoc } from '../../kit/skin/viewsDoc'
import { KIT_MARKER, type KitFile } from './write'

const notice = `${KIT_MARKER}, and replaced when Tinkr updates it. To keep your own changes, delete this line.`

const examples = examplesDoc(notice, [
  { name: 'pet', manifest: petManifest, code: petCode },
  { name: 'bouncing-ball', manifest: ballManifest, code: ballCode },
  { name: 'rgb-chat', manifest: chatManifest, code: chatCode },
])

export const KIT: KitFile[] = [
  { path: 'CLAUDE.md', text: guide },
  { path: '.claude/skills/tinkr-plugin/SKILL.md', text: skill },
  { path: '.claude/skills/tinkr-plugin/examples.md', text: examples },
  { path: 'tinkr-parts.md', text: partsDoc(notice) },
  { path: 'tinkr-views.md', text: viewsDoc(skinRegistry, notice) },
  // api.ts has no imports and declares only types, so it is a valid .d.ts as it stands.
  { path: 'tinkr-api.d.ts', text: `// ${notice}\n${apiTypes}` },
  { path: 'tinkr-tokens.css', text: `/* ${notice} */\n${tokens}` },
]
