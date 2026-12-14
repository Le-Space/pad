<script>
	/**
	 * The start screen, then the open project.
	 *
	 * Nothing connects and nothing heavy loads until the start screen was
	 * answered: the node, the log and the editor are imported by that click.
	 */
	import { parseLink } from '$lib/project/link.js';
	import { generateSpanishMnemonic } from '$lib/words/spanish-mnemonic.js';
	import { honourStorageChoice } from '$lib/storage/browser-memory.js';
	import {
		getPersistentStorageEnabled,
		setPersistentStorageEnabled,
		wipePersistentStorage
	} from '$lib/storage/storage-mode.js';
	import StartCard from '$lib/ui/StartCard.svelte';

	// This app offers the choice, so everything it remembers follows it.
	honourStorageChoice();

	const link = parseLink(location.hash);
	const keptBefore = getPersistentStorageEnabled();

	let keep = $state(keptBefore);
	let busy = $state(false);
	let error = $state('');
	let changes = $state(0);

	/** @type {Awaited<ReturnType<typeof import('$lib/session.js').openSession>> | null} */
	let session = $state.raw(null);
	/** @type {typeof import('$lib/ui/Pad.svelte').default | null} */
	let Pad = $state.raw(null);

	/** @param {{ keep: boolean, fresh: boolean }} choice */
	async function start({ keep: keepHere, fresh }) {
		busy = true;
		error = '';
		try {
			setPersistentStorageEnabled(keepHere);
			// Asking to keep nothing after having kept something means that, too.
			if (!keepHere && keptBefore) await wipePersistentStorage();

			const words = !fresh && link.words ? link.words : generateSpanishMnemonic();
			const [{ openSession }, pad] = await Promise.all([
				import('$lib/session.js'),
				import('$lib/ui/Pad.svelte')
			]);
			const opened = await openSession(words, { onChange: () => (changes += 1) });
			// Whoever starts a project writes its first sheet. Whoever opens one
			// by its link waits for what is there.
			if (fresh || !link.words) opened.project.addSheet('Sheet 1');

			Pad = pad.default;
			session = opened;
		} catch (cause) {
			console.error(cause);
			error = `pad could not start: ${cause instanceof Error ? cause.message : String(cause)}`;
		} finally {
			busy = false;
		}
	}

	const versions = [
		['OrbitDB', __ORBITDB_VERSION__],
		['Helia', __HELIA_VERSION__],
		['libp2p', __LIBP2P_VERSION__],
		['Yjs', __YJS_VERSION__]
	];
</script>

<svelte:head>
	<title>pad</title>
</svelte:head>

{#if session && Pad}
	<Pad {session} {changes} wanted={link.sheet} />
{:else}
	<StartCard {link} bind:keep {busy} {error} onStart={start} />
{/if}

<footer class="mx-auto max-w-4xl px-4 pt-4 pb-6 text-sm text-faint" class:text-center={!session}>
	<p data-testid="stack">
		{[`pad ${__APP_VERSION__}`, ...versions.map(([name, version]) => `${name} ${version}`)].join(
			' · '
		)}
		·
		<a class="underline" href="https://github.com/Le-Space/pad" target="_blank" rel="noreferrer"
			>Source</a
		>
	</p>
</footer>
