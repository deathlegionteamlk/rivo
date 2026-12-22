import crypto from 'node:crypto';
import path from 'node:path';

/**
 * Extract static and dynamic ESM import specifiers from JavaScript source code.
 * Ignores matches inside single-line and multi-line comments.
 */
export function extractImports(code) {
  const stripped = stripComments(code);
  const imports = [];
  const seen = new Set();

  const staticRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const sideEffectRe = /\bimport\s+['"]([^'"]+)['"]/g;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const re of [staticRe, sideEffectRe, dynamicRe]) {
    let match;
    while ((match = re.exec(stripped)) !== null) {
      const spec = match[1];
      const isDynamic = re === dynamicRe;
      const key = `${spec}:${isDynamic ? 'd' : 's'}`;
      if (!seen.has(key)) {
        seen.add(key);
        imports.push({ specifier: spec, isDynamic, index: match.index });
      }
    }
  }
  return imports;
}

/**
 * Strip JS comments while preserving string literals and newlines.
 */
export function stripComments(code) {
  let out = '';
  let i = 0;
  const len = code.length;
  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        out += code[i];
        if (code[i] === '\\' && i + 1 < len) {
          i++;
          out += code[i];
        } else if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Lightweight TypeScript syntax stripper for pure-Node environments without native compilers.
 * Handles `import type`, `export type`, `interface`, `type` aliases, parameter/return annotations,
 * `as Type` assertions, and non-null assertions.
 */
export function stripTypeScript(code) {
  let out = code;
  // Remove `import type ...;`
  out = out.replace(/^\s*import\s+type\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  // Remove `export type ... = ...;`
  out = out.replace(/^\s*export\s+type\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?\s*=\s*[^;]+;\s*$/gm, '');
  // Remove standalone `type Foo = ...;`
  out = out.replace(/^\s*type\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?\s*=\s*[^;]+;\s*$/gm, '');
  // Remove `interface Foo { ... }` blocks (non-nested)
  out = out.replace(/^\s*(?:export\s+)?interface\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{[^{}]*\}\s*$/gm, '');
  // Remove `as SomeType` assertions
  out = out.replace(/\s+as\s+(?:const|[A-Za-z_$][\w$<>[\]|&.]*)/g, '');
  // Remove typed function params: `(a: string, b?: number): ReturnType =>` / `{`
  out = out.replace(/(\bfunction\s+[A-Za-z_$][\w$]*|\bconst\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?)\(([^)]*)\)\s*:\s*[A-Za-z_$][\w$<>[\]|&.\s]*(\s*(?:=>|\{))/g, (_, head, params, tail) => {
    const cleanParams = params
      .split(',')
      .map((p) => p.trim().replace(/\??\s*:\s*[^=]+(?==|$)/, '').trim())
      .filter(Boolean)
      .join(', ');
    return `${head}(${cleanParams})${tail}`;
  });
  // Remove simple variable type annotations: `const x: number = 1;`
  out = out.replace(/\b(const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*[A-Za-z_$][\w$<>[\]|&.\s]*?(\s*=)/g, '$1 $2$3');
  return out;
}

/**
 * Minimal JSX transformer for standard elements (<tag attr="v">children</tag>) into h() calls.
 * Preserves self-closing tags, fragments, and interpolated expressions.
 */
export function transformJsx(code, factory = 'h') {
  // Check if JSX-like tags exist outside obvious comparisons
  if (!/<[A-Za-z][A-Za-z0-9._-]*(\s[^>]*)?\/?>/.test(code)) return code;
  const converted = code.replace(
    /<([A-Za-z][A-Za-z0-9._-]*)([^>]*?)\s*\/>/g,
    (_, tag, rawAttrs) => {
      const tagExpr = /^[A-Z]/.test(tag) ? tag : JSON.stringify(tag);
      const props = parseJsxProps(rawAttrs);
      return `${factory}(${tagExpr}, ${props})`;
    }
  );
  return converted.replace(
    /<([A-Za-z][A-Za-z0-9._-]*)([^>]*)>([\s\S]*?)<\/\1>/g,
    (_, tag, rawAttrs, children) => {
      const tagExpr = /^[A-Z]/.test(tag) ? tag : JSON.stringify(tag);
      const props = parseJsxProps(rawAttrs);
      const trimmed = children.trim();
      if (!trimmed) return `${factory}(${tagExpr}, ${props})`;
      const childExpr = trimmed.startsWith('{') && trimmed.endsWith('}')
        ? trimmed.slice(1, -1).trim()
        : JSON.stringify(trimmed);
      return `${factory}(${tagExpr}, ${props}, ${childExpr})`;
    }
  );
}

function parseJsxProps(rawAttrs) {
  const attrs = rawAttrs.trim();
  if (!attrs) return 'null';
  const entries = [];
  const attrRe = /([A-Za-z_:][A-Za-z0-9_:-]*)(?:=(?:\{([^}]+)\}|"([^"]*)"|'([^']*)'))?/g;
  let m;
  while ((m = attrRe.exec(attrs)) !== null) {
    const key = m[1];
    const val = m[2] !== undefined ? m[2].trim() : m[3] !== undefined ? JSON.stringify(m[3]) : m[4] !== undefined ? JSON.stringify(m[4]) : 'true';
    entries.push(`${JSON.stringify(key)}: ${val}`);
  }
  return entries.length > 0 ? `{ ${entries.join(', ')} }` : 'null';
}

/**
 * Compile CSS modules (*.module.css) into scoped CSS + JS class map export.
 */
export function transformCssModule(css, filename) {
  const hash = crypto.createHash('sha256').update(filename).digest('hex').slice(0, 6);
  const classMap = {};
  const scopedCss = css.replace(/\.([A-Za-z_][A-Za-z0-9_-]*)/g, (_, name) => {
    const scoped = `${name}_${hash}`;
    classMap[name] = scoped;
    return `.${scoped}`;
  });
  return {
    css: scopedCss,
    exports: classMap,
    js: `export default ${JSON.stringify(classMap, null, 2)};\n`,
  };
}

/**
 * Wrap CSS code into an HMR-capable ES module for dev server serving.
 */
export function cssToEsm(css, id, { exports = null } = {}) {
  const escaped = JSON.stringify(css);
  const lines = [
    `const __rivo_id = ${JSON.stringify(id)};`,
    `const __rivo_css = ${escaped};`,
    `let __rivo_style = document.querySelector('style[data-rivo-id="' + __rivo_id + '"]');`,
    `if (!__rivo_style) {`,
    `  __rivo_style = document.createElement('style');`,
    `  __rivo_style.setAttribute('data-rivo-id', __rivo_id);`,
    `  document.head.appendChild(__rivo_style);`,
    `}`,
    `__rivo_style.textContent = __rivo_css;`,
  ];
  if (exports) {
    lines.push(`export default ${JSON.stringify(exports)};`);
  }
  lines.push(`if (import.meta.hot) {`);
  lines.push(`  import.meta.hot.accept();`);
  lines.push(`  import.meta.hot.dispose(() => {`);
  lines.push(`    const el = document.querySelector('style[data-rivo-id="' + __rivo_id + '"]');`);
  lines.push(`    if (el) el.remove();`);
  lines.push(`  });`);
  lines.push(`}`);
  return lines.join('\n') + '\n';
}

/**
 * Apply import.meta.env and custom config.define compile-time replacements.
 */
export function replaceDefines(code, env = {}, define = {}) {
  let out = code;
  if (out.includes('import.meta.env')) {
    out = out.replace(/import\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g, (_, key) => {
      return Object.prototype.hasOwnProperty.call(env, key) ? JSON.stringify(env[key]) : 'undefined';
    });
    out = out.replace(/import\.meta\.env\b/g, JSON.stringify(env));
  }
  for (const [k, v] of Object.entries(define || {})) {
    const escapedKey = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escapedKey}\\b`, 'g'), typeof v === 'string' ? v : JSON.stringify(v));
  }
  return out;
}

/**
 * Conservative minifier that removes comments and collapses safe whitespace.
 */
export function minifyJs(code) {
  return stripComments(code)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n+/g, '\n');
}

export function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

/**
 * Main transform entry point for a single module.
 */
export function transformModule(code, filePath, options = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const isModuleCss = filePath.endsWith('.module.css');

  if (ext === '.json') {
    const parsed = JSON.parse(code);
    return {
      code: `export default ${JSON.stringify(parsed)};\n`,
      lang: 'json',
      imports: [],
    };
  }

  if (ext === '.css') {
    if (isModuleCss) {
      const mod = transformCssModule(code, filePath);
      return {
        code: options.mode === 'build' ? mod.js : cssToEsm(mod.css, filePath, { exports: mod.exports }),
        css: mod.css,
        exports: mod.exports,
        lang: 'css-module',
        imports: [],
      };
    }
    return {
      code: options.mode === 'build' ? '' : cssToEsm(code, filePath),
      css: code,
      lang: 'css',
      imports: [],
    };
  }

  let transformed = code;
  if (ext === '.ts' || ext === '.mts' || ext === '.tsx') {
    transformed = stripTypeScript(transformed);
  }
  if (ext === '.jsx' || ext === '.tsx') {
    transformed = transformJsx(transformed, options.jsxFactory || 'h');
  }
  transformed = replaceDefines(transformed, options.env, options.define);

  return {
    code: transformed,
    lang: ext.slice(1) || 'js',
    imports: extractImports(transformed),
  };
}
