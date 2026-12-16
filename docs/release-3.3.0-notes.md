# Tinkr 3.3.0: where things stand (2026-12-15, end of day)

Branch `release-3.3.0`, from origin/main 3.2.1. package.json is 3.3.0. Not merged, not published.

## Done in this branch
- "/" commands anywhere in the message.
- ACP agents: picture and file input, and steering a running turn.
- Reply style setting (Compact, Balanced, Visual) and the option to load web pictures automatically.
- Reply layouts `:::beside`, `:::columns`, `:::row`, with a plugin API.
- Flow chart polish: hues, slanted lines with crossing breaks (setting `chat.flowCrossing`: break, hop, square, plain), column wrapping of tall flows, side entries and exits, retry loops, per-gap head room.
- Fix for the `show` tool's expanded view not running a page's scripts (see below).
- Editor overhaul work from the separate editor chat (chat-31) is also in the working tree: EditorPane, EditorPanel, EditorTabs, `src/editor/*`, `src/stores/editor.ts`. Its typecheck errors (EditorPane, EditorPanel, EditorTabs, editorGroups.test) are not from flow code.

## The `show` expanded-view bug (fixed, not yet seen in the dev copy)
Cause: the large view injected a zoom script that declared globals (`var z`, `function set`). A page script with `let set` or `const z` then failed with "already declared", so none of the page's script ran. The inline view uses a script with no globals, which is why only the expanded view broke. The reporter's page (`lutmock/full.html`) has `let DESC=DS,set=2,...`.
Fix: `ZOOMING` in `src/app/pageView.ts` is wrapped in `(function(){ ... })()`. A structural test is in `test/pageView.test.ts`.
Still to do: show a dev-copy render of the expanded view in the chat (Matthew asked for it). `e2e/_page.ts` was a scratch script for that (not committed): push a message `{role:'artifact', artifact:{kind:'html',...}}`, click `[data-testid="expand-page"]`, screenshot. Also confirm `resize`, `innerHeight` and mouse hover work in the expanded view.

## Flow router redesign (chat-47, in progress)
Matthew approved a ground-up redesign of the routing in `src/chat/blocks/flowLayout.ts` (ports, candidate routes, scoring on turns/length/crossings, track packing). It may only touch `flowLayout.ts`, `test/flowLayout.test.ts` and underscore-named e2e scripts. Check its state before building on the current routing. Do not add more special cases to the old router. The 40 flow tests were passing when this was written.
Done 2026-12-15: column cuts that don't fit the card give way to the next-best cut; `direction: right` too long for the card is cut into bands (`inBands`); an expanded flow card may be up to 1280px wide. Known gaps: a big grouped flow (4 groups) still needs about 905px to fold, so it is one column at the chat's 740px; adjacent group frames in a folded column can sit 6px apart; list view does not merge two-way pairs; open flow charts don't redraw when the crossing setting changes.

## Before the 3.3.0 release
- What's new entry and a real tour in `src/tour/releases.ts` (inline webp pictures in `src/assets/whats-new/`, from a clean dev copy with fake data).
- Help articles in `src/app/help.ts`: reply style, auto-load pictures, "/" anywhere, ACP attachments and steering, layouts, flow changes (colors, crossing setting, columns), editor notes.
- Full `bun run typecheck` and `bun test`.
- Try Codex with a picture and a steered message in the dev UI.
- Release steps only when Matthew asks: PR, `gh pr merge N --merge --admin`, `gh workflow run release.yml --ref main -F notes=@notes.md`.

## Dev copy
`dev-second.ps1 -ConfigDir C:/Users/mcrosno/tinkr-dev-330/config` with `unset TINKR_SIDECAR_EXE`, CDP port 9333, vite 1421. Flow screenshots: `bun e2e/_shots.ts <prefix> <jobs>` writes to `C:/Users/mcrosno/tinkr-dev-330/flows/`. `show` only displays files inside the project folder.
