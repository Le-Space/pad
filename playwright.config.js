import { defineConfig, devices } from '@playwright/test';
import { ports } from './e2e/support/ports.mjs';

// The suite's own port, movable by E2E_PREVIEW_PORT. The server script reads
// the same value, so what Playwright waits for is what was built here.
const previewPort = ports().preview;

export default defineConfig({
	// One retry in CI, none locally. Whether a test passes on its second try
	// tells a wobble from a plain failure, and the log says which. But a test
	// that needed the retry still fails the run: green means every test passed
	// on its first try.
	retries: process.env.CI ? 1 : 0,
	failOnFlakyTests: !!process.env.CI,
	// One worker: every spec drives two browsers that have to meet through the
	// one relay this suite starts.
	workers: 1,

	webServer: {
		command: 'node e2e/support/start-e2e-server.mjs',
		port: previewPort,
		reuseExistingServer: false,
		timeout: 240_000
	},
	testDir: 'e2e',
	timeout: 180_000,
	expect: {
		timeout: 30_000
	},
	use: {
		baseURL: `http://localhost:${previewPort}`,
		screenshot: 'only-on-failure',
		video: 'retain-on-failure',
		trace: 'on-first-retry'
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] }
		}
	]
});
