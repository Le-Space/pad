<script>
	/**
	 * The versions of one sheet, and one of them to look at and to go back to.
	 *
	 * Every entry of the sheet is a version. Its text is read from the log when
	 * it is asked for, and shown as text.
	 */

	/**
	 * @type {{
	 *   project: Awaited<ReturnType<typeof import('$lib/project/project.js').openProject>>,
	 *   sheet: string,
	 *   changes: number,
	 *   onClose: () => void,
	 *   readOnly?: boolean
	 * }}
	 */
	let { project, sheet, changes, onClose, readOnly = false } = $props();

	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import Author from './Author.svelte';

	const PAGE = 100;
	let shown = $state(PAGE);

	const versions = $derived.by(() => {
		void changes;
		return project.versions(sheet);
	});
	const stated = $derived(new Map(versions.map((version) => [version.hash, version.at])));
	/** The project this sheet was carried over from, if it was (milestone 4, step 3). */
	const carriedFrom = $derived(versions.find((version) => version.carried)?.carried ?? null);

	/** @type {string | null} */
	let chosen = $state(null);
	/** @type {{ hash: string, text: string, missing: number } | null} */
	let preview = $state.raw(null);
	let busy = $state(false);
	let note = $state('');

	/** @param {string} hash */
	async function look(hash) {
		chosen = hash;
		preview = null;
		note = '';
		try {
			const state = await project.versionAt(sheet, hash);
			// Somebody may have clicked on while this one was read.
			if (chosen === hash) preview = { hash, text: state.text, missing: state.missing };
		} catch (error) {
			if (chosen === hash) note = `This version could not be read: ${String(error)}`;
		}
	}

	async function restore() {
		if (!preview || busy) return;
		busy = true;
		note = '';
		try {
			if (await project.restore(sheet, preview.hash)) onClose();
			else note = 'The sheet has this text already.';
		} catch (error) {
			note = `Restoring failed: ${String(error)}`;
		} finally {
			busy = false;
		}
	}

	/** @param {number | undefined} at */
	const when = (at) => (at == null ? null : new Date(at).toLocaleString());

	/**
	 * Whose passkey signed, by identity document. Looked up once each, as the
	 * versions come on screen; most sheets have a handful of authors.
	 *
	 * undefined while asked, null for no passkey.
	 *
	 * @type {SvelteMap<string, string | null | undefined>}
	 */
	const signers = new SvelteMap();
	$effect(() => {
		const authors = versions.slice(0, shown).map((version) => version.author);
		// Only the versions start a lookup; what the lookups write must not.
		untrack(() => {
			for (const author of authors) {
				if (signers.has(author)) continue;
				signers.set(author, undefined);
				void project.author(author).then(({ did }) => signers.set(author, did));
			}
		});
	});
</script>

<section class="p-4" aria-label="Versions of this sheet" data-testid="history">
	<div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
		<h2 class="font-semibold text-heading">Versions</h2>
		<p class="text-sm" data-testid="version-count" data-count={versions.length}>
			{versions.length === 1 ? '1 version' : `${versions.length} versions`}. Every save is one.
			Times are each writer's own clock.
		</p>
		<button
			class="ml-auto rounded-md border border-border px-3 py-1 text-sm text-heading"
			onclick={onClose}
			data-testid="history-close"
		>
			Back to the sheet
		</button>
	</div>

	{#if carriedFrom}
		<p class="mt-2 text-sm" data-testid="history-earlier">
			This sheet was carried over when a member was removed. Its versions before that are in
			<a class="text-link underline" href={`#db=${carriedFrom}`}>the earlier project</a>.
		</p>
	{/if}

	<div class="mt-3 grid gap-4 md:grid-cols-[18rem_1fr]">
		<ol class="max-h-[60vh] overflow-y-auto rounded-md border border-border">
			{#each versions.slice(0, shown) as version (version.hash)}
				<li class="border-b border-border last:border-b-0">
					<button
						class={version.hash === chosen
							? 'block w-full bg-surface-2 px-3 py-2 text-left text-sm text-heading'
							: 'block w-full px-3 py-2 text-left text-sm text-text'}
						aria-pressed={version.hash === chosen}
						onclick={() => look(version.hash)}
						data-testid="version"
						data-hash={version.hash}
					>
						<span class="block">{when(version.at)}</span>
						<span class="block text-faint">
							by <Author did={signers.get(version.author)} name={version.name} />
							{#if version.restores}
								<span data-testid="version-restores" data-restores={version.restores}>
									· says it restores {stated.has(version.restores)
										? `the version of ${when(stated.get(version.restores))}`
										: 'an earlier version'}
								</span>
							{/if}
							{#if version.carried}
								<span data-testid="version-carried" data-carried={version.carried}>
									· carried over when a member was removed
								</span>
							{/if}
						</span>
					</button>
				</li>
			{/each}
			{#if versions.length > shown}
				<li>
					<button
						class="block w-full px-3 py-2 text-left text-sm text-link underline"
						onclick={() => (shown += PAGE)}
						data-testid="versions-older"
					>
						Show older versions
					</button>
				</li>
			{/if}
		</ol>

		<div class="min-w-0">
			{#if preview}
				{#if readOnly}
					<p class="text-sm" data-testid="version-read-only">
						This project moved, so nothing is restored here. Its versions stay readable.
					</p>
				{:else}
					<div class="flex flex-wrap items-center gap-3">
						<button
							class="rounded-md bg-heading px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-60"
							onclick={restore}
							disabled={busy}
							data-testid="version-restore"
						>
							{busy ? 'Restoring…' : 'Restore this version'}
						</button>
						<p class="text-sm">
							Restoring adds a version and removes none. The title stays as it is.
						</p>
					</div>
				{/if}
				{#if preview.missing > 0}
					<p class="mt-2 text-sm text-alert" role="alert" data-testid="version-incomplete">
						This browser does not hold everything this version rests on, so some text may be missing
						here.
					</p>
				{/if}
				<pre
					class="mt-3 max-h-[52vh] overflow-auto rounded-md border border-border bg-bg p-3 font-sans text-base break-words whitespace-pre-wrap text-heading"
					data-testid="version-text">{preview.text}</pre>
			{:else if chosen && !note}
				<p class="text-sm" data-testid="version-loading">Reading this version from the log…</p>
			{:else if !note}
				<p class="text-sm">Choose a version to see what the sheet said then.</p>
			{/if}
			{#if note}
				<p class="mt-2 text-sm text-alert" role="alert" data-testid="history-note">{note}</p>
			{/if}
		</div>
	</div>
</section>
