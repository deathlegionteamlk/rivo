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

**A small Vite-style tool: native ESM dev server, hot reload, production builds and a plugin API.**

<img src="https://user-images.githubusercontent.com/74038190/212751818-13da6fd2-27ca-45c4-9c64-3940ccfa6fd3.gif" width="320" alt="Rivo web development server animation"/>
<img src="https://user-images.githubusercontent.com/74038190/216122041-518ac897-8d92-4c6b-9b3f-ca01dcaf38ee.gif" width="420" alt="Rivo build tool animation"/>

[Why](#why-rivo) · [Quick start](#quick-start) · [Commands](#commands) · [Features](#features) · [Limits](#limitations) · [FAQ](#faq)

</div>

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>

## Why Rivo

Rivo runs on plain Node.js with nothing to install underneath it. It follows Vite's habits, so the config and plugin hooks will look familiar. It's at version 0.1.0. It doesn't replace Vite for a serious React or Vue app, and pretending otherwise would waste your afternoon.

## Quick start

Needs Node.js 18 or newer. Rivo isn't on npm, so run it from the source folder.

```bash
node /path/to/rivo/packages/cli/bin/rivo.js create my-app
cd my-app
node /path/to/rivo/packages/cli/bin/rivo.js dev
```

Templates: `vanilla`, `vanilla-ts`, `jsx`, `library`, `ssr`. Choose one with `--template`.

<div align="center"><img src="https://user-images.githubusercontent.com/74038190/229223263-cf2f4ba0-5e37-4835-a698-0dbe098d1249.gif" width="380" alt="Coding with Rivo animation"/></div>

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

## Features

- **Dev server:** native ES modules, caching headers, custom middleware and a module graph endpoint.
- **Hot module replacement:** module graph with update boundaries and circular import handling.
- **Production build:** hashed JavaScript and CSS, manifest, public file copying and library mode.
- **CSS:** CSS Modules scoping and minification.
- **Plugins:** `resolveId`, `load`, `transform` and `transformIndexHtml` hooks with `pre` and `post` ordering.
- **Config:** `defineConfig`, `.env` files and `RIVO_` or `VITE_` public prefixes.

## Limitations

- No tree-shaking or chunk splitting yet.
- No React Fast Refresh, Vue SFC, Svelte, Sass, Less or PostCSS in the core.
- TypeScript types are only lightly stripped, and JSX support is minimal.
- The browser HMR client, proxy, `public/` folder and base path aren't fully tested.

## Tests

```bash
npm test
```

18 of 18 tests passed on Node 22. Feature status is listed in [docs/FEATURE_MATRIX.md](docs/FEATURE_MATRIX.md).

## FAQ

### Is Rivo a Vite alternative?

For small vanilla JavaScript projects and experiments, yes. For framework apps, stick with Vite for now.

### Does Rivo have dependencies?

No. The core runs on Node.js alone.

### Can I use TypeScript?

Simple type annotations work. Full TypeScript parsing needs an external compiler.

### Who builds Rivo?

[Death Legion Team](https://github.com/deathlegionteamlk), developers from Sri Lanka.

## License

MIT, as declared in `package.json`.

<img src="https://user-images.githubusercontent.com/74038190/212284100-561aa473-3905-4a80-b561-0d28506553ee.gif" width="100%" alt=""/>
