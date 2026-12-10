// url("./file") in a theme's CSS means that file in the plugin's folder. A theme's CSS is
// put in a <style> of the app's own page, where "./" would otherwise mean Tinkr's files.

const URL_IN_PLUGIN = /url\(\s*(?:"\.\/([^"\n]*)"|'\.\/([^'\n]*)'|\.\/([^\s"')]*))\s*\)/gi

/** `css` with each "./" url made into `resolve(path)`. Other urls are left alone. */
export function themeCssUrls(css: string, resolve: (path: string) => string): string {
  return String(css).replace(URL_IN_PLUGIN, (whole, double, single, bare) => {
    const written: string = double ?? single ?? bare
    // "?v=2" and "#icon" belong to the URL, not to the file's name.
    const cut = written.search(/[?#]/)
    const path = cut < 0 ? written : written.slice(0, cut)
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) throw new Error(`./${path}: ".." isn't allowed in paths`)
    const url = resolve(`./${path}`)
    // Built-in plugins have no folder: their paths come back as they were.
    if (url === `./${path}`) return whole
    return `url("${url}${cut < 0 ? '' : written.slice(cut).replace(/["\\]/g, '')}")`
  })
}
