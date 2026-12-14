import adapter from '@sveltejs/adapter-static';

// Where the page may load from and talk to. From the first commit, not added
// later: once a passkey signs for this page (milestone 3) a foreign script in
// the tab could ask the authenticator at the next touch.
//
// Prerendered and served from IPFS, so the policy is a <meta> tag SvelteKit
// writes into the page, with a hash for the one inline script it emits itself
// (`mode: 'hash'`). An inline script in app.html would not be hashed, so there
// is none. `frame-ancestors` cannot be set in a <meta> tag and is left out.
//
// Connections: any TLS host. A relay is whichever peer the bootstrap list or a
// reader names, so no finite list of hosts describes that. Scripts stay
// strict, which is what keeps a foreign script out; `vite dev` and the E2E
// build (local relay over plain ws) may also use http and ws.
//
// Pattern: apps/archived01/svelte.config.js in Le-Space/simple-todo.
const local = process.env.VITE_NODE_ENV === 'development' || process.env.NODE_ENV !== 'production';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter(),
		csp: {
			mode: 'hash',
			directives: {
				'default-src': ['self'],
				'script-src': ['self'],
				// Svelte sets style attributes; a hash cannot cover those. Styles
				// are the smaller risk, scripts stay strict.
				'style-src': ['self', 'unsafe-inline'],
				'img-src': ['self', 'data:', 'blob:'],
				'font-src': ['self'],
				'connect-src': ['self', 'https:', 'wss:', ...(local ? ['http:', 'ws:'] : [])],
				'worker-src': ['self'],
				'manifest-src': ['self'],
				'media-src': ['none'],
				'object-src': ['none'],
				'frame-src': ['none'],
				'base-uri': ['self'],
				'form-action': ['self']
			}
		}
	}
};

export default config;
