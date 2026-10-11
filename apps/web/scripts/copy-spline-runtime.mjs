import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Copies Spline's player into public/assistant/runtime, where only the isolated assistant
 * frame loads it (ADR 0009). The player is not bundled into the app. Precompressed copies are
 * skipped; the server compresses what it serves.
 */

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// The package's entry point lives in its build folder, next to every chunk it loads.
const build = dirname(require.resolve('@splinetool/runtime'));
const target = join(here, '../public/assistant/runtime');

if (!existsSync(build)) {
  console.warn('Spline runtime not installed; the assistant will show its fallback.');
  process.exit(0);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
// Folders too: the player loads some of its parts from subfolders.
cpSync(build, target, {
  recursive: true,
  filter: (source) => !source.endsWith('.br') && !source.endsWith('.gz'),
});
const copied = readdirSync(target, { recursive: true }).length;
console.log(`Copied ${copied} Spline runtime files for the assistant frame.`);
