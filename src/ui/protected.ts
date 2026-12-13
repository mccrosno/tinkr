// What Tinkr protects, in one place (docs/design/skins-3.1.0.md §3.2, F6): the cards where
// Claude asks the user something, the Stop button, and the parts of the window no skin draws.
//
//  - Plugins' `api.ui.modify` leaves the cards alone (ui/modify.ts), overlays and tours keep
//    clear of a card that is waiting (ui/overlays.ts, TourOverlay.vue), and grabbing words
//    skips them (ui/grab.ts).
//  - Skins: these targets' contracts are `protected` (kit/skin/targets): no words of a skin's
//    own, checked where drawn, armed only once seen, the plain look and then a dialog of
//    their own if something still hides them (kit/skin/plain.ts).
//  - Escape hatches (D5): the command palette, Appearance, Tinkr's confirm dialogs and alerts
//    carry `data-tk-skins="off"`, so everything in them is drawn in Tinkr's own look.

/** The cards where Claude asks the user something (permission, plan, question, start-a-chat). */
export const CARDS = '[data-tk-part~="chat.permission"]'
/** Those cards while they wait for an answer. */
export const PENDING_CARDS = `${CARDS}[data-tk-state~="pending"]`

/** Skin targets that are protected: their contracts say `protected: true` (checked by a test). */
export const PROTECTED_TARGETS = ['tk-stop', 'view:permission', 'view:question'] as const

/** Inside one of these, every skin is Tinkr's own (kit/skin/registry.ts rule 1). */
export const ESCAPE_HATCH = '[data-tk-skins="off"]'
