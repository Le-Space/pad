<script>
	/**
	 * Connecting pad with its person's address book: paste the invitation, then
	 * type the digits shown here over there. Opened from the app switch, which
	 * shows the connection afterwards; this only says what came of it.
	 */
	import { CONTACTS_URL, MAY } from '$lib/apps/model.js';

	/**
	 * @type {{
	 *   connection: import('$lib/contacts/connection.svelte.js').Connection,
	 *   open: boolean
	 * }}
	 */
	let { connection, open = $bindable() } = $props();

	const connecting = $derived(connection.connecting);

	let invitation = $state('');

	/** @type {Partial<Record<import('$lib/contacts/problem.js').ContactsProblemKind, string>>} */
	const PROBLEMS = {
		'no-invitation':
			'That is no invitation from an address book. Copy the link it shows under “Connect with a link”.',
		expired: 'This invitation has expired. Make a new one in your address book.',
		used: 'This invitation was used before. Make a new one in your address book.',
		away: 'Your address book did not answer. Open it, leave it open, and try again.',
		'no-contacts': 'Something answered there, but it is no address book.',
		'too-old':
			'This address book cannot connect with pad yet: it needs a newer version. Nothing was signed.',
		denied: 'Your address book declined.',
		'no-answer':
			'The digits were not typed in time. Make a new invitation in your address book and try again.',
		gone: 'Your address book no longer knows the connection pad has. You can make a new one in its place.',
		busy: 'Your address book was asked too often. Try again in a few minutes.',
		locked: 'Your address book is open but cannot answer right now. Try again in a moment.',
		clock:
			'The clocks of this device and of your address book differ too much. Set them right and try again.',
		passkey: 'Stopped at the passkey. Nothing was connected.'
	};

	/** @type {Record<import('$lib/contacts/connection.svelte.js').Outcome, string>} */
	const OUTCOMES = {
		connected: 'pad is connected with your address book, on every device with this passkey.',
		disconnected: 'pad is no longer connected with your address book.',
		'disconnected-here':
			'pad has dropped the connection on all your devices. Your address book could not be told, perhaps because it is closed, so it may still list pad until you remove it there.',
		'disconnected-expired':
			'pad has dropped the connection on all your devices. Your address book answered that it had expired, and may still list pad until you remove it there.',
		'still-connected': 'Stopped at the passkey. The connection is still there.',
		'disconnect-failed': 'That did not work, and the connection is still there. Try again.'
	};

	/** @param {{ afresh?: boolean }} [options] */
	async function connect(options) {
		if (await connection.connect(invitation, options)) close();
	}

	function close() {
		open = false;
		invitation = '';
		connection.forgetProblem();
	}

	/** Six digits in two groups, as they are read aloud, never broken between them. @param {string} code */
	const grouped = (code) => code.replace(/(\d{3})(?=\d)/g, '$1\u00a0');

	/** @param {HTMLTextAreaElement} node */
	const focused = (node) => node.focus();
</script>

{#if connection.outcome}
	<section
		class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface p-4 text-sm"
		role="status"
		data-testid="contacts-outcome"
		data-outcome={connection.outcome}
	>
		<p class="text-heading">{OUTCOMES[connection.outcome]}</p>
		<button
			class="px-2 py-1 text-sm text-link underline"
			onclick={() => connection.dismiss()}
			data-testid="contacts-dismiss"
		>
			Dismiss
		</button>
	</section>
{/if}

{#if open}
	<section
		class="mb-3 rounded-xl border border-border bg-surface p-4"
		aria-labelledby="contacts-title"
		data-testid="contacts"
	>
		<h2 id="contacts-title" class="font-semibold text-heading">Connect your address book</h2>
		<ol class="mt-2 list-decimal space-y-1 pl-5 text-sm">
			<li>
				Open <a class="text-link underline" href={CONTACTS_URL} target="_blank" rel="noreferrer"
					>your address book</a
				>
				and go to “Settings”, “Connected apps”, “Connect with a link”. Leave it open.
			</li>
			<li>Copy the link it shows and paste it here. It works once: send it to nobody else.</li>
			<li>Your passkey asks twice. pad then shows six digits: type them over there.</li>
		</ol>
		<p class="mt-2 text-sm">
			Once connected, pad may {MAY}. It shows none of them yet.
		</p>
		<form
			class="mt-3"
			onsubmit={(event) => {
				event.preventDefault();
				void connect();
			}}
		>
			<label class="block text-sm text-heading" for="contacts-invitation">Invitation</label>
			<textarea
				id="contacts-invitation"
				class="mt-1 w-full rounded-md border border-border bg-surface-2 p-2 font-mono text-xs text-heading"
				rows="3"
				autocomplete="off"
				spellcheck="false"
				bind:value={invitation}
				oninput={() => connection.forgetProblem()}
				disabled={connecting.busy}
				{@attach focused}
				data-testid="contacts-invitation"
			></textarea>
			{#if connecting.code}
				<p class="mt-2 text-sm" role="status">
					Type these digits in your address book:
					<strong
						class="ml-1 font-mono text-2xl tracking-widest text-heading"
						data-testid="contacts-code">{grouped(connecting.code)}</strong
					>
				</p>
			{/if}
			<div class="mt-2 flex flex-wrap items-center gap-2">
				<button
					class="rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading disabled:opacity-50"
					disabled={connecting.busy || !invitation.trim()}
					data-testid="contacts-connect"
				>
					{connecting.code ? 'Waiting…' : connecting.busy ? 'Connecting…' : 'Connect'}
				</button>
				{#if connecting.busy}
					<button
						type="button"
						class="px-2 py-1 text-sm text-link underline"
						onclick={() => connection.stop()}
						data-testid="contacts-stop"
					>
						Stop
					</button>
				{:else}
					{#if connecting.problem === 'gone'}
						<button
							type="button"
							class="rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading"
							onclick={() => void connect({ afresh: true })}
							data-testid="contacts-afresh"
						>
							Make a new connection
						</button>
					{/if}
					<button
						type="button"
						class="px-2 py-1 text-sm text-link underline"
						onclick={close}
						data-testid="contacts-close"
					>
						Close
					</button>
				{/if}
			</div>
		</form>
		{#if connecting.problem}
			<p
				class="mt-2 text-sm text-alert"
				role="alert"
				data-testid="contacts-problem"
				data-kind={connecting.problem}
			>
				{PROBLEMS[connecting.problem] ?? 'That did not work. Try again.'}
			</p>
		{/if}
	</section>
{/if}
