# Sidecar spike

Throwaway spike for checking authentication and a Bun-compiled sidecar.

Speaks one JSON object per line over stdio:

```bash
echo '{"type":"auth"}' | bun index.ts
echo '{"type":"prompt","text":"Say hello in five words."}' | bun index.ts
```

```bash
bun run build
```

`bun run build` writes `dist/tinkr-sidecar.exe` (Windows x64 only for now).
