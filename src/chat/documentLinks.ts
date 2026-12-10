// Addresses written in a previewed Markdown file start from that file's folder, not from
// the open folder as those in a reply do.

/** `address` as seen from `folder`. Web addresses, anchors and full paths stay as they are. */
export function fromFolder(folder: string, address: string): string {
  if (!address || !folder || /^([a-z][a-z0-9+.-]*:|[\\/#])/i.test(address)) return address
  const [path, ...anchor] = address.split('#')
  const slashed = folder.replaceAll('\\', '/').replace(/\/+$/, '')
  const parts = slashed.split('/')
  for (const part of path!.replaceAll('\\', '/').split('/')) {
    if (part === '' || part === '.') continue
    // The drive or the first slash stays: there is nothing above it.
    if (part !== '..') parts.push(part)
    else if (parts.length > 1) parts.pop()
  }
  return [parts.join('/'), ...anchor].join('#')
}
