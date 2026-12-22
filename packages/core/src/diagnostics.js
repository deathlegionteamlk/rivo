/**
 * Rivo unified diagnostics model.
 * Every error or warning carries structured metadata so CLI, HMR overlay,
 * and `rivo inspect` can render consistent, actionable reports.
 */

export class RivoDiagnosticError extends Error {
  /**
   * @param {object} opts
   * @param {string} opts.message
   * @param {string} [opts.category]
   * @param {string} [opts.file]
   * @param {number} [opts.line]
   * @param {number} [opts.column]
   * @param {string[]} [opts.importChain]
   * @param {string} [opts.suggestion]
   * @param {string} [opts.docRef]
   * @param {unknown} [opts.cause]
   */
  constructor(opts) {
    super(opts.message, opts.cause ? { cause: opts.cause } : undefined);
    this.name = 'RivoDiagnosticError';
    this.category = opts.category || 'engine';
    this.file = opts.file || null;
    this.line = typeof opts.line === 'number' ? opts.line : null;
    this.column = typeof opts.column === 'number' ? opts.column : null;
    this.importChain = Array.isArray(opts.importChain) ? opts.importChain : [];
    this.suggestion = opts.suggestion || null;
    this.docRef = opts.docRef || null;
    this.originalError = opts.cause || null;
  }

  toJSON() {
    return {
      name: this.name,
      category: this.category,
      message: this.message,
      file: this.file,
      line: this.line,
      column: this.column,
      importChain: this.importChain,
      suggestion: this.suggestion,
      docRef: this.docRef,
    };
  }
}

export function formatDiagnostic(diag, { color = false } = {}) {
  const red = color ? '\x1b[31m' : '';
  const yellow = color ? '\x1b[33m' : '';
  const cyan = color ? '\x1b[36m' : '';
  const dim = color ? '\x1b[2m' : '';
  const reset = color ? '\x1b[0m' : '';

  const level = diag.severity === 'warning' ? `${yellow}WARN${reset}` : `${red}ERROR${reset}`;
  const category = diag.category || 'engine';
  const lines = [`[${level}] (${category}) ${diag.message}`];

  if (diag.file) {
    const loc = diag.line != null ? `:${diag.line}${diag.column != null ? `:${diag.column}` : ''}` : '';
    lines.push(`  ${cyan}at${reset} ${diag.file}${loc}`);
  }
  if (diag.importChain && diag.importChain.length > 0) {
    lines.push(`  ${dim}import chain:${reset} ${diag.importChain.join(' -> ')}`);
  }
  if (diag.suggestion) {
    lines.push(`  ${dim}suggestion:${reset} ${diag.suggestion}`);
  }
  if (diag.docRef) {
    lines.push(`  ${dim}docs:${reset} ${diag.docRef}`);
  }
  return lines.join('\n');
}

export function createLogger(level = 'info') {
  const weights = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
  const threshold = weights[level] ?? 3;
  const tag = (lvl) => `[rivo:${lvl}]`;

  return {
    level,
    error(msg, meta) {
      if (threshold >= 1) {
        if (meta instanceof RivoDiagnosticError) {
          console.error(formatDiagnostic(meta));
        } else {
          console.error(`${tag('error')} ${msg}`);
        }
      }
    },
    warn(msg) {
      if (threshold >= 2) console.warn(`${tag('warn')} ${msg}`);
    },
    info(msg) {
      if (threshold >= 3) console.log(`${tag('info')} ${msg}`);
    },
    debug(msg) {
      if (threshold >= 4) console.log(`${tag('debug')} ${msg}`);
    },
  };
}
