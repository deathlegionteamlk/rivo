import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];

/**
 * Guard against path traversal outside an allowed root directory.
 */
export function isPathInside(targetPath, rootDir) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function normalizeId(id) {
  return id.split(path.sep).join('/');
}

/**
 * Strip query string and hash from a module specifier while preserving them if needed.
 */
export function splitSpecifier(specifier) {
  const hashIdx = specifier.indexOf('#');
  const withoutHash = hashIdx >= 0 ? specifier.slice(0, hashIdx) : specifier;
  const queryIdx = withoutHash.indexOf('?');
  if (queryIdx >= 0) {
    return {
      path: withoutHash.slice(0, queryIdx),
      query: withoutHash.slice(queryIdx),
      hash: hashIdx >= 0 ? specifier.slice(hashIdx) : '',
    };
  }
  return {
    path: withoutHash,
    query: '',
    hash: hashIdx >= 0 ? specifier.slice(hashIdx) : '',
  };
}

function tryFile(candidate, extensions) {
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  for (const ext of extensions) {
    const withExt = candidate + ext;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    for (const ext of extensions) {
      const idx = path.join(candidate, `index${ext}`);
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
        return idx;
      }
    }
  }
  return null;
}

function applyAlias(specifier, aliasConfig, root) {
  if (!aliasConfig) return specifier;
  if (Array.isArray(aliasConfig)) {
    for (const entry of aliasConfig) {
      if (entry.find instanceof RegExp && entry.find.test(specifier)) {
        return specifier.replace(entry.find, entry.replacement);
      }
      if (typeof entry.find === 'string' && (specifier === entry.find || specifier.startsWith(`${entry.find}/`))) {
        return entry.replacement + specifier.slice(entry.find.length);
      }
    }
    return specifier;
  }
  for (const [find, replacement] of Object.entries(aliasConfig)) {
    if (specifier === find || specifier.startsWith(`${find}/`)) {
      const resolvedRep = path.isAbsolute(replacement) ? replacement : path.resolve(root, replacement);
      return resolvedRep + specifier.slice(find.length);
    }
  }
  return specifier;
}

function resolvePackageExport(pkgDir, pkgJson, subpath = '.') {
  const exportsField = pkgJson.exports;
  if (exportsField) {
    const candidate =
      typeof exportsField === 'string'
        ? subpath === '.' ? exportsField : null
        : exportsField[subpath] ?? (subpath === '.' ? exportsField : null);
    if (candidate) {
      if (typeof candidate === 'string') return path.join(pkgDir, candidate);
      if (typeof candidate === 'object') {
        const picked = candidate.import || candidate.browser || candidate.default || candidate.module || candidate.require;
        if (typeof picked === 'string') return path.join(pkgDir, picked);
      }
    }
  }
  if (subpath === '.') {
    const main = pkgJson.module || pkgJson.browser || pkgJson.main || 'index.js';
    if (typeof main === 'string') return path.join(pkgDir, main);
  } else {
    return path.join(pkgDir, subpath.replace(/^\.\//, ''));
  }
  return null;
}

function resolveBareSpecifier(specifier, importer, root, extensions) {
  const parts = specifier.split('/');
  const pkgName = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const rest = specifier.slice(pkgName.length);
  const subpath = rest ? `.${rest}` : '.';

  let currentDir = importer ? path.dirname(importer) : root;
  while (true) {
    const pkgDir = path.join(currentDir, 'node_modules', pkgName);
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
        const entry = resolvePackageExport(pkgDir, pkgJson, subpath);
        if (entry) {
          const found = tryFile(entry, extensions);
          if (found) return fs.realpathSync(found);
        }
      } catch {
        // Malformed package.json ignored in walk
      }
    } else if (fs.existsSync(pkgDir)) {
      const target = rest ? path.join(pkgDir, rest) : pkgDir;
      const found = tryFile(target, extensions);
      if (found) return fs.realpathSync(found);
    }

    const parent = path.dirname(currentDir);
    if (parent === currentDir) break;
    currentDir = parent;
  }

  return null;
}

/**
 * Create a reusable module resolver bound to a Rivo config.
 */
export function createResolver(config) {
  const root = path.resolve(config.root || process.cwd());
  const extensions = config.resolve?.extensions || DEFAULT_EXTENSIONS;
  const alias = config.resolve?.alias || {};

  return {
    resolve(rawSpecifier, importer = null) {
      if (!rawSpecifier || rawSpecifier.startsWith('http://') || rawSpecifier.startsWith('https://') || rawSpecifier.startsWith('data:')) {
        return null;
      }

      const { path: spec, query, hash } = splitSpecifier(rawSpecifier);
      if (spec.startsWith('/@rivo/') || spec.startsWith('virtual:')) {
        return { id: rawSpecifier, external: false, virtual: true };
      }

      const aliased = applyAlias(spec, alias, root);

      let resolved = null;
      if (path.isAbsolute(aliased)) {
        // If specifier starts with '/' and is a project-root URL path (not filesystem abs)
        if (!fs.existsSync(aliased) && !fs.existsSync(`${aliased}.js`) && aliased.startsWith('/')) {
          const fromRoot = path.join(root, aliased.slice(1));
          resolved = tryFile(fromRoot, extensions);
        } else {
          resolved = tryFile(aliased, extensions);
        }
      } else if (aliased.startsWith('./') || aliased.startsWith('../')) {
        const baseDir = importer ? path.dirname(importer) : root;
        resolved = tryFile(path.resolve(baseDir, aliased), extensions);
      } else {
        resolved = resolveBareSpecifier(aliased, importer, root, extensions);
      }

      if (!resolved) return null;

      let real = resolved;
      try {
        real = fs.realpathSync(resolved);
      } catch {
        // Keep resolved path if realpath fails
      }

      return {
        id: `${normalizeId(real)}${query}${hash}`,
        file: real,
        query,
        hash,
        external: false,
        isBare: !spec.startsWith('.') && !spec.startsWith('/'),
        isNodeModule: real.includes(`${path.sep}node_modules${path.sep}`),
      };
    },

    toPublicUrl(filePath, base = '/') {
      const cleanBase = base.endsWith('/') ? base.slice(0, -1) : base;
      const rel = normalizeId(path.relative(root, filePath));
      if (rel.startsWith('..')) {
        return `${cleanBase}/@fs/${normalizeId(filePath)}`;
      }
      return `${cleanBase}/${rel}`;
    },
  };
}
