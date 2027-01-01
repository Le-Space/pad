<script>
	/**
	 * What somebody reads before this browser connects to anything.
	 *
	 * Nothing has started yet: no relay was contacted, nothing was stored. The
	 * card asks in two steps: first who writes, then what to open and what to
	 * keep. Only the button of the second step starts anything, and only it
	 * may lead to a prompt of a passkey or of a Nostr extension.
	 */

	import { tick } from 'svelte';
	import { MAX_NAME_CHARS } from '$lib/identity/author.js';

	/**
	 * @type {{
	 *   link: import('$lib/project/link.js').PadLink,
	 *   keep: boolean,
	 *   who: 'none' | 'create' | 'use' | 'nostr' | null,
	 *   name: string,
	 *   kind: 'open' | 'private' | null,
	 *   nostr: boolean,
	 *   host: string,
	 *   busy: boolean,
	 *   error: string,
	 *   onStart: (choice: { keep: boolean, fresh: boolean }) => void
	 * }}
	 *   `who` is null until the first step is answered; `kind` is what a new
	 *   project is, null until somebody without a passkey has chosen; `nostr` says whether a
	 *   Nostr extension is in the page, found without asking it anything
	 */
	let {
		link,
		keep = $bindable(false),
		who = $bindable(null),
		name = $bindable(''),
		kind = $bindable(null),
		nostr,
		host,
		busy,
		error,
		onStart
	} = $props();

	const THREAT_MODEL = 'https://github.com/Le-Space/pad/blob/main/docs/threat-model.md';
	const FAQ = 'https://github.com/Le-Space/pad/blob/main/docs/faq.md';

	/** Whether who writes has a passkey, which a private project needs. */
	const withPasskey = $derived(who === 'create' || who === 'use');
	/** Whether who writes has a key that is checked, and so a name that travels beside it. */
	const withKey = $derived(withPasskey || who === 'nostr');
	/** Whether what this card talks about is a private project. */
	const aboutPrivate = $derived(link.address != null || (!link.words && kind === 'private'));

	/** @type {HTMLElement | undefined} */
	let secondStep = $state();
	/** @type {HTMLElement | undefined} */
	let firstStep = $state();

	/**
	 * Answer the first step, and take the focus to the second.
	 *
	 * A new project is private unless somebody says otherwise. Without a passkey
	 * it cannot be, and then nothing is chosen: an open project is public, so
	 * it never comes about by itself.
	 *
	 * @param {'none' | 'create' | 'use' | 'nostr'} answer
	 */
	async function choose(answer) {
		who = answer;
		kind = answer === 'create' || answer === 'use' ? 'private' : null;
		await tick();
		secondStep?.focus();
	}

	async function back() {
		who = null;
		await tick();
		firstStep?.focus();
	}
</script>

<section
	class="mx-auto mt-10 max-w-xl rounded-xl border border-border bg-surface p-6 shadow-sm"
	data-testid="start"
