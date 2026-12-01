// Whole example plugins for the authoring kit, made from the ones in examples/plugins
// (which don't ship with the app), so the two can't drift apart.

export interface Example {
  name: string
  /** plugin.json as written. */
  manifest: string
  /** index.js as written. */
  code: string
}

/** `notice` says Tinkr wrote the file (see write.ts). */
export function examplesDoc(notice: string, examples: Example[]) {
  const one = ({ name, manifest, code }: Example) => `## ${name}

\`${name}/plugin.json\`:

\`\`\`json
${manifest.trim()}
\`\`\`

\`${name}/index.js\`:

\`\`\`js
${code.trim()}
\`\`\`
`
  return `# Example plugins

<!-- ${notice} -->

Complete, working plugins to start from. Copy what you need into a folder of your own.

${examples.map(one).join('\n')}`
}
