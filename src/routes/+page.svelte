<script>
	/**
	 * The start screen, then the open project.
	 *
	 * Nothing connects and nothing heavy loads until the start screen was
	 * answered: the node, the log and the editor are imported by that click.
	 */
	import { onMount } from 'svelte';
	import { parseLink } from '$lib/project/link.js';
	import { generateSpanishMnemonic } from '$lib/words/spanish-mnemonic.js';
	import { honourStorageChoice, recall, remember } from '$lib/storage/browser-memory.js';
	// Between two passkey prompts, what the next one is for: the provider's
	// step module and its element, nothing else of it.
	import {
		connectPasskeyStepDialog,
		withPasskeySteps,
		PasskeyStepCancelled
	} from '@le-space/orbitdb-identity-provider-webauthn-did/elements';
	import {
		getPersistentStorageEnabled,
		setPersistentStorageEnabled,
		wipePersistentStorage
	} from '$lib/storage/storage-mode.js';
	import StartCard from '$lib/ui/StartCard.svelte';
	import { STEP_STRINGS } from '$lib/contacts/steps.js';
	import { PrivateProjectNeedsPrf } from '$lib/private/needs-prf.js';
	// Reads `window.nostr` and asks nothing; the rest of the provider is loaded
	// with the node.
	import { detectNostrSigner } from '@le-space/orbitdb-identity-provider-nostr';
	import { nostrWritesHere } from '$lib/identity/nostr-apps.js';

	// This app offers the choice, so everything it remembers follows it.
	honourStorageChoice();

	const link = parseLink(location.hash);
	/** Whether this browser holds something a start with "keep nothing" has to delete. */
	let kept = getPersistentStorageEnabled();

	const NAME_STORAGE_KEY = 'pad.authorName';

	let keep = $state(kept);
	/** Who writes: null until the start card's first step is answered. @type {'none' | 'create' | 'use' | 'nostr' | null} */
	let who = $state(null);
	/** Whether a Nostr extension is in the page, and its key can write from here. */
	let nostr = $state(false);
	/**
	 * What a new project is: private, or open to whoever has its words. The
	 * start card chooses private with a passkey and nothing without one.
	 *
	 * @type {'open' | 'private' | null}
	 */
	let kind = $state(null);
	let name = $state(recall(NAME_STORAGE_KEY) ?? '');
	let busy = $state(false);
	let error = $state('');
	let changes = $state(0);
	/** The sheet to show: the one the link names, or after a move the one that was on screen. */
	let wanted = $state(link.sheet);

	/** @type {Awaited<ReturnType<typeof import('$lib/session.js').openSession>> | null} */
	let session = $state.raw(null);
	/** @type {typeof import('$lib/ui/Pad.svelte').default | null} */
	let Pad = $state.raw(null);

	/** @type {any} The <passkey-step-dialog> on this page. */
	let passkeyStepDialog;

	onMount(() => {
		// Off pad's own host, a gateway's copy of it for one, every pad browser
		// would refuse what a Nostr key writes, so the card does not offer it.
		if (!nostrWritesHere()) return;
		// Extensions put `window.nostr` into the page at different moments.
		void detectNostrSigner({ timeoutMs: 2000 }).then(({ available }) => (nostr = available));
	});

	onMount(() => {
		// Test builds: the virtual authenticator needs no word in between, and
		// every spec that uses a passkey would have to click through it. A spec
		// that is about the dialog asks for it.
		if (
			import.meta.env.VITE_E2E === 'true' &&
			!(/** @type {any} */ (globalThis).__padPasskeySteps)
		) {
			return;
		}
		passkeyStepDialog.strings = STEP_STRINGS;
		return connectPasskeyStepDialog(passkeyStepDialog);
	});

	/**
	 * What a start with a passkey needs before its first prompt, loaded as
	 * soon as somebody picks a passkey: the first prompt has to follow the
	 * click on "Start" closely, and some browsers refuse it otherwise.
	 */
	const loadPasskey = () => import('$lib/identity/passkey.js');
	$effect(() => {
		if (who === 'create' || who === 'use') void loadPasskey();
	});

	/**
	 * A passkey that was asked for a private project and has no PRF, until the
	 * card goes back to its first step. Starting an open project with it must
	 * not make a second passkey, and a browser that keeps nothing could not find
	 * this one again: that takes its PRF output.
	 *
	 * @type {any}
	 */
	let withoutPrf = null;
	$effect(() => {
		if (who != null) return;
		withoutPrf = null;
		error = '';
	});
	// What the card said about the last start is answered by another choice.
	$effect(() => {
		if (kind) error = '';
	});

	/** @param {{ keep: boolean, fresh: boolean }} choice */
	async function start({ keep: keepHere, fresh }) {
		error = '';
		const opensLink = !fresh && (link.address != null || link.words != null);
		if (!opensLink && kind == null) {
			// Before anything is kept, deleted or asked.
			error =
				'Without a passkey this project cannot be private. Choose “Open” if anyone may read and change it, or go back and use a passkey.';
			return;
		}
		busy = true;
		try {
			setPersistentStorageEnabled(keepHere);
			// Asking to keep nothing after having kept something means that, too.
			const wiping = !keepHere && kept;
			kept = keepHere;
			if (wiping) await wipePersistentStorage();

			/** @type {import('$lib/session.js').SessionTarget} */
			const target =
				!fresh && link.address
					? { address: link.address }
					: !fresh && link.words
						? { words: link.words }
						: kind === 'private'
							? { newPrivate: true }
							: { words: generateSpanishMnemonic() };
			if (!('words' in target) && who === 'nostr') {
				error = 'A private project needs a passkey: a Nostr key cannot give a key to seal it with.';
				return;
			}
			if ('newPrivate' in target && who !== 'create' && who !== 'use') {
				error =
					'A private project needs a passkey: its key is sealed to the key the passkey gives.';
				return;
			}
			const opened =
				who === 'create' || who === 'use'
					? await startWithPasskey(target, { askFirst: wiping })
					: await openWith(target, null, who === 'nostr' ? withNostr() : null);
			if (!opened) return;
			// Whoever starts a project writes its first sheet. Whoever opens one
			// by its link waits for what is there.
			if (fresh || (!link.words && !link.address)) opened.session.project.addSheet('Sheet 1');

			Pad = opened.Pad;
			session = opened.session;
		} catch (cause) {
			console.error(cause);
			error =
				cause instanceof PasskeyStepCancelled
					? 'Stopped before the passkey was asked. Nothing was written.'
					: cause instanceof PrivateProjectNeedsPrf
						? cause.message
						: `pad could not start: ${cause instanceof Error ? cause.message : String(cause)}`;
		} finally {
			busy = false;
		}
	}

	/**
	 * Every prompt of the start is numbered, and every one after the first is
	 * announced by the dialog and started by its button.
	 *
	 * @param {import('$lib/session.js').SessionTarget} target
	 * @param {{ askFirst: boolean }} options deleting what was kept took a moment, so
	 *   the click on "Start" may be too long ago for the first prompt too
	 */
	async function startWithPasskey(target, { askFirst }) {
		const passkey = await loadPasskey();
		const mode = who === 'create' ? 'create' : 'use';
		const typed = name.trim();
		if (typed) remember(NAME_STORAGE_KEY, typed);

		// Its one prompt, the identity's signature, comes after the node has
		// started: too long after the click for some browsers, so it is announced.
		const again = withoutPrf;
		if (again && 'newPrivate' in target) throw new PrivateProjectNeedsPrf();
		const steps = again ? { of: 1, askFirst: true } : { of: passkey.promptsFor(mode), askFirst };

		return withPasskeySteps(steps, async () => {
			const credential = again
				? passkey.rememberCredential(again)
				: mode === 'create'
					? await passkey.createPasskeyCredential({ name: typed || null })
					: await passkey.findPasskeyCredential();
			if (!credential) {
				error =
					'This device has no passkey for pad on this address. Create one, or start without a passkey.';
				return null;
			}
			// Read once, here: the signing key and a private project's key both
			// come from it, and the prompt it costs is one the start made anyway.
			const prfOutput = again ? null : await passkey.prfOutputOf(credential);
			// Said before the identity is signed, not after: that prompt would be in vain.
			if ('newPrivate' in target && !prfOutput) {
				withoutPrf = credential;
				// It exists now: what the card offers next is to use it.
				who = 'use';
				throw new PrivateProjectNeedsPrf();
			}
			return openWith(target, { credential, name: typed || null, prfOutput });
		});
	}

	/**
	 * The page's Nostr extension, asked nothing until the node starts, and the
	 * name typed beside it.
	 */
	function withNostr() {
		const signer = /** @type {any} */ (globalThis).nostr;
		if (!signer) throw new Error('the Nostr extension is gone from this page. Reload it.');
		const typed = name.trim();
		if (typed) remember(NAME_STORAGE_KEY, typed);
		return { signer, name: typed || null };
	}

	/**
	 * @param {import('$lib/session.js').SessionTarget} target
	 * @param {{ credential: any, name: string | null, prfOutput: Uint8Array | null } | null} passkey
	 * @param {{ signer: any, name: string | null } | null} [nostr] a NIP-07 signer, to write
	 *   under its key, and the name beside it; never with a passkey
	 */
	async function openWith(target, passkey, nostr = null) {
		const [{ openSession }, pad] = await Promise.all([
			import('$lib/session.js'),
			import('$lib/ui/Pad.svelte')
		]);
		const opened = await openSession(target, {
			onChange: () => (changes += 1),
			passkey,
			nostr
		});
		return { session: opened, Pad: pad.default };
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
	<!-- A move (milestone 4, step 3) hands over the session of another project. -->
	{#key session}
		<Pad
			{session}
			{changes}
			{wanted}
			onMoved={(/** @type {any} */ next, /** @type {string | null} */ sheet) => {
				wanted = sheet;
				session = next;
			}}
		/>
	{/key}
{:else}
	<StartCard
		{link}
		bind:keep
		bind:who
		bind:name
		bind:kind
		{nostr}
		host={location.host}
		{busy}
		{error}
		onStart={start}
	/>
{/if}

<passkey-step-dialog bind:this={passkeyStepDialog} lang="en"></passkey-step-dialog>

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
