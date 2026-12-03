# Orion AI Engine

The core TypeScript, Bun, and Rust runtime powering the **Orion AI** coding agent CLI (`orion`).

## Architecture

Orion AI Engine is organized as a Bun + Cargo monorepo under `packages/cli/engine/`:

### TypeScript Packages (`packages/`)

| Package | Purpose |
| --- | --- |
| `packages/coding-agent` | Main interactive and headless CLI application (`orion`), tools, sessions, plugins, and slash commands |
| `packages/agent` | Core agent loop, tool execution runtime, compaction, and state management |
| `packages/ai` | Multi-provider LLM streaming client and provider adapters |
| `packages/catalog` | Model catalog, provider descriptors, and compatibility rules |
| `packages/tui` | Reactive terminal UI framework, layout engine, themes, and renderers |
| `packages/natives` | Native N-API bindings to Rust crates |
| `packages/utils` | Shared utilities, path/config resolution (`~/.orion-cli`), logging, and streams |
| `packages/stats` | Local usage & session observability dashboard (`orion stats`) |
| `packages/mnemopi` | Local memory indexing and retrieval |
| `packages/wire` | Wire protocol and schema definitions |
| `packages/omptype` | Schema validation runtime |
| `packages/snapcompact` | Context and media compaction utilities |
| `packages/browser-relay` | Browser automation relay extension & host protocol |
| `packages/collab-web` | Collaborative session export viewer and web relay |

### Rust Crates (`crates/`)

Performance-critical native modules compiled via Cargo and exposed through `packages/natives`:

- `crates/natives`: N-API host binding layer
- `crates/ast`, `crates/edit`, `crates/diff`: AST parsing, structural search/edit, and diffing
- `crates/shell`, `crates/builtins`, `crates/vcs`: Native shell, built-in commands, and Git/JJ VCS operations
- `crates/vfs`, `crates/xfs`, `crates/iso`, `crates/web`, `crates/predict`, `crates/voice`: Virtual filesystem, web/fetch, completion, and auxiliary subsystems

## Development

```bash
# Run Orion CLI directly from source
bun packages/coding-agent/src/cli.ts --version
bun packages/coding-agent/src/cli.ts --help

# Typecheck and lint
bun run check:ts
bun run check:rs

# Run tests
bun run test:ts
bun run test:rs
```

## Configuration

Orion CLI stores configuration, sessions, logs, and plugins under `~/.orion-cli/` (and project-local overrides in `.orion-cli/`).

## License

MIT