>
	<h1 class="text-3xl font-semibold text-heading">pad</h1>
	<p class="mt-1 text-text">Sheets of formatted text, written together.</p>

	{#if link.words}
		<p class="mt-5 text-heading">
			This link opens the project
			<strong class="font-mono" data-testid="start-words">{link.words}</strong>.
		</p>
	{:else if link.address}
		<p class="mt-5 text-heading" data-testid="start-private-link">
			This link opens a private project. Only its members can read it, with their passkey. Not a
			member yet? Start with a passkey that has PRF, and ask its creator to let you in.
		</p>
	{:else if link.refused != null && link.reason === 'address'}
		<p class="mt-5 text-alert" role="alert" data-testid="start-refused">
			This link names no project: “{link.refused}” is not a project's address.
		</p>
	{:else if link.refused != null}
		<p class="mt-5 text-alert" role="alert" data-testid="start-refused">
			“{link.refused}” is not the name of a project. A name is three words from pad's list, like
			<span class="font-mono">coral-valle-mar</span>.
		</p>
	{:else}
		<p class="mt-5 text-heading" data-testid="start-new-project">
			A new project is private: sealed in this browser, and read only by you and the people you let
			in, each with a passkey. If anyone may read and change it, you can choose an open one instead.
		</p>
	{/if}

	{#if who == null}
		<div class="mt-6" data-testid="start-who">
			<h2 class="font-semibold text-heading" tabindex="-1" bind:this={firstStep}>Who writes</h2>
			<div class="mt-3 flex flex-col gap-2">
				<button
					class="rounded-lg bg-heading px-4 py-2 font-semibold text-bg"
					onclick={() => choose('use')}
					data-testid="start-passkey-use"
				>
					Use my passkey
				</button>
				<button
					class="rounded-lg border border-border px-4 py-2 text-heading"
					onclick={() => choose('create')}
					data-testid="start-passkey-create"
				>
					Create a passkey
				</button>
				{#if nostr}
					<button
						class="rounded-lg border border-link px-4 py-2 text-link disabled:opacity-60"
						disabled={link.address != null}
						aria-describedby="start-nostr-note"
						onclick={() => choose('nostr')}
						data-testid="start-nostr"
					>
						Use my Nostr key
					</button>
					<p
						id="start-nostr-note"
						class="text-center text-sm text-faint"
						data-testid="start-nostr-note"
					>
						{link.address != null
							? 'Nostr extension found. A private project needs a passkey.'
							: 'Nostr extension found · open projects'}
					</p>
				{/if}
			</div>
			<p class="mt-4 text-center text-sm">
				<button
					class="text-link underline"
					onclick={() => choose('none')}
					data-testid="start-anonymous"
				>
					Continue without identity
				</button>
			</p>
			<p class="text-center text-sm text-faint" data-testid="start-anonymous-note">
				{link.address != null
					? 'It cannot read this project, or ask to be let in.'
					: 'For open projects, which are public.'}
			</p>
		</div>
	{:else}
		<div class="mt-6 text-sm" data-testid="start-how">
			<h2 class="sr-only" tabindex="-1" bind:this={secondStep}>What to open, and what to keep</h2>
			<div
				class="rounded-lg border border-border p-3"
				data-testid="start-who-chosen"
				data-who={who}
			>
				<p class="flex flex-wrap items-baseline justify-between gap-2">
					<span class="font-semibold text-heading">
						{who === 'create'
							? 'A new passkey'
							: who === 'use'
								? 'Your passkey'
								: who === 'nostr'
									? 'Your Nostr key'
									: 'Without identity'}
					</span>
					<button
						class="text-link underline disabled:opacity-60"
						disabled={busy}
						onclick={back}
						data-testid="start-change-who"
					>
						Change
					</button>
				</p>
				<p class="mt-1">
					{#if who === 'create'}
						Your device asks three times: for the passkey, for a key from it, and to sign who you
						are.
					{:else if who === 'use'}
						Your device asks once if this browser kept it, three times if not. The key it gives is
						never stored, so this comes again after every reload.
					{:else if who === 'nostr'}
						Your extension asks for your public key, and to sign that this browser writes as you in
						<span class="font-mono">{host}</span>. Your Nostr key stays in the extension; this
						browser's key is never stored, so this comes again after every reload. What you write
						shows the end of your npub.
					{:else}
						What you write says “anonymous”.
					{/if}
				</p>
				{#if withKey}
					<label class="mt-3 block">
						<span class="text-heading">Your name</span>
						<span class="text-faint">(may stay empty)</span>
						<input
							class="mt-1 block w-full rounded-md border border-border bg-bg px-2 py-1 text-heading"
							bind:value={name}
							maxlength={MAX_NAME_CHARS}
							autocomplete="nickname"
							data-testid="start-name"
						/>
					</label>
					<p class="mt-2 text-faint">
						The name travels with everything you write{link.address
							? ', sealed like the rest, and in the clear with a request to be let in'
							: aboutPrivate
								? ', sealed like the rest: the people you let in read it'
								: ', and everyone with the link reads it'}. Anyone could type the same name; what is
						checked is your {who === 'nostr' ? 'Nostr key' : 'passkey'}.{withPasskey
							? ' A passkey made here works on this address only.'
							: ''}
					</p>
				{/if}
			</div>

			<fieldset class="mt-5">
				<legend class="font-semibold text-heading">A new project</legend>
				<label class="mt-2 flex items-start gap-2">
					<input
						type="radio"
						name="kind"
						class="mt-1"
						checked={kind === 'private'}
						disabled={!withPasskey}
						onchange={() => (kind = 'private')}
						data-testid="start-kind-private"
					/>
					<span
						><span class="text-heading">Private.</span> Sealed; you let others in when they ask.
						{withPasskey
							? 'Your passkey has to be able to give a key (PRF); not every passkey manager can.'
							: who === 'nostr'
								? 'Needs a passkey for now: a Nostr key cannot give a key to seal it with.'
								: 'Needs a passkey that can give a key (PRF); not every passkey manager can.'}</span
					>
				</label>
				<label class="mt-2 flex items-start gap-2">
					<input
						type="radio"
						name="kind"
						class="mt-1"
						checked={kind === 'open'}
						onchange={() => (kind = 'open')}
						data-testid="start-kind-open"
					/>
					<span
						><span class="text-heading">Open.</span> Public, and not encrypted. Named by three words;
						whoever has or guesses them reads and writes.</span
					>
				</label>
			</fieldset>

			<fieldset class="mt-5">
				<legend class="font-semibold text-heading">On this device</legend>
				<label class="mt-2 flex items-start gap-2">
					<input
						type="radio"
						name="storage"
						class="mt-1"
						checked={!keep}
						onchange={() => (keep = false)}
						data-testid="start-memory"
					/>
					<span
						><span class="text-heading">Keep nothing.</span> The project lives in this tab. After a reload
						it comes back from the relay or from the others, if they still hold it.</span
					>
				</label>
				<label class="mt-2 flex items-start gap-2">
					<input
						type="radio"
						name="storage"
						class="mt-1"
						checked={keep}
						onchange={() => (keep = true)}
						data-testid="start-keep"
					/>
					<span
						><span class="text-heading">Keep the project.</span> Stored in this browser, for whoever
						uses this browser profile: an open project as it is, a private one sealed.</span
					>
				</label>
			</fieldset>

			<div class="mt-5 rounded-lg border border-border bg-surface-2 p-4" data-testid="notice">
				{#if aboutPrivate}
					<p class="font-semibold text-heading">A private project is sealed.</p>
					<p class="mt-1">
						Every sheet and every version is encrypted before it leaves this browser. Its members
						read and write; the relay and anyone else with the link get ciphertext. Visible to them:
						that the project exists, who writes in it, when and how much.
					</p>
					<p class="mt-2" data-testid="notice-lost-passkey">
						{#if link.address}
							Your passkey is your only key to it. If you lose it, only the project's creator can
							let you in again, with a new one. Nobody can do that for the creator.
						{:else}
							Your passkey is your only key to it. If you lose it, you lose the project: nobody can
							let you in again, and there is no recovery.
						{/if}
					</p>
				{:else}
					<p class="font-semibold text-heading">Everything in an open project is public.</p>
					<p class="mt-1">
						Anyone who has the link, or guesses the three words, can read every sheet with its whole
						history, and can change it. Nothing in it is encrypted, and nothing can be taken back.
					</p>
				{/if}
				<p class="mt-2">
					Your browser connects to a relay and to other browsers that use it, in this project or
					not. They see your IP address.
				</p>
				<p class="mt-2">
					<a class="text-link underline" href={THREAT_MODEL} target="_blank" rel="noreferrer"
						>What pad protects against, and what not</a
					>
					·
					<a class="text-link underline" href={FAQ} target="_blank" rel="noreferrer"
						>Questions and answers</a
					>
				</p>
			</div>

			{#if error}
				<p class="mt-4 text-alert" role="alert" data-testid="start-error">{error}</p>
			{/if}

			<div class="mt-6 flex flex-wrap gap-3 text-base">
				{#if link.words || link.address}
					<button
						class="rounded-lg bg-heading px-4 py-2 font-semibold text-bg disabled:opacity-60"
						disabled={busy}
						onclick={() => onStart({ keep, fresh: false })}
						data-testid="start-open"
					>
						{busy ? 'Connecting…' : 'Open the project'}
					</button>
				{/if}
				<button
					class={link.words || link.address
						? 'rounded-lg border border-border px-4 py-2 text-heading disabled:opacity-60'
						: 'rounded-lg bg-heading px-4 py-2 font-semibold text-bg disabled:opacity-60'}
					disabled={busy}
					onclick={() => onStart({ keep, fresh: true })}
					data-testid="start-new"
				>
					{busy && !link.words && !link.address ? 'Connecting…' : 'Start a new project'}
				</button>
			</div>
		</div>
	{/if}
</section>
