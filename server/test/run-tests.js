import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs the legacy script-style tests and the node:test suites with an isolated
 * JSON data directory, so `npm test` never touches a developer's real db.json.
 */
const dataDir = mkdtempSync(join(tmpdir(), 'smartprep-test-'));
const env = {
  ...process.env,
  SMARTPREP_DATA_DIR: dataDir,
  AUTH_SECRET: 'smartprep-test-secret-not-for-production',
  AUTH_REQUIRED: 'true',
  GEMINI_API_KEY: '',
};

function run(args, label) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env,
    cwd: process.cwd(),
  });
  if (result.status !== 0) {
    console.error(`❌ ${label} failed with exit code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run(['test/router.test.js'], 'Router & fast-path suite');
run(['test/ocr.test.js'], 'Extraction / OCR suite');
run(['test/rag.test.js'], 'Core RAG pipeline suite');
run(
  [
    '--test',
    'test/analysis.engine.test.js',
    'test/retrieval.test.js',
    'test/rag.eval.test.js',
    'test/gemini.hardening.test.js',
    'test/v1.modules.test.js',
    'test/e2e.test.mjs',
  ],
  'Analysis engine, retrieval, RAG eval, hardening, V1.0 modules & authenticated API suite'
);
run(['--test', 'test/mysql.integration.test.js'], 'MySQL 8 integration suite');

console.log('\n✅ All backend test suites passed.');
