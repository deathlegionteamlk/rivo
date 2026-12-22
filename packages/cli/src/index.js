import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { loadConfig, formatDiagnostic, RivoDiagnosticError } from '../../core/src/index.js';
import { createDevServer, createPreviewServer } from '../../dev-server/src/index.js';
import { build } from '../../bundler/src/index.js';
import { runInspect, formatInspectReport } from '../../inspect/src/index.js';
import { scaffoldProject, TEMPLATES } from '../../create-rivo/src/index.js';

export const RIVO_VERSION = '0.1.0';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-v') {
      flags.version = true;
    } else if (arg === '-h') {
      flags.help = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`Rivo v${RIVO_VERSION} — Next-generation Vite-compatible development engine

Usage:
  rivo [command] [options]

Commands:
  dev          Start the native-ESM development server
  build        Run a production build
  preview      Serve the production build locally
  init         Scaffold a Rivo starter in the current or target directory
  create       Create a new Rivo project (--template ${TEMPLATES.join('|')})
  inspect      Run the Rivo Inspect static quality gate
  migrate      Inspect a Vite project and emit a migration report
  optimize     Pre-scan and report project dependencies
  clean        Remove .rivo cache and dist build output
  doctor       Verify Node.js runtime, workspace, and project readiness
  analyze      Print build output sizes and manifest summary
  test         Run the project test suite (node --test)

Options:
  --port <n>       Dev/preview server port
  --host <h>       Server host (default 127.0.0.1)
  --root <dir>     Project root directory
  --config <file>  Explicit config file path
  --mode <mode>    Environment mode (development|production)
  --json           Emit machine-readable JSON output
  -v, --version    Show version
  -h, --help       Show help`);
}

function runDoctor(root) {
  const nodeVersion = process.version;
  const major = Number(nodeVersion.slice(1).split('.')[0]);
  const hasPkg = fs.existsSync(path.join(root, 'package.json'));
  const hasIndex = fs.existsSync(path.join(root, 'index.html'));
  const hasConfig = ['rivo.config.mjs', 'rivo.config.js', 'rivo.config.cjs', 'vite.config.js', 'vite.config.mjs']
    .some((f) => fs.existsSync(path.join(root, f)));

  console.log(`Rivo Doctor v${RIVO_VERSION}`);
  console.log(`  Node.js: ${nodeVersion} ${major >= 18 ? '(OK)' : '(requires >=18)'}`);
  console.log(`  Root: ${root}`);
  console.log(`  package.json: ${hasPkg ? 'found' : 'missing'}`);
  console.log(`  index.html: ${hasIndex ? 'found' : 'missing'}`);
  console.log(`  config file: ${hasConfig ? 'found' : 'none (using defaults)'}`);
  return major >= 18 ? 0 : 1;
}

