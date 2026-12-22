#!/usr/bin/env node
import { runCli } from '../src/index.js';

const exitCode = await runCli(process.argv.slice(2));
if (process.argv[2] !== 'dev' && process.argv[2] !== 'preview' && exitCode !== 0) {
  process.exit(exitCode);
}
