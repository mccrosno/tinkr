# Flow chart layout: working notes (release-3.3.0)

Where the flow chart renderer's layout work stands, written so it can be picked up on another machine.
Files: `src/chat/blocks/flowLayout.ts`, `test/flowLayout.test.ts`. Run only
`bun test test/flowLayout.test.ts` and `bun run typecheck` (look for `flowLayout` in the output).

## What is in the code

1. **Layered engine (the default).** Ranks as rows, a lane per group, then routing. This round it got:
   - A candidate router (`Pick`, `geo`, `meet`, `cost`, `choose`, `allocatePorts`) that chooses, for each line,
     which side it leaves and enters by and where the line runs, by cost: turns, length, crossings, running along
     another line. Exits from one box may share a point; arrivals from different boxes never do. Loops enter by a side,
     level with the middle.
   - Gaps between ranks sized to what the lines in them need (`wordsIn`, `stacked`, `headRoom`, `base`).
   - Packed rows (`packed`): each rank's position solved from constraints instead of fixed row steps. Falls back to
     strict rows when `tidy()` finds a box overlap, a line through a box, or unrelated lines along each other.
   - Plain boxes may leave by a side (`sideOk`; one-line revert is in the comment history of this file's notes below).
   - Column folding (`inColumns`) tuned: `COLUMN_STEP = 0.9`, markers join their source's group, folds that would cut a
     box name are refused.
2. **Free placement (opt-in, OFF by default).** `placeCells` anneals boxes into cells of a 2D grid (several candidate
   arrangements), `buildFree` routes lines with A* over a lattice of channels, `layoutFree` scores each routed candidate
   (`freeScore`) and keeps the best. Turn it on with `layoutFlow(flow, width, pins, columns, true)`. Results are cached.
   It is not wired into the app: `layoutFlow`'s `free` parameter defaults to `false`.

## Where it stands, honestly

- 51 tests pass, `flowLayout` typechecks clean, nothing else changed.
- Layered engine, ORDER fixture at 760px: 1205 -> about 810 tall, turns 17 -> 16. Other fixtures equal or smaller.
- Free placement is much shorter (ORDER about 728, ONE_ROUND 230, signup 230, CI/CD 496) but Matthew's verdict was that
  it looks thrown around and the lines do not take the best paths. He prefers clean over small. So it stays off.
- Known problems with free placement: a decision with three or more incoming lines plus two exits runs out of corners
  (falls back to layered); ORDER has more turns than layered (20 vs 16); layouts change a lot with small cost changes.
- Known problem in the layered engine: an AI-agent style chart (one box fanning out to several tools, which all feed one
  decision) draws a bundle of lines side by side in one channel (`bundled()` is about 373).

## Direction Matthew asked for next

"Take inspiration from other libraries": nothing like ELK or dagre is a dependency today. The proven recipe for clean
flowcharts (ELK layered, dagre, Graphviz dot) is: layer assignment, crossing minimisation by barycentre sweeps, node
placement that keeps long edges straight (Brandes-Koepf), then orthogonal routing with one channel per gap and
back edges routed outside. The layered engine here already follows that shape, so the likely work is making its
placement and channel assignment cleaner, not adding annealing. Adding `elkjs` is an option but is a new dependency
(large, async), so it needs Matthew's decision.

## Design decisions to remember

- Spec from Matthew: fewest turns; a decision's "no" leaves its left/right corner; loops enter by the side level with
  the middle; one attachment point per line per source; slanted lines only where lines must cross between neighbouring
  ranks; crossing styles break/hop/square/plain via `flowLook.crossing`; two-way pairs fold into one line; no line
  through a box, no unrelated lines along each other, no label over a box, line or label; everything inside the card;
  group frames split per run.
- `sideOk` (plain boxes leaving by a side) is a one-line toggle: the old rule was
  `source ? decision || back || !!links[edge]!.both : back || (!decision && !links[edge]!.both)`.
- `layoutFlow(..., free = false)` also switches free placement off for the layered-only tests that assert the layered
  engine's geometry (straight main spine, 14-step column, jump marker).

## Scripts (in `e2e/`, underscore-prefixed scratch)

- `_shots.ts <prefix> [job ...]` renders flows in the Tinkr dev copy over CDP (port 9333) to
  `<dev copy>/flows/<prefix><job>.png`. Paths inside are for the author's machine (`C:/Users/mcrosno/tinkr-dev-330`).
  Jobs include the ORDER chart (`1-full-dark`), the realistic examples (`r-cicd`, `r-support`, `r-signup`, `r-agent`)
  and small ones (loops, two-way).
- `_compare.ts` old vs new heights and turns across fixtures (needs an old copy of `flowLayout.ts` with an absolute
  `flowModel` import; `_flowLayout.before.txt` is the original file).
- `_one.ts`, `_free740.ts` free vs layered numbers per fixture and width.

## Next steps, in order

1. Decide with Matthew: improve the layered engine's cleanliness (placement and channel assignment), or adopt `elkjs`.
2. Fix the bundled-lines case (AI-agent example) in the layered engine.
3. If free placement is ever revived: give decisions more attachment points, and score on straightness of the main path.
