<!--
SEO keywords: Rivo, Rivo build tool, Vite alternative, Vite compatible, web development server, dev server,
JavaScript bundler, build tool, native ESM dev server, ES modules, hot module replacement, HMR,
zero dependency bundler, zero dependencies, Node.js build tool, frontend tooling, TypeScript stripping,
JSX transform, CSS Modules, CSS minification, asset hashing, build manifest, library mode, plugin API,
static code inspection, secret scanning, circular dependency detection, Vite migration,
Death Legion Team, deathlegionteamlk, Sri Lankan developers, open source Sri Lanka
-->

<div align="center">

# Rivo: a zero-dependency web dev server and build tool for Node.js

**Dev server, hot reload, builds and plugins. Vite habits, a lot less machinery.**

<img src="https://user-images.githubusercontent.com/74038190/212751818-13da6fd2-27ca-45c4-9c64-3940ccfa6fd3.gif" width="320" alt="Rivo web development server"/>
<img src="https://user-images.githubusercontent.com/74038190/216122041-518ac897-8d92-4c6b-9b3f-ca01dcaf38ee.gif" width="420" alt="Rivo build tool"/>

[Why](#why-rivo) · [Quick start](#quick-start) · [Commands](#commands) · [What works](#what-works) · [What doesn't](#what-doesnt-yet) · [Benchmark](#benchmark) · [FAQ](#faq)

</div>

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## Why Rivo

You need Node and that's it. There's no dependency tree to babysit, and if you've written a Vite config or plugin, you'll find your way around.

It's 0.1.0. Use it for small projects and for poking at how a build tool works. If you have a real React or Vue app to ship, use Vite. We'd rather tell you now than after you've lost an afternoon.

## Quick start

Needs Node.js 18 or newer. Rivo isn't on npm, so run it from the source folder.

```bash
node /path/to/rivo/packages/cli/bin/rivo.js create my-app
cd my-app
node /path/to/rivo/packages/cli/bin/rivo.js dev
```

Templates: `vanilla`, `vanilla-ts`, `jsx`, `library`, `ssr`. Choose one with `--template`.

<div align="center"><img src="https://user-images.githubusercontent.com/74038190/229223263-cf2f4ba0-5e37-4835-a698-0dbe098d1249.gif" width="380" alt="Coding with Rivo"/></div>

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## Commands

| Command | What it does |
|---|---|
| `dev` | Starts the native ES module dev server |
| `build` | Makes a production build |
| `preview` | Serves that build locally |
| `create`, `init` | Scaffolds a starter project |
| `inspect` | Scans for secrets, `eval`, empty catches, TODO stubs and circular imports |
| `migrate` | Reports what to change when moving from Vite |
| `analyze` | Prints the build manifest |
| `optimize` | Lists your runtime dependencies |
| `doctor` | Checks your Node version and project setup |
| `clean` | Removes the cache and build output |
| `test` | Runs your tests |

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## What works

```mermaid
flowchart LR
  A[index.html] --> B[resolve] --> C[transform] --> D[plugins] --> E[dist/]
```

The dev server serves your files as native ES modules, with caching headers and room for your own middleware. Change a file and the server works out what needs updating, circular imports included.

`build` gives you hashed JS and CSS plus a manifest, copies `public/` over and has a library mode. CSS Modules and minification work.

Plugins get `resolveId`, `load`, `transform` and `transformIndexHtml`, ordered with `pre` and `post`. Config goes through `defineConfig`, and `.env` values are public only if they start with `RIVO_` or `VITE_`.

## What doesn't, yet

No tree-shaking. No chunk splitting. No React Fast Refresh, Vue SFC, Svelte, Sass, Less or PostCSS in the core.

TypeScript support only strips simple types, and JSX is basic. We also haven't fully tested the browser side of hot reload, the proxy, `public/` or the base path.

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## Benchmark

```bash
npm run bench
```

The test project is 40 ES modules, one CSS file and one HTML entry. These are medians of five runs.

<img src="benchmark.png" width="100%" alt="Rivo benchmark: cold build 18.3 ms, warm build 6.7 ms, dev server startup 11.4 ms, inspect scan 30.2 ms"/>

JavaScript output: 3,362 B (564 B gzip).

Run on Linux x64, one CPU core (Xeon 2.10 GHz), Node 22.24.0. It's a tiny project and we didn't run Vite or anything else beside it, so don't read this as "faster than X". Your numbers will differ.

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## Tests

```bash
npm test
```

18 of 18 tests passed on Node 22. Feature status is listed in [docs/FEATURE_MATRIX.md](docs/FEATURE_MATRIX.md).

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## FAQ

### Is Rivo a Vite alternative?

For a small vanilla JS project, sure. For a framework app, not yet.

### Does Rivo have dependencies?

None.

### Can I use TypeScript?

Simple annotations, yes. Anything clever needs a real TypeScript compiler.

### Who builds Rivo?

[Death Legion Team](https://github.com/deathlegionteamlk), developers from Sri Lanka.

## License

MIT, as declared in `package.json`.

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>
