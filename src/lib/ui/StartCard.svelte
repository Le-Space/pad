<script>
	/**
	 * What somebody reads before this browser connects to anything.
	 *
	 * Nothing has started yet: no relay was contacted, nothing was stored. The
	 * button is what starts it.
	 */

	import { MAX_NAME_CHARS } from '$lib/identity/author.js';

	/**
	 * @type {{
	 *   link: import('$lib/project/link.js').PadLink,
	 *   keep: boolean,
	 *   who: 'none' | 'create' | 'use',
	 *   name: string,
	 *   busy: boolean,
	 *   error: string,
	 *   onStart: (choice: { keep: boolean, fresh: boolean }) => void
	 * }}
	 */
	let {
		link,
		keep = $bindable(false),
		who = $bindable('none'),
		name = $bindable(''),
		busy,
		error,
		onStart
	} = $props();

	const THREAT_MODEL = 'https://github.com/Le-Space/pad/blob/main/docs/threat-model.md';
</script>

<section
	class="mx-auto mt-10 max-w-xl rounded-xl border border-border bg-surface p-6 shadow-sm"
	data-testid="start"
>
	<h1 class="text-3xl font-semibold text-heading">pad</h1>
	<p class="mt-1 text-text">Sheets of plain text, written together.</p>

	{#if link.words}
		<p class="mt-5 text-heading">
			This link opens the project
			<strong class="font-mono" data-testid="start-words">{link.words}</strong>.
		</p>
	{:else if link.refused != null}
		<p class="mt-5 text-alert" role="alert" data-testid="start-refused">
			“{link.refused}” is not the name of a project. A name is three words from pad's list, like
			<span class="font-mono">coral-valle-mar</span>.
		</p>
	{:else}
		<p class="mt-5 text-heading">
			A new project gets a name of three words. The link with that name is how others join.
		</p>
	{/if}

	<div class="mt-5 rounded-lg border border-border bg-surface-2 p-4 text-sm" data-testid="notice">
		<p class="font-semibold text-heading">Everything in a project is public.</p>
		<p class="mt-1">
			Anyone who has the link, or guesses the three words, can read every sheet with its whole
			history, and can change it. Nothing is encrypted yet, and nothing can be taken back.
		</p>
		<p class="mt-2">
			Your browser connects to a relay and to other browsers that use it, in this project or not.
			They see your IP address.
		</p>
		<p class="mt-2">
			<a class="text-link underline" href={THREAT_MODEL} target="_blank" rel="noreferrer"
				>What pad protects against, and what not</a
			>
		</p>
	</div>

	<fieldset class="mt-5 text-sm">
		<legend class="font-semibold text-heading">Who writes</legend>
		<label class="mt-2 flex items-start gap-2">
			<input
				type="radio"
				name="who"
				class="mt-1"
				checked={who === 'none'}
				onchange={() => (who = 'none')}
				data-testid="start-anonymous"
			/>
			<span
				><span class="text-heading">Without a passkey.</span> What you write says “anonymous”.</span
			>
		</label>
		<label class="mt-2 flex items-start gap-2">
			<input
				type="radio"
				name="who"
				class="mt-1"
				checked={who === 'create'}
				onchange={() => (who = 'create')}
				data-testid="start-passkey-create"
			/>
			<span
				><span class="text-heading">Create a passkey.</span> Your device asks three times: for the passkey,
				for a key from it, and to sign who you are.</span
			>
		</label>
		<label class="mt-2 flex items-start gap-2">
			<input
				type="radio"
				name="who"
				class="mt-1"
				checked={who === 'use'}
				onchange={() => (who = 'use')}
				data-testid="start-passkey-use"
			/>
			<span
				><span class="text-heading">Use my passkey.</span> Your device asks once if this browser kept
				it, three times if not. The key it gives is never stored, so this comes again after every reload.</span
			>
		</label>
		{#if who !== 'none'}
			<label class="mt-3 block">
				<span class="text-heading">Your name</span> <span class="text-faint">(may stay empty)</span>
				<input
					class="mt-1 block w-full rounded-md border border-border bg-bg px-2 py-1 text-heading"
					bind:value={name}
					maxlength={MAX_NAME_CHARS}
					autocomplete="nickname"
					data-testid="start-name"
				/>
			</label>
			<p class="mt-2 text-faint">
				The name travels with everything you write, and everyone with the link reads it. Anyone
				could type the same name; what is checked is your passkey. A passkey made here works on this
				address only.
			</p>
		{/if}
	</fieldset>

	<fieldset class="mt-5 text-sm">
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
				><span class="text-heading">Keep the project.</span> Stored in this browser, unencrypted, for
				whoever uses this browser profile.</span
			>
		</label>
	</fieldset>

	{#if error}
		<p class="mt-4 text-sm text-alert" role="alert" data-testid="start-error">{error}</p>
	{/if}

	<div class="mt-6 flex flex-wrap gap-3">
		{#if link.words}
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
			class={link.words
				? 'rounded-lg border border-border px-4 py-2 text-heading disabled:opacity-60'
				: 'rounded-lg bg-heading px-4 py-2 font-semibold text-bg disabled:opacity-60'}
			disabled={busy}
			onclick={() => onStart({ keep, fresh: true })}
			data-testid="start-new"
		>
			{busy && !link.words ? 'Connecting…' : 'Start a new project'}
		</button>
	</div>
</section>
