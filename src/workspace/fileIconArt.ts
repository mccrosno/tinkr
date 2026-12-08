// Tinkr's own file and folder icons, drawn for it: small logos on a 24x24 grid. The tree
// shows them in the theme's text color; each also records a brand color (not used by
// default; `bun scripts/iconSheet.ts` shows both). Pure data and strings.

export interface IconArt {
  /** What it stands for. */
  label: string
  color: string
  /** SVG inside a 24x24 box, painted with `currentColor`. */
  body: string
  /** Extensions it's for ("test.ts" is a two-part one). */
  ext?: string
  /** Whole file names. */
  names?: string
  /** Other names, e.g. every vite.config.*. */
  match?: RegExp
  /** Folder names it marks. */
  folders?: string
}

// A tiny stroke alphabet on a 4x6 grid, so letters need no font.
const GLYPHS: Record<string, string> = {
  C: 'M4 1L3 0H1L0 1V5L1 6H3L4 5',
  D: 'M0 0H2.5L4 1.5V4.5L2.5 6H0Z',
  F: 'M4 0H0V6M0 3H3',
  G: 'M4 1L3 0H1L0 1V5L1 6H3L4 5V3H2',
  H: 'M0 0V6M4 0V6M0 3H4',
  J: 'M4 0V5L3 6H1L0 5',
  L: 'M0 0V6H4',
  O: 'M1 0H3L4 1V5L3 6H1L0 5V1Z',
  P: 'M0 6V0H3L4 1V2L3 3H0',
  R: 'M0 6V0H3L4 1V2L3 3H0M2 3L4 6',
  S: 'M4 1L3 0H1L0 1V2L1 3H3L4 4V5L3 6H1L0 5',
  T: 'M0 0H4M2 0V6',
  Y: 'M0 0L2 3L4 0M2 3V6',
  Z: 'M0 0H4L0 6H4',
  '0': 'M1 0H3L4 1V5L3 6H1L0 5V1Z',
  '1': 'M1 1L2.5 0V6M1 6H4',
  '3': 'M0 0H4L2 2.5L4 4V5L3 6H1L0 5',
  '5': 'M4 0H0V2.5H3L4 3.5V5L3 6H0',
  '#': 'M1.5 0L.5 6M3.5 0L2.5 6M0 2H4M0 4H4',
}

/** `text` as stroked letters, each `w` by `h`, centered on (cx, cy). */
function type(text: string, cx: number, cy: number, w: number, h: number, width: number, color = 'currentColor') {
  const gap = width + 0.7
  let x = cx - (text.length * w + (text.length - 1) * gap) / 2
  const y = cy - h / 2
  let out = ''
  for (const letter of text) {
    out += `<path transform="translate(${+x.toFixed(2)} ${+y.toFixed(2)}) scale(${+(w / 4).toFixed(3)} ${+(h / 6).toFixed(3)})" vector-effect="non-scaling-stroke" d="${GLYPHS[letter]}"/>`
    x += w + gap
  }
  return `<g fill="none" stroke="${color}" stroke-width="${width}">${out}</g>`
}

const line = (d: string, width = 1.8) => `<path stroke-width="${width}" d="${d}"/>`
const solid = (d: string, color = 'currentColor') => `<path fill="${color}" stroke="none" d="${d}"/>`
const dot = (cx: number, cy: number, r: number, color = 'currentColor') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="none"/>`
const ring = (cx: number, cy: number, r: number, width: number) => `<circle cx="${cx}" cy="${cy}" r="${r}" stroke-width="${width}"/>`
const dots = (r: number, points: [number, number][]) => points.map(([x, y]) => dot(x, y, r)).join('')
/** A filled shape with `holes` (drawn in black) cut out of it. */
const cut = (shape: string, holes: string) =>
  `<mask id="k" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#fff" stroke="none"/>${holes}</mask><g mask="url(#k)">${shape}</g>`
const punch = (text: string, cx: number, cy: number, w: number, h: number, width = 2) => type(text, cx, cy, w, h, width, '#000')
const hole = (d: string, width = 2) => `<path fill="none" stroke="#000" stroke-width="${width}" d="${d}"/>`

const SQUARE = solid('M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z')
const SHIELD = solid('M3 2h18l-1.7 17L12 22.5 4.7 19z')
const HEXAGON = solid('M12 1l9.5 5.5v11L12 23l-9.5-5.5v-11z')
const PAGE = 'M5 2h9l5 5v15H5zM14 2v5h5'
const FOLDER = 'M2 6.5A1.5 1.5 0 0 1 3.5 5H9l2 2.5h9.5A1.5 1.5 0 0 1 22 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z'
const PADLOCK = solid('M4 10h16v12H4z') + line('M7.5 10V7a4.5 4.5 0 0 1 9 0v3', 2.4)
const SPOKES: [number, number][] = [[12, 3], [19.8, 7.5], [19.8, 16.5], [12, 21], [4.2, 16.5], [4.2, 7.5]]

/** A folder with a small mark on it. */
const marked = (mark: string) => line(FOLDER, 1.6) + mark

