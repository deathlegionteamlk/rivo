import fs from 'node:fs';
import path from 'node:path';

export const TEMPLATES = ['vanilla', 'vanilla-ts', 'jsx', 'library', 'ssr'];

function getTemplateFiles(template, name) {
  const basePkg = {
    name,
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {
      dev: 'rivo dev',
      build: 'rivo build',
      preview: 'rivo preview',
    },
  };

  if (template === 'library') {
    return {
      'package.json': JSON.stringify(
        {
          ...basePkg,
          main: './dist/index.js',
          module: './dist/index.js',
          exports: { '.': './dist/index.js' },
        },
        null,
        2
      ),
      'rivo.config.mjs': `export default {\n  build: {\n    lib: { entry: 'src/index.js', fileName: 'index', formats: ['esm'] },\n  },\n};\n`,
      'src/index.js': `export function greet(name = 'world') {\n  return \`Hello from ${name}: \${name}!\`;\n}\n`,
    };
  }

  if (template === 'ssr') {
    return {
      'package.json': JSON.stringify(basePkg, null, 2),
      'index.html': `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${name}</title>\n</head>\n<body>\n  <div id="app"><!--ssr-outlet--></div>\n  <script type="module" src="/src/entry-client.js"></script>\n</body>\n</html>\n`,
      'src/entry-client.js': `const el = document.getElementById('app');\nif (el && !el.innerHTML.trim()) el.textContent = 'Hydrated by Rivo';\n`,
      'src/entry-server.js': `export function render() {\n  return '<h1>Rendered on server by Rivo</h1>';\n}\n`,
    };
  }

  const isTs = template === 'vanilla-ts';
  const isJsx = template === 'jsx';
  const entryFile = isJsx ? 'src/main.jsx' : isTs ? 'src/main.ts' : 'src/main.js';

  const files = {
    'package.json': JSON.stringify(basePkg, null, 2),
    'rivo.config.mjs': `export default {\n  server: { port: 5173 },\n  build: { outDir: 'dist', minify: true },\n};\n`,
    'index.html': `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${name}</title>\n</head>\n<body>\n  <div id="app"></div>\n  <script type="module" src="/${entryFile}"></script>\n</body>\n</html>\n`,
    'src/style.css': `:root { font-family: system-ui, sans-serif; color: #1a1d21; background: #ffffff; }\nbody { margin: 0; padding: 32px; }\n`,
    [entryFile]: isJsx
      ? `import './style.css';\nfunction h(tag, props, ...children) { const el = document.createElement(tag); children.forEach((c) => el.append(c)); return el; }\nconst app = document.getElementById('app');\nif (app) app.appendChild(<main><h1>${name}</h1></main>);\n`
      : isTs
        ? `import './style.css';\nconst appName: string = '${name}';\nconst el = document.getElementById('app');\nif (el) el.textContent = 'Running ' + appName + ' on Rivo';\n`
        : `import './style.css';\nconst el = document.getElementById('app');\nif (el) el.textContent = 'Running ${name} on Rivo';\nif (import.meta.hot) { import.meta.hot.accept(); }\n`,
  };

  return files;
}

/**
 * Scaffold a runnable Rivo starter project.
 */
export function scaffoldProject({ targetDir, name = 'my-rivo-app', template = 'vanilla' } = {}) {
  const chosen = TEMPLATES.includes(template) ? template : 'vanilla';
  const absDir = path.resolve(targetDir);
  const files = getTemplateFiles(chosen, name);

  fs.mkdirSync(absDir, { recursive: true });
  const created = [];
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(absDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    created.push(relPath);
  }

  return { targetDir: absDir, name, template: chosen, files: created };
}
