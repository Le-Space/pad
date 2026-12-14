/**
 * The measurement in Chromium: build the page, serve it, read the result.
 *
 *   node experiments/merge-cost/browser.mjs [--saves=300,1000] [--json]
 *
 * A browser run competes with other suites on the machine for the CPU, and
 * its timings mean little while one is running.
 */
import { build, preview } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { report } from './run.mjs';

const configFile = fileURLToPath(new URL('./vite.config.js', import.meta.url));
const saves = process.argv.find((a) => a.startsWith('--saves='))?.slice(8) || '300,1000';
const port = Number(process.env.MEASURE_PORT || 6190);

await build({ configFile, logLevel: 'error' });
const server = await preview({
	configFile,
	preview: { port, strictPort: true, host: '127.0.0.1' }
});
const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	page.on('pageerror', (error) => console.error('[page]', error.message));
	await page.goto(`http://127.0.0.1:${port}/?saves=${saves}`);
	await page.waitForFunction(() => /** @type {any} */ (window).__result != null, null, {
		timeout: 15 * 60_000
	});
	const result = await page.evaluate(() => /** @type {any} */ (window).__result);
	if (result.error) throw new Error(result.error);
	if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
	else
		console.log(
			report(
				result.results,
				result.concurrent,
				`${result.userAgent}\nOrbitDB events log on IndexedDB, no network`
			)
		);
} finally {
	await browser.close();
	await new Promise((resolve) => server.httpServer.close(resolve));
}
process.exit(0);