export const ICON_ART = {
  file: { label: 'Other files', color: '#9aa0aa', body: line(PAGE) },
  code: { label: 'Other code', color: '#9aa0aa', body: line('M8 6l-6 6 6 6M16 6l6 6-6 6', 2.2), ext: 'r pl pm ex exs erl clj cljs scala hs ml mli fs fsx jl nim v sv vhd asm s sol proto groovy gradle m mm elm cr d f90 pas vim el lisp' },

  vue: { label: 'Vue', color: '#42b883', body: solid('M1 3h5l6 10 6-10h5L12 22z') + solid('M7.5 3h3L12 5.5 13.5 3h3L12 10.5z'), ext: 'vue' },
  typescript: { label: 'TypeScript', color: '#3d8bd9', body: cut(SQUARE, punch('TS', 12.5, 14.5, 5.5, 9)), ext: 'ts mts cts d.ts' },
  javascript: { label: 'JavaScript', color: '#e8d44d', body: cut(SQUARE, punch('JS', 12.5, 14.5, 5.5, 9)), ext: 'js mjs cjs' },
  react: { label: 'React (TSX, JSX)', color: '#58c4dc', body: [0, 60, 120].map((a) => `<ellipse cx="12" cy="12" rx="11" ry="4.2" stroke-width="1.4" transform="rotate(${a} 12 12)"/>`).join('') + dot(12, 12, 2.3), ext: 'tsx jsx' },
  svelte: { label: 'Svelte', color: '#ff5a2c', body: line('M18 7c-1.5-4-6-4.5-9-2.5L6 6.5C2.500 9 4 14 8.500 14M6 17c1.500 4 6 4.500 9 2.500l3-2C21.500 15 20 10 15.500 10M9.500 13.500l5-3', 3), ext: 'svelte' },
  astro: { label: 'Astro', color: '#ff5d8f', body: solid('M8.5 2h7L21 17c-2.5-1.8-5.5-2-5.5-2L12 6l-3.5 9s-3 .2-5.5 2z') + solid('M9 17c1.5 1.5 4.5 1.5 6 0 .5 3-1.5 3.5-3 5.5-1.5-2-3.5-2.5-3-5.5z'), ext: 'astro' },
  angular: { label: 'Angular', color: '#e2335b', body: cut(SHIELD, hole('M7 17L12 5l5 12M9 13h6', 2.2)), names: 'angular.json', match: /\.(component|module|service|directive|pipe|guard)\.ts$/ },
  html: { label: 'HTML', color: '#e8663d', body: cut(SHIELD, punch('5', 12, 11.5, 7, 11, 2.4)), ext: 'html htm xhtml' },
  css: { label: 'CSS', color: '#4a8fe7', body: cut(SHIELD, punch('3', 12, 11.5, 7, 11, 2.4)), ext: 'css' },
  sass: { label: 'Sass, SCSS', color: '#cd6799', body: cut(dot(12, 12, 11), punch('S', 12, 12, 8, 12, 2.4)), ext: 'scss sass' },
  less: { label: 'Less', color: '#6c8fd6', body: line('M7 3C4 3 5 6 5 9c0 2-1 3-3 3 2 0 3 1 3 3 0 3-1 6 2 6M17 3c3 0 2 3 2 6 0 2 1 3 3 3-2 0-3 1-3 3 0 3 1 6-2 6') + type('L', 12.3, 12, 4.5, 9, 2), ext: 'less' },
  tailwind: { label: 'Tailwind config', color: '#38bdf8', body: line('M5.5 9.5C7 4 12 4 14 7s4.5 3 8-.5M2 17.5C3.5 12 8.5 12 10.5 15s4.5 3 8-.5', 2.6), match: /^tailwind\.config\./ },
  json: { label: 'JSON', color: '#d9b43b', body: line('M9 3H8C6 3 6 4 6 6v3c0 2-1 3-3 3 2 0 3 1 3 3v3c0 2 0 3 2 3h1M15 3h1c2 0 2 1 2 3v3c0 2 1 3 3 3-2 0-3 1-3 3v3c0 2 0 3-2 3h-1', 2) + dot(12, 8, 1.5) + dot(12, 16, 1.5), ext: 'json jsonc json5' },
  markdown: { label: 'Markdown', color: '#7aa2d6', body: line('M1.5 5h21v14h-21z', 1.6) + line('M5 15.5v-7l3 3.5 3-3.5v7M17 8.5v7M14 12.5l3 3 3-3'), ext: 'md mdx markdown' },
  readme: { label: 'README', color: '#5fa8f5', body: cut(dot(12, 12, 11), hole('M12 11v7', 3) + dot(12, 6.5, 2, '#000')), match: /^readme(\.|$)/ },
  yaml: { label: 'YAML', color: '#e0707a', body: type('Y', 7, 8, 8, 11, 2.4) + line('M14 5h8M14 10h8M3 17h19M3 21.5h13', 2), ext: 'yaml yml' },
  toml: { label: 'TOML', color: '#c0764a', body: line('M6 3H2v18h4M18 3h4v18h-4', 2) + type('T', 12, 12, 8, 11, 2.6), ext: 'toml' },
  xml: { label: 'XML', color: '#e3913f', body: line('M7 6l-5 6 5 6M17 6l5 6-5 6M9.5 8.5l5 7M14.5 8.5l-5 7', 2), ext: 'xml xsd xsl plist csproj vcxproj' },
  rust: { label: 'Rust', color: '#e0956a', body: cut(dot(12, 12, 9) + line('M12 1v3M12 20v3M1 12h3M20 12h3M4.2 4.2l2.2 2.2M17.6 17.6l2.2 2.2M4.2 19.8l2.2-2.2M17.6 6.4l2.2-2.2', 3), punch('R', 12, 12, 6, 9, 2.2)), ext: 'rs', names: 'cargo.toml' },
  python: { label: 'Python', color: '#5b93c9', body: cut(solid('M11.5 1C8 1 7 2.5 7 4.5V7h5v1H4.5C2 8 1 10 1 12.5S2 17 4.5 17H7v-3c0-2 1.5-3 3.5-3h4c1.5 0 2.5-1 2.5-2.5v-4C17 2.5 15 1 11.5 1z') + solid('M12.5 23c3.5 0 4.5-1.5 4.5-3.5V17h-5v-1h7.5c2.5 0 3.5-2 3.5-4.5S22 7 19.5 7H17v3c0 2-1.5 3-3.5 3h-4C8 13 7 14 7 15.5v4c0 2 2 3.5 5.5 3.5z'), dot(9.5, 4, 1.3, '#000') + dot(14.5, 20, 1.3, '#000')), ext: 'py pyw pyi', names: 'requirements.txt pyproject.toml pipfile' },
  go: { label: 'Go', color: '#00add8', body: line('M1 8h4M2 12h3M3 16h2', 1.6) + type('GO', 15, 12, 6, 10, 2.2), ext: 'go', names: 'go.mod go.sum' },
  java: { label: 'Java', color: '#e76f51', body: solid('M4 11h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z') + line('M17 12.5h1.5a2.8 2.8 0 0 1 0 5.5H16M8 1.5c-2 2 2 4 0 6.5M13 1.5c-2 2 2 4 0 6.5', 1.7), ext: 'java class jar' },
  kotlin: { label: 'Kotlin', color: '#a97bff', body: solid('M3 3h18l-9 9 9 9H3z'), ext: 'kt kts' },
  c: { label: 'C', color: '#7f9ccf', body: cut(HEXAGON, punch('C', 12, 12, 8, 11, 2.6)), ext: 'c h' },
  cpp: { label: 'C++', color: '#659ad2', body: type('C', 6, 12, 8, 14, 2.6) + line('M17.5 4v7M14 7.5h7M17.5 13v7M14 16.5h7', 2), ext: 'cpp cc cxx hpp hh hxx' },
  csharp: { label: 'C#', color: '#a66fd8', body: type('C', 6, 12, 8, 14, 2.6) + type('#', 17.5, 12, 8, 12, 1.8), ext: 'cs csx sln' },
  swift: { label: 'Swift', color: '#f05138', body: solid('M13 2c5 3 8 8 6.5 13 1.5 2 2 4 1.5 6-1.5-2.5-3.5-2-5-1.5-4 2-10 1-14-4.5 3.5 2.5 7.5 3 10.5 1C8.5 13 5.5 9 3.5 5.5 7 9 10 11 12 12 10 10 8 7 6.5 4.5 10 8 13.5 10.5 15 11.5c1-3 0-6.5-2-9.5z'), ext: 'swift' },
  php: { label: 'PHP', color: '#8993be', body: cut('<ellipse cx="12" cy="12" rx="12" ry="8.5" fill="currentColor" stroke="none"/>', punch('PHP', 12, 12, 4, 7, 1.6)), ext: 'php' },
  ruby: { label: 'Ruby', color: '#e0524c', body: line('M6 3h12l5 6.5L12 22 1 9.5zM1 9.5h22M6 3l2 6.5L12 22l4-12.5L18 3M8 9.5L12 3l4 6.5', 1.4), ext: 'rb erb gemspec', names: 'gemfile rakefile' },
  lua: { label: 'Lua', color: '#6f7de8', body: cut(dot(10.5, 13.5, 9.5), dot(14, 10, 3, '#000')) + dot(20.5, 3.5, 2.8), ext: 'lua' },
  dart: { label: 'Dart', color: '#29b6f6', body: solid('M6 6l9-4 7 7v12h-5L6 10z') + line('M6 6L2 15l4 4h11M6 6v13', 1.6), ext: 'dart' },
  zig: { label: 'Zig', color: '#f7a41d', body: type('Z', 12, 12, 10, 12, 3.2) + line('M4 6H2v12h2M20 18h2V6h-2', 2), ext: 'zig zon' },
  shell: { label: 'Shell', color: '#89e051', body: line('M2 4h20v16H2zM6 9l4 3-4 3M12.5 16h5'), ext: 'sh bash zsh fish bat cmd' },
  powershell: { label: 'PowerShell', color: '#4a90d9', body: cut(solid('M6 3h17l-5 18H1z'), hole('M7.5 7.5L13 12l-7 5M12 17h5', 2.4)), ext: 'ps1 psm1 psd1' },
  sql: { label: 'SQL, databases', color: '#e8a33d', body: '<ellipse cx="12" cy="5" rx="9" ry="3.5"/>' + line('M3 5v14c0 2 4 3.5 9 3.5s9-1.5 9-3.5V5M3 12c0 2 4 3.5 9 3.5s9-1.5 9-3.5'), ext: 'sql sqlite sqlite3 db' },
  graphql: { label: 'GraphQL', color: '#e535ab', body: line('M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM12 3L4.2 16.5h15.6z', 1.4) + dots(2.1, SPOKES), ext: 'graphql gql' },
  docker: { label: 'Docker', color: '#2496ed', body: solid('M1 12h17c0-2 .5-3 1.5-4 1 1 1.5 2 1.2 3 .8-.4 1.8-.3 2.3 0-.8 2-2.3 2.5-3.5 2.5C18 18 14 21 9 21c-5 0-8-3-8-9z') + solid('M3 8h3v3H3zM7 8h3v3H7zM11 8h3v3h-3zM7 4h3v3H7zM11 4h3v3h-3z'), ext: 'dockerfile', names: '.dockerignore compose.yaml compose.yml', match: /^(dockerfile|docker-compose)(\.|$)/ },
  git: { label: 'Git files', color: '#f05033', body: cut(solid('M12 .5L23.5 12 12 23.5.5 12z'), hole('M10 7v10M10 9l5 3.5', 1.8) + dot(10, 7.5, 2, '#000') + dot(10, 17, 2, '#000') + dot(15, 12.5, 2, '#000')), names: '.gitignore .gitattributes .gitmodules .gitkeep .gitconfig' },
  npm: { label: 'npm package.json', color: '#d9534f', body: cut(solid('M2 2h20v20H2z'), solid('M6 7h12v11h-3v-8h-3v8H6z', '#000')), names: 'package.json .npmrc .nvmrc' },
  npmLock: { label: 'Package lock files', color: '#b5524f', body: cut(PADLOCK, hole('M9 19v-5h6v5', 2.2)), names: 'package-lock.json pnpm-lock.yaml yarn.lock npm-shrinkwrap.json' },
  bun: { label: 'Bun', color: '#f3d5a3', body: cut(solid('M12 3c2 3 11 5 11 11 0 5-5 7.5-11 7.5S1 19 1 14C1 8 10 6 12 3z'), dot(8, 12.5, 1.8, '#000') + dot(16, 12.5, 1.8, '#000') + hole('M9 16c1.5 2 4.5 2 6 0', 1.6)), names: 'bun.lock bun.lockb bunfig.toml' },
  vite: { label: 'Vite config', color: '#a855f7', body: cut(solid('M1 4l11 19L23 4l-11 2z'), solid('M13.5 5L8 13h3.5L10 19l6.5-9H13z', '#000')), match: /^vite(st)?\.config\./ },
  tsconfig: { label: 'tsconfig', color: '#5a9fe0', body: line('M3 3h18v18H3z', 1.6) + type('TS', 12, 11, 5, 8, 1.8) + dot(20, 20, 3.5), match: /^(tsconfig|jsconfig)(\..*)?\.json$/ },
  eslint: { label: 'ESLint', color: '#8080f2', body: line('M7 3h10l5.5 9L17 21H7l-5.5-9z') + solid('M12 7l4.5 2.5v5L12 17l-4.5-2.5v-5z'), match: /^(\.eslintrc|\.eslintignore|eslint\.config\.)/ },
  prettier: { label: 'Prettier', color: '#56b3b4', body: line('M3 3h12M18 3h3M3 7.5h5M11 7.5h8M3 12h14M3 16.5h4M10 16.5h7M3 21h9', 2.4), match: /^(\.prettierrc|\.prettierignore|prettier\.config\.)/ },
  env: { label: 'Environment, keys', color: '#e5c453', body: ring(7.5, 12, 5, 2.6) + line('M12.5 12H22M18 12v4.5M22 12v3.5', 2.6), ext: 'env pem key crt cer pfx', match: /^\.env(\.|$)/ },
  config: { label: 'Settings files', color: '#8a96a8', body: ring(12, 12, 6, 2.4) + line('M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22M5 5l2.5 2.5M16.5 16.5L19 19M5 19l2.5-2.5M16.5 7.5L19 5', 3), ext: 'ini conf cfg properties', names: '.editorconfig makefile cmakelists.txt', match: /^\..*rc(\.(json|js|cjs|yml|yaml))?$|\.config\.(js|ts|mjs|cjs)$/ },
  test: { label: 'Tests', color: '#66bb6a', body: line('M9 3h6M10 3v6L4 20a1 1 0 0 0 1 1.5h14a1 1 0 0 0 1-1.5L14 9V3') + solid('M7.5 15h9l3 5.5h-15z'), ext: 'test.ts test.tsx test.js test.jsx spec.ts spec.tsx spec.js spec.jsx' },
  license: { label: 'License', color: '#d4b13f', body: ring(12, 9, 7, 2) + dot(12, 9, 3) + line('M8 15l-2 8 6-3 6 3-2-8'), match: /^(licen[sc]e|copying)(\.|$)/ },
  image: { label: 'Images', color: '#b07cd8', body: line('M2 4h20v16H2z') + solid('M3 19l6-8 4 5 3-3 5 6z') + dot(16, 8.5, 2), ext: 'png jpg jpeg gif webp ico bmp avif tif tiff psd heic' },
  svg: { label: 'SVG', color: '#ffb13b', body: line('M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9') + dots(2.4, SPOKES), ext: 'svg' },
  video: { label: 'Video', color: '#ef6c9a', body: cut(solid('M2 4h20v16H2z'), solid('M9 8l8 4-8 4z', '#000')), ext: 'mp4 mov webm mkv avi m4v' },
  audio: { label: 'Audio', color: '#4dc4a8', body: dot(6.5, 18.5, 3.5) + dot(17.5, 16.5, 3.5) + line('M9 18.5V5l11-2.5v14M9 9l11-2.5', 2), ext: 'mp3 wav m4a aac flac ogg opus' },
  font: { label: 'Fonts', color: '#e57373', body: line('M2 20L8 4l6 16M4.5 14h7', 2.2) + ring(18, 16.5, 3.5, 2) + line('M21.5 12v8', 2), ext: 'ttf otf woff woff2 eot' },
  pdf: { label: 'PDF', color: '#e5534b', body: line('M5 8V2h9l5 5v1M14 2v5h5M5 22h14', 1.6) + cut(solid('M1 9h22v11H1z'), punch('PDF', 12, 14.5, 4, 7, 1.5)), ext: 'pdf' },
  word: { label: 'Documents', color: '#4a86d8', body: line(PAGE, 1.6) + line('M8 11l1.5 7 2.5-5 2.5 5 1.5-7'), ext: 'doc docx odt rtf' },
  csv: { label: 'Tables, spreadsheets', color: '#3faf6c', body: solid('M3 4h18v5.5H3z') + line('M3 4h18v16H3zM3 9.5h18M3 15h18M9 9.5V20M15 9.5V20', 1.6), ext: 'csv tsv xls xlsx ods parquet' },
  notebook: { label: 'Notebooks', color: '#f37626', body: line('M6 2h14v20H6zM3 6h5M3 12h5M3 18h5M11 8h6M11 12h6'), ext: 'ipynb' },
  archive: { label: 'Archives', color: '#c9a15a', body: line('M4 2h16v20H4z') + line('M10 3.5h2M12 6h2M10 8.5h2M12 11h2', 2.2) + solid('M9.5 14h5v5h-5z'), ext: 'zip tar gz tgz bz2 xz 7z rar zst' },
  binary: { label: 'Programs, binaries', color: '#8fa3ad', body: type('10', 12, 6.5, 6, 8, 2) + type('01', 12, 17.5, 6, 8, 2), ext: 'exe dll so dylib bin dat o obj wasm msi dmg appimage deb rpm' },
  log: { label: 'Logs', color: '#9e9e6a', body: line('M3 5h2M8 5h13M3 10h2M8 10h9M3 15h2M8 15h12M3 20h2M8 20h6', 2), ext: 'log' },
  text: { label: 'Text', color: '#aab2bd', body: line(PAGE) + line('M8 11h8M8 14.5h8M8 18h5', 1.6), ext: 'txt text' },
  lock: { label: 'Lock files', color: '#a0a0a0', body: cut(PADLOCK, dot(12, 15, 2, '#000') + hole('M12 15v4', 2)), ext: 'lock lockb' },
  prisma: { label: 'Prisma', color: '#7f9cf5', body: line('M13 1.5L3 17l7 5.5 11-3.5zM13 1.5l-3 21'), ext: 'prisma' },
  terraform: { label: 'Terraform', color: '#8e6fd8', body: solid('M2 2l6 3.5v7L2 9zM9 6l6 3.5v7L9 13zM16 9.5L22 6v7l-6 3.5zM9 14.5l6 3.5v6l-6-3.5z'), ext: 'tf tfvars hcl' },
  nix: { label: 'Nix', color: '#7ebae4', body: [0, 60, 120, 180, 240, 300].map((a) => `<path stroke-width="2.6" transform="rotate(${a} 12 12)" d="M12 12V2M12 6l3.5-2"/>`).join(''), ext: 'nix' },

  folder: { label: 'Folder', color: '#c8a45c', body: line(FOLDER) },
  folderOpen: { label: 'Open folder', color: '#c8a45c', body: line('M2 19V6.5A1.5 1.5 0 0 1 3.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v2.5M2 19l3.5-7.5H23L19.5 20H3z') },
  folderSrc: { label: 'src', color: '#5a9fe0', body: marked(line('M9.5 11l-3 3 3 3M14.5 11l3 3-3 3')), folders: 'src source sources' },
  folderTest: { label: 'Test folders', color: '#66bb6a', body: marked(solid('M10 10h4v1h-.8v2l3.3 5h-9l3.3-5v-2H10z')), folders: 'test tests __tests__ spec specs e2e testing' },
  folderModules: { label: 'node_modules', color: '#8bc34a', body: marked(solid('M7.5 11h9v7H14v-4.5h-2V18H7.5z')), folders: 'node_modules' },
  folderGit: { label: '.git', color: '#f05033', body: marked(solid('M12 9.5l5 4.5-5 4.5L7 14z')), folders: '.git .gitlab' },
  folderPublic: { label: 'public', color: '#4dc4a8', body: marked(ring(12, 14, 4.5, 1.4) + line('M7.5 14h9M12 9.5c-2.5 2.5-2.5 6.5 0 9M12 9.5c2.5 2.5 2.5 6.5 0 9', 1.2)), folders: 'public static www wwwroot' },
  folderDist: { label: 'Build output', color: '#b08968', body: marked(solid('M7.5 13h9v5h-9z') + line('M7.5 12.5L9 10h6l1.5 2.5', 1.4)), folders: 'dist build out output .output .next .nuxt' },
  folderDocs: { label: 'docs', color: '#7aa2d6', body: marked(line('M7.5 11h9M7.5 14h9M7.5 17h6', 1.6)), folders: 'docs doc documentation wiki' },
  folderComponents: { label: 'Components', color: '#4dc4a8', body: marked(solid('M7 10h4v4H7zM13 10h4v4h-4zM7 15h4v3.5H7z') + line('M15 14.5l2 2.2-2 2.2-2-2.2z', 1.2)), folders: 'components component ui widgets' },
  folderViewsPages: { label: 'Views, pages', color: '#5fa8f5', body: marked(line('M8.5 9.5h5l2 2v7h-7z', 1.6) + line('M10.5 13.5h3M10.5 16h3', 1.3)), folders: 'views pages screens' },
  folderLayouts: { label: 'Layouts', color: '#9b8cf0', body: marked(line('M6.5 10h11v8.5h-11zM6.5 13h11M10.5 13v5.5', 1.6)), folders: 'layouts layout' },
  folderAssets: { label: 'Assets', color: '#e0a458', body: marked(dot(9, 16.5, 2.3) + solid('M14 9.5l3.5 6h-7z') + solid('M13.5 16.5h4v2.5h-4z')), folders: 'assets resources res' },
  folderImages: { label: 'Images', color: '#b07cd8', body: marked(solid('M6 18.5l4-6.5 2.5 3.5 2-2.5 3.5 5.5z') + dot(15, 11, 1.5)), folders: 'images img imgs pictures photos screenshots media' },
  folderIcons: { label: 'Icons', color: '#ffb13b', body: marked(solid('M12 9l1.5 3.8 4 .2-3.1 2.6 1.1 3.9-3.5-2.2-3.500 2.2 1.1-3.9-3.100-2.6 4-.2z')), folders: 'icons icon svg sprites' },
  folderStyles: { label: 'Styles', color: '#cd6799', body: marked(solid('M12 9c2.5 3 4 4.800 4 6.500a4 4 0 0 1-8 0c0-1.700 1.500-3.500 4-6.500z')), folders: 'styles style css scss sass' },
  folderFonts: { label: 'Fonts', color: '#e57373', body: marked(line('M8 18.500l4-9 4 9M9.500 15.500h5', 2)), folders: 'fonts font typography' },
  folderThemes: { label: 'Themes', color: '#d975c9', body: marked(ring(12, 14, 4.5, 1.6) + solid('M12 9.500a4.500 4.500 0 0 1 0 9z')), folders: 'themes theme skins' },
  folderScripts: { label: 'Scripts', color: '#89e051', body: marked(line('M7.500 10.500l4 3.500-4 3.500M12.500 18h4.500', 2)), folders: 'scripts script' },
  folderConfig: { label: 'Config', color: '#8a96a8', body: marked(ring(12, 14, 2.6, 1.8) + line('M12 9v2.4M12 16.600V19M7 14h2.400M14.600 14H17M8.500 10.500l1.700 1.700M13.800 15.800l1.700 1.700M8.500 17.500l1.700-1.700M13.800 12.200l1.700-1.700', 1.6)), folders: 'config configs configuration settings .config' },
  folderLibraries: { label: 'Libraries', color: '#c0764a', body: marked(line('M8 10v8.500M11 10v8.500M13.500 10.500l3.500 8', 2.2)), folders: 'lib libs library' },
  folderUtilities: { label: 'Utilities', color: '#a0a8b8', body: marked(ring(14.5, 11.8, 2.4, 2) + line('M12.800 13.500L8 18.300', 2.8)), folders: 'utils util utilities helpers helper' },
  folderTools: { label: 'Tools', color: '#c9a15a', body: marked(solid('M8 9.500h8v3.500H8z') + line('M12 13v6', 2.6)), folders: 'tools tooling devtools' },
  folderHooksComposables: { label: 'Hooks, composables', color: '#a66fd8', body: marked(line('M13.500 9.500v5.500a3.200 3.200 0 0 1-6.400 0M13.500 9.500h3', 2)), folders: 'hooks composables composable' },
  folderStoresState: { label: 'Stores, state', color: '#f2c14e', body: marked(solid('M12 9l6 2.800-6 2.800-6-2.800z') + line('M6.500 14.500l5.500 2.600 5.500-2.600M7.500 17.500l4.500 2 4.500-2', 1.3)), folders: 'stores store state redux pinia' },
  folderServices: { label: 'Services', color: '#6cb4ee', body: marked(solid('M9 18a3 3 0 0 1-.3-6 3.800 3.800 0 0 1 7.200-.5A3.300 3.300 0 0 1 15.500 18z')), folders: 'services service' },
  folderApi: { label: 'API', color: '#f06292', body: marked(line('M7 11.500h10l-2.500-2.500M17 16.500H7l2.500 2.500', 1.8)), folders: 'api apis graphql rest' },
  folderRoutes: { label: 'Routes', color: '#ff8a65', body: marked(line('M12 19v-5L8 10M12 14l4-4M8 13v-3h3M16 13v-3h-3', 1.6)), folders: 'routes route router routing' },
  folderModels: { label: 'Models', color: '#7986cb', body: marked(line('M12 9.500l4.500 2.200v4.800L12 19l-4.500-2.500v-4.800zM7.500 11.700L12 14l4.500-2.300M12 14v5', 1.3)), folders: 'models model entities schemas' },
  folderTypes: { label: 'Types', color: '#3d8bd9', body: marked(line('M8 10.500h8M12 10.500v8.500', 2.8)), folders: 'types typings @types interfaces' },
  folderPlugins: { label: 'Plugins', color: '#9ccc65', body: marked(line('M10 9v3M14 9v3M12 17v2.500', 1.8) + solid('M8 12h8v1.500a4 4 0 0 1-8 0z')), folders: 'plugins plugin extensions addons' },
  folderLanguages: { label: 'Languages', color: '#4fc3f7', body: marked(line('M6.500 9.500h11v7h-6l-3 3v-3h-2z', 1.6) + dot(9.5, 13, 0.9) + dot(12, 13, 0.9) + dot(14.5, 13, 0.9)), folders: 'i18n l10n locales locale lang languages translations' },
  folderDatabase: { label: 'Database', color: '#e8a33d', body: marked('<ellipse cx="12" cy="11" rx="4.5" ry="1.8" stroke-width="1.5"/>' + line('M7.500 11v6c0 1 2 1.800 4.500 1.800s4.500-.8 4.500-1.800v-6', 1.5)), folders: 'database databases db prisma' },
  folderMigrations: { label: 'Migrations', color: '#d4894a', body: marked(line('M9.500 19v-9L7 12.500M9.500 10l2.500 2.500M14.500 9.500v9l-2.500-2.500M14.500 18.500l2.500-2.500', 1.6)), folders: 'migrations migration seeds' },
  folderServer: { label: 'Server', color: '#66bb6a', body: marked(line('M7 9.500h10V13H7zM7 15h10v3.500H7z', 1.4) + dot(9.3, 11.2, 0.9) + dot(9.3, 16.8, 0.9)), folders: 'server servers backend' },
  folderClient: { label: 'Client', color: '#42a5f5', body: marked(line('M6.500 9.500h11v7h-11zM12 16.500v2.500M9 19h6', 1.6)), folders: 'client frontend web webapp' },
  folderShared: { label: 'Shared', color: '#26a69a', body: marked(ring(10, 14, 3.5, 1.5) + ring(14, 14, 3.5, 1.5)), folders: 'shared common' },
  folderCore: { label: 'Core', color: '#ef5350', body: marked(solid('M12 9l4.500 2.500v5L12 19l-4.500-2.500v-5z')), folders: 'core kernel engine' },
  folderMiddleware: { label: 'Middleware', color: '#ab47bc', body: marked(line('M12 9.500v9.500', 2.8) + line('M6 14h12l-2.500-2.500M18 14l-2.500 2.500', 1.3)), folders: 'middleware middlewares interceptors' },
  folderControllers: { label: 'Controllers', color: '#ffa726', body: marked(line('M7 11.500h10M7 16.500h10', 1.4) + dot(10, 11.5, 2) + dot(14, 16.5, 2)), folders: 'controllers controller handlers' },
  folderConstants: { label: 'Constants', color: '#78909c', body: marked(line('M7.500 11h9M10 11v8M14.500 11v6.500l1.500 1', 1.9)), folders: 'constants consts enums' },
  folderFeatures: { label: 'Features', color: '#ec407a', body: marked(line('M8.500 9.500V19', 1.8) + solid('M9 9.500h8l-2 2.800 2 2.700H9z')), folders: 'features feature modules' },
  folderAuthSecurity: { label: 'Auth, security', color: '#ffca28', body: marked(solid('M7.500 13h9v6h-9z') + line('M9.500 13v-1.500a2.500 2.500 0 0 1 5 0V13', 1.6)), folders: 'auth authentication security guards certs keys secrets' },
  folderEvents: { label: 'Events', color: '#ffb74d', body: marked(solid('M12 9c2.500 0 3.500 2 3.500 4.500l1.500 3H7l1.500-3C8.500 11 9.500 9 12 9zM10.500 17.500h3a1.500 1.500 0 0 1-3 0z')), folders: 'events event listeners notifications' },
  folderJobsWorkers: { label: 'Jobs, workers', color: '#8d6e63', body: marked(line('M16.500 13a4.500 4.500 0 0 0-8.500-1M7.500 15a4.500 4.500 0 0 0 8.500 1M8 9v3h3M16 19v-3h-3', 1.5)), folders: 'jobs workers worker queue queues tasks cron' },
  folderWorkflows: { label: 'Workflows', color: '#5c9ded', body: marked(dot(8, 11, 1.9) + dot(16, 14, 1.9) + dot(8, 17.5, 1.9) + line('M8 11l8 3-8 3.500', 1.2)), folders: 'workflows pipelines .circleci ci' },
  folderEmails: { label: 'Emails', color: '#7e9cd8', body: marked(line('M6.500 10.500h11v8h-11zM6.500 11l5.500 4 5.500-4', 1.6)), folders: 'emails email mail mails mailers' },
  folderTemplates: { label: 'Templates', color: '#90a4ae', body: marked(line('M7 11.500v-2h2M15 9.500h2v2M17 17v2h-2M9 19H7v-2M11 9.500h2M11 19h2M7 13.500v1.500M17 13.500v1.500', 1.6)), folders: 'templates template stubs scaffolds' },
  folderExamples: { label: 'Examples', color: '#29b6f6', body: marked(solid('M9 9.500l8 4.700-8 4.800z')), folders: 'examples example demo demos samples sample' },
  folderMocksFixtures: { label: 'Mocks, fixtures', color: '#ba68c8', body: marked('<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.500 10.500h11v3.5c0 3-2 5-3.500 4l-2-2-2 2c-1.5 1-3.5-1-3.500-4zM8 13a1.500 1.200 0 1 0 3 0a1.500 1.200 0 1 0-3 0zM13 13a1.500 1.200 0 1 0 3 0a1.500 1.200 0 1 0-3 0z"/>'), folders: 'mocks mock __mocks__ fixtures fixture stubbed __fixtures__ __snapshots__' },
  folderData: { label: 'Data', color: '#26c6da', body: marked(solid('M7 14h2.500v5H7zM10.800 9.500h2.500V19h-2.500zM14.600 12h2.500v7h-2.500z')), folders: 'data datasets json' },
  folderLogs: { label: 'Logs', color: '#9e9e6a', body: marked(ring(12, 14, 4.7, 1.5) + line('M12 11.500V14l2 1.500', 1.5)), folders: 'logs log' },
  folderTemporary: { label: 'Temporary', color: '#b0bec5', body: marked(line('M8 9.500h8M8 19h8M9 9.500c0 3 6 6.500 6 9.500M15 9.500c0 3-6 6.500-6 9.500', 1.6)), folders: 'temp tmp .tmp .temp' },
  folderCache: { label: 'Cache', color: '#fdd835', body: marked(solid('M13.500 8.500L7.500 15h4l-1 5 6-7h-4z')), folders: 'cache .cache .turbo .parcel-cache __pycache__' },
  folderBinaries: { label: 'Binaries', color: '#8fa3ad', body: marked(type('10', 12, 14.2, 3.5, 7.5, 1.7)), folders: 'bin binaries sbin' },
  folderPackages: { label: 'Packages', color: '#d7a86e', body: marked(line('M7 11.500h10V19H7zM7 11.500L8.500 9h7l1.500 2.500', 1.6) + solid('M10.500 11.500h3v3.5h-3z')), folders: 'packages package pkg crates' },
  folderApps: { label: 'Apps', color: '#7c8cf8', body: marked(solid('M8 9.500h3.500V13H8zM13 9.500h3.500V13H13zM8 15h3.500v3.500H8zM13 15h3.500v3.500H13z')), folders: 'apps app applications' },
  folderGithub: { label: '.github', color: '#c9ccd3', body: marked(solid('M8 9l2.500 2h3L16 9l.5 4c1 3-1 6-4.500 6s-5.500-3-4.500-6z')), folders: '.github' },
  folderVscode: { label: '.vscode', color: '#3a9ae0', body: marked(line('M16 9.500v9.500l-3-1.500-5.500-6M16 9.500L13 11l-5.500 6M13 11v6.500', 1.5)), folders: '.vscode .idea .zed' },
  folderClaude: { label: '.claude', color: '#d97757', body: marked(line('M12 9v10M7 14h10M8.500 10.500l7 7M15.500 10.500l-7 7', 1.7)), folders: '.claude .agents .cursor' },
  folderHusky: { label: '.husky', color: '#bcaaa4', body: marked(dot(8.5, 12.5, 1.4) + dot(12, 10.5, 1.4) + dot(15.5, 12.5, 1.4) + solid('M12 13.500c2.500 0 4.500 4 2.500 5.500-1 .5-1.500-.5-2.500-.5s-1.500 1-2.500.5c-2-1.500 0-5.5 2.500-5.500z')), folders: '.husky .githooks' },
  folderDocker: { label: 'Docker', color: '#2496ed', body: marked(solid('M6 14h10c0-1.500.5-2 1-2.500.5.5 1 1 .8 2h1c-.8 1.300-1.500 1.500-2.300 1.500-1 3-3 4-5.500 4C8 19 6 17 6 14zM8 10.500h2.500V13H8zM11 10.500h2.500V13H11z')), folders: 'docker .docker .devcontainer containers' },
  folderTauri: { label: 'Tauri', color: '#ffc131', body: marked(ring(13, 12, 3, 1.6) + ring(11, 16, 3, 1.6) + dot(13, 12, 1) + dot(11, 16, 1)), folders: 'src-tauri' },
  folderElectronDesktop: { label: 'Electron, desktop', color: '#80deea', body: marked('<ellipse cx="12" cy="14" rx="6" ry="2.4" stroke-width="1.2" transform="rotate(35 12 14)"/><ellipse cx="12" cy="14" rx="6" ry="2.4" stroke-width="1.2" transform="rotate(-35 12 14)"/>' + dot(12, 14, 1.5)), folders: 'electron desktop native' },
  folderMobile: { label: 'Mobile', color: '#81c784', body: marked(line('M9 9h6v10.500H9z', 1.6) + line('M11 17.500h2', 1.4)), folders: 'mobile ios android' },
  folderRustTarget: { label: 'Rust target', color: '#e0956a', body: marked(ring(12, 14, 4.7, 1.5) + dot(12, 14, 2)), folders: 'target' },
  folderVendor: { label: 'Vendor', color: '#a1887f', body: marked(line('M7.500 12.500h9l-.8 6.500H8.300zM10 12.500v-1a2 2 0 0 1 4 0v1', 1.6)), folders: 'vendor third_party third-party external deps' },
  folderCoverage: { label: 'Coverage', color: '#4caf50', body: marked(line('M7 14.500l3.500 3.500L17 10.500', 2.8)), folders: 'coverage reports .nyc_output' },
  folderSidecar: { label: 'Sidecar', color: '#90caf9', body: marked(solid('M6.500 12h7c2.500 0 4 1.500 4 4h-11z') + dot(9, 17.5, 1.8) + dot(15, 17.5, 1.8)), folders: 'sidecar daemon' },
  folderSpikesExperiments: { label: 'Spikes, experiments', color: '#aed581', body: marked(line('M10 9.500h4M10.500 9.500v7a1.500 1.500 0 0 0 3 0v-7', 1.5) + solid('M10.500 13.500h3v3a1.500 1.500 0 0 1-3 0z')), folders: 'spikes spike experiments sandbox playground prototypes' },
  folderMockupsDesign: { label: 'Mockups, design', color: '#f48fb1', body: marked(line('M8 18.500l1-3.500 6-6 2.500 2.500-6 6zM13 11l2.500 2.5', 1.5)), folders: 'mockups mockup design designs wireframes' },
} satisfies Record<string, IconArt>

export type ArtId = keyof typeof ICON_ART

/** The icon as an SVG file's text, in one color. Black by default: the tree uses it as a mask. */
export function artSvg(id: ArtId, color = '#000') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" color="${color}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON_ART[id].body}</svg>`
}

export const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`
