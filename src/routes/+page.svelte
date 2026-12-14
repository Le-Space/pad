<script>
	// The scaffold only: the stack builds, the policy is in place. The pad
	// itself is milestone 1.
	const versions = [
		['OrbitDB', __ORBITDB_VERSION__],
		['Helia', __HELIA_VERSION__],
		['libp2p', __LIBP2P_VERSION__],
		['Yjs', __YJS_VERSION__]
	];
</script>

<svelte:head>
	<title>pad {__APP_VERSION__}</title>
</svelte:head>

<main class="mx-auto max-w-2xl p-6">
	<h1 class="text-2xl font-semibold text-heading">pad</h1>
	<p class="mt-2">Sheets of plain text, written together, peer to peer. Nothing to see yet.</p>
	<p class="mt-4 text-sm text-faint" data-testid="stack">
		{#each versions as [name, version], i (name)}{i ? ' · ' : ''}{name} {version}{/each}
	</p>
</main>
