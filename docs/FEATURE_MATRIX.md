# Rivo Feature Matrix (Verified Status)

Every entry reflects actual runtime verification in Node.js v18.20.4 on the current workspace.

| Subsystem | Feature | Status | Evidence / Notes |
| --- | --- | --- | --- |
| Rivo Core | `defineConfig`, `loadConfig`, merging, validation | Implemented and tested | `tests/core.test.js` |
| Rivo Core | `.env` loading, expansion, `RIVO_`/`VITE_` public prefix protection | Implemented and tested | `tests/core.test.js` |
| Rivo Core | Persistent content-aware disk cache (`.rivo/cache`) | Implemented and tested | `tests/core.test.js`, `tests/bundler-cli.test.js` |
| Rivo Core | Structured diagnostics (`RivoDiagnosticError`, formatter, logger) | Implemented and tested | `tests/core.test.js` |
| Rivo Resolver | Relative, absolute, alias, bare `node_modules` (`exports`/`main`) | Implemented and tested | `tests/resolver-compiler.test.js` |
| Rivo Resolver | Path traversal guard (`isPathInside` + `..` check) | Implemented and tested | `tests/hmr-server.test.js`, `tests/resolver-compiler.test.js` |
| Rivo Compiler | Static/dynamic ESM import extraction (comment-safe) | Implemented and tested | `tests/resolver-compiler.test.js` |
| Rivo Compiler | Lightweight TypeScript syntax stripping | Partially implemented | Covers `import type`, `interface`, `type`, `as`, basic annotations; full TS AST requires external compiler (e.g. Oxc/esbuild) |
| Rivo Compiler | Minimal JSX -> `h()` transform | Partially implemented | Handles standard elements & props; React Fast Refresh requires external plugin |
| Rivo Compiler | CSS Modules scoping & CSS/JS minification | Implemented and tested | `tests/resolver-compiler.test.js` |
| Rivo Plugin API | `enforce: pre/normal/post`, `resolveId`, `load`, `transform`, `transformIndexHtml`, timings | Implemented and tested | `tests/resolver-compiler.test.js` |
| Rivo HMR | `ModuleGraph`, boundary propagation, circular dep handling, RFC 6455 frame encode/decode | Implemented and tested | `tests/hmr-server.test.js` |
| Rivo HMR | Browser client runtime (`/@rivo/client`, error overlay, reconnect) | Implemented but not fully tested | Requires headless browser e2e test |
| Rivo Dev Server | Native ESM serving, ETag 304, CORS, custom middleware, `/@rivo/graph` | Implemented and tested | `tests/hmr-server.test.js` |
| Rivo Dev Server | HTTP proxy forwarding, `public/` dir, base path | Implemented but not fully tested | Implemented in `packages/dev-server/src/index.js` |
| Rivo Bundler | HTML entry, JS/CSS extraction & hashing, manifest, public copy, lib mode | Implemented and tested | `tests/bundler-cli.test.js` |
| Rivo Bundler | Tree-shaking & chunk splitting for dynamic imports | Planned | Currently outputs deterministic single bundle per format |
| Rivo CLI | `dev`, `build`, `preview`, `create`/`init`, `inspect`, `migrate`, `doctor`, `clean`, `analyze`, `optimize`, `test` | Implemented and tested | `tests/bundler-cli.test.js` |
| Rivo Inspect | Secret scan, `eval`/`new Function`, empty catch, TODO stubs, circular deps | Implemented and tested | `tests/bundler-cli.test.js`, self-scan run |
| Framework Integrations | Native React Fast Refresh, Vue SFC, Svelte, Solid, Preact, Qwik, Sass/Less/PostCSS | Unsupported in offline core | Requires external npm packages (`@vitejs/plugin-react`, `sass`, `postcss`, etc.) unavailable in this offline sandbox |
| Native Rust Backends | Rolldown / Oxc native binary bindings | Planned | Pure Node.js v18 core runs with zero dependencies |
