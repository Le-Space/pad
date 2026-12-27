import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(
	readFileSync(fileURLToPath(new URL('package.json', import.meta.url)), 'utf8')
);

/**
 * The version a dependency resolved to, read from what is installed rather
 * than from the range in package.json.
 *
 * @param {string} name
 * @returns {string | null}
 */
function installedVersion(name) {
	try {
		const manifest = fileURLToPath(new URL(`node_modules/${name}/package.json`, import.meta.url));
		const version = JSON.parse(readFileSync(manifest, 'utf8')).version;
		return typeof version === 'string' && version.length > 0 ? version : null;
	} catch {
		return null;
	}
}

export default defineConfig({
	// Pre-bundled up front: found only once a spec imports them, they made
	// Vite reload a running unit test.
	optimizeDeps: {
		include: [
			'@codemirror/lang-markdown',
			'@codemirror/language',
			'@codemirror/state',
			'@codemirror/view',
			'y-codemirror.next',
			'@le-space/orbitdb-identity-provider-webauthn-did/vault',
			'@le-space/orbitdb-identity-provider-webauthn-did/vault/handover'
		]
	},
	test: {
		include: ['src/**/*.spec.js'],
		browser: {
			enabled: true,
			headless: true,
			provider: 'playwright',
			instances: [{ browser: 'chromium' }]
		}
	},
	plugins: [
		tailwindcss(),
		sveltekit(),
		// OrbitDB and its dependencies expect a few Node built-ins.
		nodePolyfills(
			/** @type {any} */ ({
				include: [
					'path',
					'util',
					'buffer',
					'process',
					'events',
					'crypto',
					'os',
					'stream',
					'string_decoder',
					'readable-stream',
					'safe-buffer'
				],
				globals: { Buffer: true, global: true, process: true },
				protocolImports: true
			})
		)
	],
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
		__ORBITDB_VERSION__: JSON.stringify(installedVersion('@orbitdb/core')),
		__HELIA_VERSION__: JSON.stringify(installedVersion('helia')),
		__LIBP2P_VERSION__: JSON.stringify(installedVersion('libp2p')),
		__YJS_VERSION__: JSON.stringify(installedVersion('yjs'))
	}
});
