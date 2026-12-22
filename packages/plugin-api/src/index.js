import { RivoDiagnosticError } from '../../core/src/diagnostics.js';

/**
 * Order plugins by enforce priority: 'pre' -> default -> 'post'.
 */
export function sortPlugins(plugins = []) {
  const flat = plugins.flat(Infinity).filter(Boolean);
  const pre = [];
  const normal = [];
  const post = [];
  for (const plugin of flat) {
    if (plugin.enforce === 'pre') pre.push(plugin);
    else if (plugin.enforce === 'post') post.push(plugin);
    else normal.push(plugin);
  }
  return [...pre, ...normal, ...post];
}

/**
 * Create a plugin execution container with timing diagnostics and Vite/Rollup hook compatibility.
 */
export function createPluginContainer(rawPlugins = [], config = {}) {
  const plugins = sortPlugins(rawPlugins);
  const timings = new Map();

  function recordTiming(pluginName, hook, ms) {
    const key = `${pluginName}:${hook}`;
    const prev = timings.get(key) || { plugin: pluginName, hook, calls: 0, totalMs: 0, maxMs: 0 };
    prev.calls++;
    prev.totalMs += ms;
    if (ms > prev.maxMs) prev.maxMs = ms;
    timings.set(key, prev);
  }

  async function runHook(hookName, args = [], { sequential = true, stopOnTruthy = false } = {}) {
    let lastResult = null;
    for (const plugin of plugins) {
      const fn = plugin[hookName];
      if (typeof fn !== 'function') continue;
      const start = performance.now();
      try {
        const result = await fn.apply(plugin, args);
        recordTiming(plugin.name || 'anonymous', hookName, performance.now() - start);
        if (result !== undefined && result !== null) {
          lastResult = result;
          if (stopOnTruthy) return result;
        }
      } catch (err) {
        throw new RivoDiagnosticError({
          category: 'plugin',
          message: `Plugin "${plugin.name || 'anonymous'}" failed in hook "${hookName}": ${err.message}`,
          suggestion: `Inspect the "${plugin.name || 'anonymous'}" plugin implementation.`,
          cause: err,
        });
      }
      if (!sequential) continue;
    }
    return lastResult;
  }

  return {
    plugins,

    async resolveId(specifier, importer) {
      const res = await runHook('resolveId', [specifier, importer], { stopOnTruthy: true });
      if (!res) return null;
      return typeof res === 'string' ? { id: res } : res;
    },

    async load(id) {
      const res = await runHook('load', [id], { stopOnTruthy: true });
      if (!res) return null;
      return typeof res === 'string' ? { code: res } : res;
    },

    async transform(code, id) {
      let currentCode = code;
      let changed = false;
      for (const plugin of plugins) {
        if (typeof plugin.transform !== 'function') continue;
        const start = performance.now();
        try {
          const result = await plugin.transform(currentCode, id);
          recordTiming(plugin.name || 'anonymous', 'transform', performance.now() - start);
          if (typeof result === 'string') {
            currentCode = result;
            changed = true;
          } else if (result && typeof result.code === 'string') {
            currentCode = result.code;
            changed = true;
          }
        } catch (err) {
          throw new RivoDiagnosticError({
            category: 'plugin',
            message: `Plugin "${plugin.name || 'anonymous'}" transform error: ${err.message}`,
            file: id,
            cause: err,
          });
        }
      }
      return changed ? { code: currentCode } : null;
    },

    async transformIndexHtml(html, ctx = {}) {
      let out = html;
      for (const plugin of plugins) {
        const hook = plugin.transformIndexHtml;
        if (!hook) continue;
        const fn = typeof hook === 'function' ? hook : hook.handler;
        if (typeof fn !== 'function') continue;
        const start = performance.now();
        const res = await fn(out, ctx);
        recordTiming(plugin.name || 'anonymous', 'transformIndexHtml', performance.now() - start);
        if (typeof res === 'string') {
          out = res;
        }
      }
      return out;
    },

    async configureServer(server) {
      await runHook('configureServer', [server]);
    },

    async buildStart() {
      await runHook('buildStart', [config]);
    },

    async buildEnd(err) {
      await runHook('buildEnd', [err]);
    },

    async handleHotUpdate(ctx) {
      return await runHook('handleHotUpdate', [ctx]);
    },

    getTimings() {
      return Array.from(timings.values()).map((t) => ({
        ...t,
        totalMs: Number(t.totalMs.toFixed(3)),
        maxMs: Number(t.maxMs.toFixed(3)),
      }));
    },
  };
}
