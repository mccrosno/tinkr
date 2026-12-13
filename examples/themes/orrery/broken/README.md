# Orrery, broken on purpose

Each file here breaks one rule, to check that Tinkr falls back to its own look (3.1.0 step 2's
exit criteria, `docs/design/skins-3.1.0.md` §7.1). `test/skinConformance.test.ts` runs every one,
and the dev hook applies them in the app: `window.__tinkrSkins.apply('orrery-broken:<name>')`.

| Name | File | What's wrong | Caught |
|---|---|---|---|
| `needs-button` | `ring-span.html` | options on `<span>`s | compiling: "`opt.button` needs a `<button>`, found `<span>`" |
| `needs-button-code` | (code, `src/kit/skin/dev.ts`) | the same, as a code skin | drawing: falls back, `data-tk-skin-fallback="needs-button"` |
| `missing-port` | `horizon-no-port.html` | no `<tk-port name="end">` | compiling |
| `missing-port-code` | (code) | the same, as a code skin | drawing: `port` |
| `small-planets` | `horizon-small-planets.css` | window buttons 12×12 px | after layout: `small` |
| `covered-stop` | `stop-covered.html`, `.css` | something drawn over Stop | geometric check: `covered`; Stop is never armed |
| `late-stop` | (code) | changes Stop's name a moment after it passed | the pending watch: `attrs` |
