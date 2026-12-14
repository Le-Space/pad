/**
 * What does one version cost, and how long does replaying the log take?
 *
 * Two ways to keep a sheet of text in an OrbitDB log (`run.mjs`), measured on
 * the same simulated writing session: real OrbitDB (`events` database, signed
 * entries, the patched 4.0.2), a real Helia blockstore on LevelDB, no network.
 *
 *   pnpm measure            300, 1000 and 3000 saves
 *   pnpm measure --quick    300 saves
 *   pnpm measure --json     the raw numbers
 *
 * `browser.mjs` runs the same thing in Chromium, on IndexedDB.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LevelBlockstore } from 'blockstore-level';
import { concurrentEdit, report, run } from './run.mjs';

const sizes = process.argv.includes('--quick') ? [300] : [300, 1000, 3000];
const results = [];
for (const saves of sizes) {
	for (const variant of /** @type {const} */ (['A', 'B'])) {
		const dir = mkdtempSync(join(tmpdir(), `pad-measure-${variant}-`));
		const blockstore = new LevelBlockstore(join(dir, 'blocks'));
		try {
			results.push(await run(variant, saves, { dir, blockstore }));
		} finally {
			await blockstore.close?.();
			rmSync(dir, { recursive: true, force: true });
		}
	}
}
const concurrent = concurrentEdit();

if (process.argv.includes('--json')) {
	console.log(JSON.stringify({ node: process.version, results, concurrent }, null, 2));
} else {
	console.log(
		report(
			results,
			concurrent,
			`Node ${process.version}, OrbitDB events log on LevelDB, no network`
		)
	);
}
process.exit(0);
