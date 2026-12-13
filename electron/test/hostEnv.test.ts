// Ported from the appimage tests in src-tauri/src/programs.rs.
import { describe, expect, test } from 'bun:test'
// @ts-expect-error plain CommonJS
import { appimageFixes, childEnv } from '../src/hostEnv.cjs'

const fix = (fixes: [string, string | null][], name: string) => fixes.find(([n]) => n === name)?.[1]
describe('AppImage environment fixes', () => {
  test('paths are taken out and the rest kept', () => {
    const f = appimageFixes('/tmp/.mount_Tinkr_abc', {
      PATH: '/tmp/.mount_Tinkr_abc/usr/bin/:/tmp/.mount_Tinkr_abc/bin/:/usr/local/bin:/usr/bin',
      LD_LIBRARY_PATH: '/tmp/.mount_Tinkr_abc/usr/lib/:/opt/mine/lib',
      PYTHONHOME: '/tmp/.mount_Tinkr_abc/usr/', GTK_DATA_PREFIX: '/tmp/.mount_Tinkr_abc',
      GSETTINGS_SCHEMA_DIR: '/tmp/.mount_Tinkr_abc//usr/share/glib-2.0/schemas',
      XDG_DATA_DIRS: '/tmp/.mount_Tinkr_abc/usr/share:/usr/share:/usr/local/share:/usr/share', HOME: '/home/me',
    })
    expect(fix(f, 'PATH')).toBe('/usr/local/bin:/usr/bin')
    expect(fix(f, 'LD_LIBRARY_PATH')).toBe('/opt/mine/lib')
    for (const n of ['PYTHONHOME', 'GTK_DATA_PREFIX', 'GSETTINGS_SCHEMA_DIR']) expect(fix(f, n)).toBeNull()
    expect(fix(f, 'XDG_DATA_DIRS')).toBe('/usr/share:/usr/local/share')
    expect(fix(f, 'HOME')).toBeUndefined()
  })
  test('runtime variables and a forced theme are removed; the user\'s theme stays', () => {
    const f = appimageFixes('/tmp/.mount_x/', { APPDIR: '/tmp/.mount_x', APPIMAGE: '/home/me/Tinkr.AppImage', OWD: '/home/me', GTK_THEME: 'Adwaita:dark' })
    for (const n of ['APPDIR', 'APPIMAGE', 'OWD', 'GTK_THEME']) expect(fix(f, n)).toBeNull()
    expect(appimageFixes('/tmp/.mount_x', { GTK_THEME: 'Breeze-Dark' })).toEqual([])
  })
  test('the folder must match whole names; an APPDIR that matches everything changes nothing', () => {
    expect(fix(appimageFixes('/tmp/.mount_x', { PATH: '/tmp/.mount_x2/bin:/tmp/.mount_x/bin' }), 'PATH')).toBe('/tmp/.mount_x2/bin')
    expect(appimageFixes('/', { PATH: '/usr/bin' })).toEqual([])
    expect(appimageFixes('relative', { PATH: 'relative/bin' })).toEqual([])
  })
  test('childEnv applies the fixes, then the extra variables on top', () => {
    const env = childEnv({ X: '1' }, { APPDIR: '/tmp/.mount_x', PATH: '/tmp/.mount_x/bin:/usr/bin', HOME: '/h' })
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', X: '1' })
  })
})
