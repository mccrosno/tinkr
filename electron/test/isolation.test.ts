import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error a CommonJS module
import { ISOLATION_HEADERS, isolated } from '../src/isolation.cjs'

describe('isolation headers', () => {
  test('are added to a page response and its other headers and body are kept', async () => {
    const out: Response = isolated(new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    expect(out.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin')
    expect(out.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless')
    expect(out.headers.get('Content-Type')).toBe('text/html')
    expect(out.status).toBe(200)
    expect(await out.text()).toBe('<html>')
  })

  test('replace ones the response already had', () => {
    const out: Response = isolated(new Response('', { headers: { 'Cross-Origin-Embedder-Policy': 'unsafe-none' } }))
    expect(out.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless')
  })

  test('are the same ones the development server sends', () => {
    const vite = readFileSync(join(import.meta.dir, '../../vite.config.ts'), 'utf8')
    for (const [name, value] of Object.entries(ISOLATION_HEADERS)) expect(vite).toContain(`'${name}': '${value}'`)
  })
})
