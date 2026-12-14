import { defineConfig } from 'vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { fileURLToPath } from 'node:url';

// The measurement page on its own, not part of the app: `browser.mjs` builds
// and serves it. Same polyfills as the app, because OrbitDB needs them.
export default defineConfig({
	root: fileURLToPath(new URL('./browser', import.meta.url)),
	build: {
		outDir: fileURLToPath(new URL('./.data/dist', import.meta.url)),
		emptyOutDir: true,
		target: 'es2022'
	},
	plugins: [
		nodePolyfills({
			include: [
				'path',
				'util',
				'buffer',
				'process',
				'events',
				'crypto',
				'os',
				'stream',
				'string_decoder'
			],
			globals: { Buffer: true, global: true, process: true },
			protocolImports: true
		})
	]
});