function runMigrate(root) {
  const viteConfigs = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs']
    .filter((f) => fs.existsSync(path.join(root, f)));
  const pkgPath = path.join(root, 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
  const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const vitePlugins = Object.keys(allDeps).filter((d) => d.includes('vite') || d.includes('plugin-'));

  const report = {
    root,
    viteConfigsFound: viteConfigs,
    detectedPlugins: vitePlugins,
    recommendations: [
      viteConfigs.length > 0
        ? `Rename ${viteConfigs[0]} to rivo.config.mjs (Rivo supports defineConfig & standard hooks).`
        : 'Create rivo.config.mjs using defineConfig from @rivo/core.',
      'Update package.json scripts: dev -> "rivo dev", build -> "rivo build", preview -> "rivo preview".',
      'Verify any native Vite framework plugins (React Fast Refresh / Vue SFC) via compatibility tests.',
    ],
  };
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

export async function runCli(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  const cmd = positional[0] || 'dev';
  const root = path.resolve(flags.root || process.cwd());

  if (flags.version) {
    console.log(RIVO_VERSION);
    return 0;
  }
  if (flags.help) {
    printHelp();
    return 0;
  }

  try {
    switch (cmd) {
      case 'dev': {
        const inlineConfig = {};
        if (flags.port) inlineConfig.server = { port: Number(flags.port) };
        if (flags.host) inlineConfig.server = { ...(inlineConfig.server || {}), host: String(flags.host) };
        const config = await loadConfig({
          root,
          mode: flags.mode || 'development',
          command: 'serve',
          configFile: flags.config || null,
          inlineConfig,
        });
        const server = await createDevServer(config);
        await server.listen();
        console.log(`Rivo v${RIVO_VERSION} ready in ${server.startupMs} ms`);
        console.log(`  Local: ${server.resolvedUrl}`);
        return 0;
      }

      case 'build': {
        const config = await loadConfig({
          root,
          mode: flags.mode || 'production',
          command: 'build',
          configFile: flags.config || null,
        });
        const result = await build(config);
        if (flags.json) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(`Built ${result.moduleCount} modules in ${result.durationMs} ms`);
          for (const f of result.files) {
            console.log(`  ${f.file}  ${f.size} B  (gzip: ${f.gzipSize} B)`);
          }
          console.log(`Cache hit rate: ${(result.cacheStats.hitRate * 100).toFixed(1)}%`);
        }
        return 0;
      }

      case 'preview': {
        const inlineConfig = {};
        if (flags.port) inlineConfig.preview = { port: Number(flags.port) };
        if (flags.host) inlineConfig.preview = { ...(inlineConfig.preview || {}), host: String(flags.host) };
        const config = await loadConfig({
          root,
          mode: 'production',
          command: 'preview',
          configFile: flags.config || null,
          inlineConfig,
        });
        const preview = await createPreviewServer(config);
        console.log(`Rivo preview serving ${config.build.outDir} at ${preview.resolvedUrl}`);
        return 0;
      }

      case 'init':
      case 'create': {
        const name = positional[1] || 'my-rivo-app';
        const targetDir = path.resolve(root, name);
        const template = flags.template || 'vanilla';
        const result = scaffoldProject({ targetDir, name, template });
        console.log(`Created ${result.template} project in ${result.targetDir}`);
        for (const f of result.files) console.log(`  + ${f}`);
        return 0;
      }

      case 'inspect': {
        const report = runInspect(root);
        if (flags.json) console.log(JSON.stringify(report, null, 2));
        else console.log(formatInspectReport(report));
        return report.bySeverity.critical > 0 ? 1 : 0;
      }

      case 'migrate':
        return runMigrate(root);

      case 'clean': {
        for (const dir of ['.rivo', 'dist']) {
          const full = path.join(root, dir);
          if (fs.existsSync(full)) {
            fs.rmSync(full, { recursive: true, force: true });
            console.log(`Removed ${dir}`);
          }
        }
        return 0;
      }

      case 'doctor':
        return runDoctor(root);

      case 'optimize': {
        const pkgPath = path.join(root, 'package.json');
        const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
        const deps = Object.keys(pkg.dependencies || {});
        console.log(`Discovered ${deps.length} runtime dependencies: ${deps.length ? deps.join(', ') : 'none (zero-dependency)'}`);
        return 0;
      }

      case 'analyze': {
        const manifestPath = path.join(root, 'dist', '.rivo', 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
          console.error('No build manifest found. Run `rivo build` first.');
          return 1;
        }
        console.log(fs.readFileSync(manifestPath, 'utf8'));
        return 0;
      }

      case 'test': {
        execSync('node --test tests/*.test.js', { cwd: root, stdio: 'inherit' });
        return 0;
      }

      default:
        console.error(`Unknown command: ${cmd}. Run "rivo --help" for usage.`);
        return 1;
    }
  } catch (err) {
    if (err instanceof RivoDiagnosticError) {
      console.error(formatDiagnostic(err));
    } else {
      console.error(`[rivo:error] ${err.message}`);
    }
    return 1;
  }
}
