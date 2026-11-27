/**
 * Idempotent bootstrap for a deployed environment with a persistent disk.
 *
 * On first boot the disk is empty, so this runs the full db:reset + import +
 * seed:2027 pipeline once. On every later boot (redeploy, restart) the
 * database already exists and is left untouched - this must NEVER wipe a
 * production disk that already has real approvals/tasks/audit history on it.
 *
 *   npm run ensure-setup   (used by: npm run deploy:start)
 */
import { execSync } from 'node:child_process';
import { isInitialised, closeDb } from '../src/db/client.js';

/** `script` only ever comes from the fixed list in main() below - never user input. */
function run(script: string) {
  console.log(`[ensure-setup] running: npm run ${script}`);
  execSync(`npm run ${script}`, { stdio: 'inherit' });
}

function main() {
  if (isInitialised()) {
    console.log('[ensure-setup] database already initialised - leaving it untouched.');
    closeDb();
    return;
  }
  console.log('[ensure-setup] no database found on this disk - running first-time setup.');
  closeDb(); // release the empty/partial file before the child processes touch it
  run('db:reset');
  run('import');
  run('seed:2027');
  console.log('[ensure-setup] first-time setup complete.');
}

main();
