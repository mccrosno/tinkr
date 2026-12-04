// Whether the browser view has the keyboard. Tinkr's own page doesn't count it as focus,
// so code asking "is the user in Tinkr?" has to ask here too.

let focused = false

export const browserHasFocus = () => focused
export const setBrowserFocus = (value: boolean) => {
  focused = value
}
