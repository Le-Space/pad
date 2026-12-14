/**
 * The same measurement as `../measure.mjs`, in a browser: the blockstore and
 * OrbitDB's own storages are IndexedDB here, which is where the app keeps them.
 * `../browser.mjs` builds this page, opens it in Chromium and reads the result.
 */
import { LevelBlockstore } from 'blockstore-level';
import { concurrentEdit, report, run } from '../run.mjs';

const params = new URLSearchParams(location.search);
const sizes = (params.get('saves') || '300,1000').split(',').map(Number);
const out = /** @type {HTMLElement} */ (document.getElementById('out'));

async function forget(/** @type {string} */ prefix) {
	for (const { name } of await indexedDB.databases()) {
		if (name?.includes(prefix)) indexedDB.deleteDatabase(name);
	}
}

try {
	const results = [];
	for (const saves of sizes) {
		for (const variant of /** @type {const} */ (['A', 'B'])) {
			const dir = `pad-measure-${variant}-${saves}-${Math.random().toString(36).slice(2, 8)}`;
			const blockstore = new LevelBlockstore(`${dir}/blocks`);
			out.textContent += `running ${variant} with ${saves} saves…\n`;
			results.push(await run(variant, saves, { dir, blockstore }));
			await blockstore.close?.();
			await forget(dir);
		}
	}
	const concurrent = concurrentEdit();
	out.textContent = report(
		results,
		concurrent,
		`${navigator.userAgent}\nOrbitDB events log on IndexedDB, no network`
	);
	/** @type {any} */ (window).__result = { userAgent: navigator.userAgent, results, concurrent };
} catch (error) {
	out.textContent += `\nfailed: ${error instanceof Error ? error.stack : String(error)}`;
	/** @type {any} */ (window).__result = { error: String(error) };
}
