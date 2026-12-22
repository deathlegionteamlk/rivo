import fs from 'node:fs';
import path from 'node:path';
import { extractImports } from '../../compiler/src/index.js';
import { createResolver, normalizeId } from '../../resolver/src/index.js';

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.rivo', 'dist', 'coverage', 'skills']);

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function lineOfIndex(content, idx) {
  return content.slice(0, idx).split('\n').length;
}

/**
 * Detect cycles in a directed dependency map using DFS coloring.
 */
function findCircularDependencies(depMap) {
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map();
  const cycles = [];
  const stack = [];

  function dfs(node) {
    color.set(node, GRAY);
    stack.push(node);
    for (const next of depMap.get(node) || []) {
      const state = color.get(next) || WHITE;
      if (state === GRAY) {
        const idx = stack.indexOf(next);
        cycles.push([...stack.slice(idx), next]);
      } else if (state === WHITE && depMap.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    color.set(node, BLACK);
  }

  for (const node of depMap.keys()) {
    if ((color.get(node) || WHITE) === WHITE) dfs(node);
  }
  return cycles;
}

const RULES = [
  {
    id: 'RIVO-SEC-001',
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    regex: /\b(?:sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,})\b/g,
    explanation: 'Potential hardcoded API secret or cloud access key detected in source.',
    remediation: 'Move secrets into environment variables (.env.local) and never commit them.',
  },
  {
    id: 'RIVO-SEC-002',
    category: 'security',
    severity: 'high',
    confidence: 'medium',
    regex: /\b(?:eval|new\s+Function)\s*\(/g,
    explanation: 'Dynamic code execution via eval() or new Function() increases injection risk.',
    remediation: 'Replace with explicit parsing, dispatch tables, or safe evaluation.',
  },
  {
    id: 'RIVO-REL-001',
    category: 'reliability',
    severity: 'low',
    confidence: 'high',
    regex: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g,
    explanation: 'Empty catch block silently swallows errors without logging or handling.',
    remediation: 'Handle the error explicitly, log a diagnostic, or add a comment explaining why it is safe.',
  },
  {
    id: 'RIVO-IMP-001',
    category: 'implementation',
    severity: 'medium',
    confidence: 'medium',
    regex: /\b(?:TODO|FIXME|PLACEHOLDER|HACK)\b\s*[:\-]?\s*[^\n]*/g,
    explanation: 'Unresolved TODO/FIXME/PLACEHOLDER marker found in code.',
    remediation: 'Complete the implementation or convert into a tracked issue before release.',
  },
  {
    id: 'RIVO-IMP-002',
    category: 'implementation',
    severity: 'medium',
    confidence: 'low',
    regex: /\bfunction\s+[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{\s*\}/g,
    explanation: 'Empty function body may indicate an unimplemented stub.',
    remediation: 'Implement the function body or document why a no-op is intentional.',
  },
];

/**
 * Run deterministic Rivo Inspect static analysis across a repository root.
 */
export function runInspect(root = process.cwd()) {
  const absRoot = path.resolve(root);
  const startTime = performance.now();
  const files = walkFiles(absRoot);
  const resolver = createResolver({ root: absRoot });
  const findings = [];
  const depMap = new Map();
  let testFileCount = 0;
  let seq = 1;

  for (const file of files) {
    const rel = normalizeId(path.relative(absRoot, file));
    if (rel.includes('.test.') || rel.includes('.spec.') || rel.startsWith('tests/')) {
      testFileCount++;
    }
    const content = fs.readFileSync(file, 'utf8');

    // Track module graph for cycle checks (skip tests and rules definition itself)
    if (!rel.startsWith('tests/') && !rel.endsWith('packages/inspect/src/index.js')) {
      const deps = [];
      for (const imp of extractImports(content)) {
        if (imp.specifier.startsWith('.')) {
          const resolved = resolver.resolve(imp.specifier, file);
          if (resolved?.file) deps.push(normalizeId(path.relative(absRoot, resolved.file)));
        }
      }
      depMap.set(rel, deps);
    }

    // Don't self-flag regex literals inside the inspect rule engine itself
    if (rel === 'packages/inspect/src/index.js') continue;

    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(content)) !== null) {
        findings.push({
          findingId: `F-${String(seq++).padStart(4, '0')}`,
          ruleId: rule.id,
          file: rel,
          line: lineOfIndex(content, m.index),
          category: rule.category,
          severity: rule.severity,
          confidence: rule.confidence,
          evidence: m[0].trim().slice(0, 120),
          explanation: rule.explanation,
          remediation: rule.remediation,
          verificationStatus: 'open',
        });
      }
    }
  }

  // Architecture: circular dependencies
  const cycles = findCircularDependencies(depMap);
  for (const cycle of cycles) {
    findings.push({
      findingId: `F-${String(seq++).padStart(4, '0')}`,
      ruleId: 'RIVO-ARCH-001',
      file: cycle[0],
      line: 1,
      category: 'architecture',
      severity: 'high',
      confidence: 'high',
      evidence: cycle.join(' -> '),
      explanation: 'Circular module dependency detected.',
      remediation: 'Extract shared interfaces or types into a lower-level module to break the cycle.',
      verificationStatus: 'open',
    });
  }

  // Count by severity & category
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, informational: 0 };
  const byCategory = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
  }

  // Evidence-backed readiness assessment (no fabricated numbers)
  const criticalCount = bySeverity.critical;
  const highCount = bySeverity.high;
  const readiness = criticalCount > 0
    ? 'blocked-critical'
    : highCount > 0
      ? 'needs-remediation'
      : testFileCount === 0
        ? 'untested'
        : 'ready-for-review';

  return {
    root: absRoot,
    filesScanned: files.length,
    testFilesFound: testFileCount,
    circularDependencies: cycles,
    findingCount: findings.length,
    bySeverity,
    byCategory,
    readiness,
    durationMs: Number((performance.now() - startTime).toFixed(1)),
    findings,
  };
}

export function formatInspectReport(report) {
  const lines = [
    `Rivo Inspect Report`,
    `Root: ${report.root}`,
    `Files scanned: ${report.filesScanned} (${report.testFilesFound} test files)`,
    `Findings: ${report.findingCount} (critical=${report.bySeverity.critical}, high=${report.bySeverity.high}, medium=${report.bySeverity.medium}, low=${report.bySeverity.low})`,
    `Circular dependencies: ${report.circularDependencies.length}`,
    `Readiness: ${report.readiness}`,
    `Duration: ${report.durationMs}ms`,
  ];
  if (report.findings.length > 0) {
    lines.push('');
    for (const f of report.findings.slice(0, 40)) {
      lines.push(`[${f.severity.toUpperCase()}] ${f.findingId} (${f.ruleId}) ${f.file}:${f.line}`);
      lines.push(`  ${f.explanation}`);
      lines.push(`  evidence: ${f.evidence}`);
      lines.push(`  fix: ${f.remediation}`);
    }
    if (report.findings.length > 40) {
      lines.push(`... and ${report.findings.length - 40} more findings`);
    }
  }
  return lines.join('\n');
}
