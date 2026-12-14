// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	const __APP_VERSION__: string;
	const __ORBITDB_VERSION__: string | null;
	const __HELIA_VERSION__: string | null;
	const __LIBP2P_VERSION__: string | null;
	const __YJS_VERSION__: string | null;
	namespace App {}
}

export {};
