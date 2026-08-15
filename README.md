# meshly-client

Tauri 2 desktop shell for `meshly-core-client`. Wraps the pure P2P
tunnel binary with a React UI: log in to `https://meshly.link`, register
your device's NodeID, toggle which `[[consume]]` services to bring up,
watch the byte counters in real time.

```bash
pnpm install
pnpm dev               # browser preview on :5173
pnpm tauri dev         # full desktop app (needs sidecar in binaries/)
pnpm tauri build       # produce .app / .msi / .deb
```

See [AGENTS.md](./AGENTS.md) for the architecture and conventions.

## What this app does NOT do

- It does not manage users, groups, or grants. Those CRUD screens live in
  the meshly-web web UI at `https://meshly.link`.
- It does not auto-update yet (no `tauri-plugin-updater` in v1).
- It does not run on mobile (Tauri Android/iOS targets are not built).
