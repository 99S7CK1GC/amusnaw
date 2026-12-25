# Amusnaw

Local-first native Rust + Tauri v2 + React 19 chess coach powered by Stockfish 19.

- **Website:** https://99s7ck1gc.github.io/amusnaw/
- **Repository:** https://github.com/99S7CK1GC/amusnaw
- **Releases:** https://github.com/99S7CK1GC/amusnaw/releases

## Structure

- `src/` — React 19 + TypeScript UI (Play, Guides, Puzzles, Review, Chess.com-style move analysis)
- `src-tauri/` — Rust / Tauri v2 backend (`chess_core`, Stockfish 19 integration, opening book, guides, puzzles, local store, Android scaffold)
- `data/` — Local openings (`openings.tsv`), guides (`guides.json`), and puzzles (`puzzles.json`)
- `docs/` — Static landing website served via GitHub Pages
- `tests/` — TypeScript unit tests

## Development

```bash
pnpm install
pnpm dev          # Frontend dev server
npm test          # Unit tests
pnpm build        # Type check + production frontend build
pnpm tauri build  # Build desktop binary
```

`pnpm tauri build` produces the release binary at `src-tauri/target/release/amusnaw` (desktop bundling is configured in `src-tauri/tauri.conf.json`).
