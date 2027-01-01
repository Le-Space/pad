<script>
	/**
	 * An open project: its name and link, its sheets, and the one being written.
	 */
	import { tick as nextPaint } from 'svelte';
	import { buildHash, buildLink, parseLink } from '$lib/project/link.js';
	import Editor from './Editor.svelte';
	import History from './History.svelte';
	import Author from './Author.svelte';
	import AddressBook from './AddressBook.svelte';
	import AppSwitch from '$lib/apps/AppSwitch.svelte';
	import { createConnection } from '$lib/contacts/connection.svelte.js';
	import { colourRanges } from '$lib/project/colour-ranges.js';
	import { recall, remember } from '$lib/storage/browser-memory.js';

	/**
	 * @type {{
	 *   session: Awaited<ReturnType<typeof import('$lib/session.js').openSession>>,
	 *   changes: number,
	 *   wanted: string | null,
	 *   onMoved?: (next: any, sheet: string | null) => void
	 * }}
	 */
	let { session, changes, wanted, onMoved } = $props();

	const project = session.project;

	// `changes` counts what the project reported; reading it is what makes
	// these follow a document that Svelte cannot see into.
	const sheets = $derived.by(() => {
		void changes;
		return project.sheets.list();
	});
	const status = $derived.by(() => {
		void changes;
		return session.status();
	});
	/** Open, a private project's member, or locked out of one. */
	const access = $derived.by(() => {
		void changes;
		return session.access();
	});
	/** The requests waiting for the creator (milestone 4, step 2). */
	const requests = $derived.by(() => {
		void changes;
		return session.requests();
	});
	/**
	 * The page's title: somebody asking shows there too, because a creator who
	 * waits for them is usually in another tab. It says how many and no name:
	 * a title stands in window lists and in the browser's history.
	 */
	const title = $derived(
		session.creator && requests.length > 0
			? `(${requests.length}) ${requests.length === 1 ? 'request' : 'requests'} to be let in · pad`
			: 'pad'
	);
	/** Where this browser's own request stands. */
	const asking = $derived.by(() => {
		void changes;
		return session.askingState();
	});

	let askFailed = $state(false);
	async function ask() {
		askFailed = false;
		try {
			await session.askForAccess();
		} catch (error) {
			console.error(error);
			askFailed = true;
		}
	}

	/** @type {string | null} */
	let letInFailed = $state(null);
	/** @param {string} did */
	async function letIn(did) {
		letInFailed = null;
		inviting = false;
		try {
			await session.letIn(did);
		} catch (error) {
			console.error(error);
			letInFailed = did;
		}
	}
	// --- Members, and removing one (milestone 4, step 3) ------------------

	/** Whether the creator moved this project, and where to for this browser. */
	const moved = $derived.by(() => {
		void changes;
		return session.moved();
	});
	let following = $state(false);
	let followFailed = $state(false);
	async function follow() {
		following = true;
		followFailed = false;
		try {
			onMoved?.(await session.follow(), activeId);
		} catch (error) {
			console.error(error);
			followFailed = true;
		} finally {
			following = false;
		}
	}

	/** Whether the creator has the list of members open. */
	let showMembers = $state(false);
	const members = $derived.by(() => {
		void changes;
		return showMembers ? session.members() : [];
	});
	/** The member whose removal waits for a second click. @type {string | null} */
	let removing = $state(null);
	let moving = $state(false);
	let removeFailed = $state(false);

	/** @param {string} did */
	async function remove(did) {
		moving = true;
		removeFailed = false;
		try {
			const next = await session.remove(did);
			onMoved?.(next, activeId);
		} catch (error) {
			console.error(error);
			removeFailed = true;
		} finally {
			moving = false;
			removing = null;
		}
	}

	// --- The person's address book, and the switch that shows it ---------

	/** Null without a passkey that gives a PRF output: then there is no switch. */
	const addressBook = session.contacts ? createConnection(session.contacts) : null;
	/** Whether the box to paste an invitation is open. */
	let showAddressBook = $state(false);

	/** What a link to this project names besides the sheet. */
	const target = { words: project.words, address: project.address };

	/** @type {string | null} */
	let chosen = $state(null);
	/** The sheet a link asked for, until it has been shown once or somebody chose another. */
	let asked = $state(wanted);

	const activeId = $derived.by(() => {
		if (asked && sheets.some((sheet) => sheet.id === asked)) return asked;
		if (chosen && sheets.some((sheet) => sheet.id === chosen)) return chosen;
		return sheets[0]?.id ?? null;
	});
	const active = $derived(activeId ? project.sheets.get(activeId) : undefined);

	/** Whether the versions of the sheet are on screen in place of the sheet. */
	let inHistory = $state(false);

	// On unless this device was told otherwise (decided for milestone 3). Kept
	// as the storage choice says: in memory mode only for this tab.
	const COLOURS_STORAGE_KEY = 'pad.authorColours';
	let showColours = $state(recall(COLOURS_STORAGE_KEY) !== 'off');
	function toggleColours() {
		showColours = !showColours;
		remember(COLOURS_STORAGE_KEY, showColours ? 'on' : 'off');
	}

	// The same for how a sheet is shown: a choice of this reader, on every
	// sheet. The text is the same in both views.
	const VIEW_STORAGE_KEY = 'pad.sheetView';
	/** @type {'live' | 'markdown'} */
	let sheetView = $state(recall(VIEW_STORAGE_KEY) === 'markdown' ? 'markdown' : 'live');
	/** @param {'live' | 'markdown'} view */
	function showAs(view) {
		sheetView = view;
		remember(VIEW_STORAGE_KEY, view);
	}

	/** Who owns each stretch of the sheet on screen. */
	function coloursOfActive() {
		if (!active) return [];
		const sheet = active;
		return colourRanges(sheet.text, (client) => project.ownerOf(sheet.id, client), {
			client: sheet.doc.clientID,
			did: session.me.did
		});
	}

	/** @param {string} id */
	function choose(id) {
		asked = null;
		chosen = id;
		renaming = null;
		inHistory = false;
	}

	// The address names the sheet on screen, so that copying it from the
	// address bar gives the same link as the button.
	$effect(() => {
		const hash = buildHash({ ...target, sheet: activeId });
		if (location.hash !== hash) history.replaceState(history.state, '', hash);
	});

	function onHashChange() {
		const link = parseLink(location.hash);
		// Another project is another log: start over rather than swap it under
		// an open editor.
		const same = project.words
			? link.words === project.words
			: link.address != null && project.address.endsWith(`/${link.address}`);
		if (!same) location.reload();
		else if (link.sheet && project.sheets.get(link.sheet)) choose(link.sheet);
	}

	function addSheet() {
		choose(project.addSheet(`Sheet ${sheets.length + 1}`));
	}

	/** @type {string | null} */
	let renaming = $state(null);
	let draft = $state('');
	/** @type {HTMLInputElement | null} */
	let titleInput = $state(null);

	/** @param {{ id: string, title: string }} sheet */
	async function startRenaming(sheet) {
		renaming = sheet.id;
		draft = sheet.title;
		await nextPaint();
		titleInput?.select();
	}

	function finishRenaming() {
		if (renaming && draft.trim()) project.sheets.rename(renaming, draft);
		renaming = null;
	}

	let copied = $state(false);
	/**
	 * Whether what comes after sending a private project's link is on screen:
	 * the link alone opens nothing, and nothing else says so to who sends it.
	 */
	let inviting = $state(false);
	/** Whether the browser refused the last copy: some do, by a setting or a policy. */
	let copyFailed = $state(false);
	async function copyLink() {
		copyFailed = false;
		inviting = access === 'member' && !moved;
		try {
			await navigator.clipboard.writeText(buildLink({ ...target, sheet: activeId }));
			copied = true;
			setTimeout(() => (copied = false), 2_000);
		} catch (error) {
			console.warn('the link was not copied:', error);
			copyFailed = true;
		}
	}

	let refused = $state(false);
	function onRefused() {
		refused = true;
		setTimeout(() => (refused = false), 6_000);
	}
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<svelte:window onhashchange={onHashChange} onpagehide={() => void project.flush()} />

<div class="mx-auto max-w-4xl px-4 pb-10">
	<header class="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
		<span class="text-xl font-semibold text-heading">pad</span>
		{#if project.words}
			<span
				class="rounded-md border border-border bg-surface px-2 py-1 font-mono text-sm text-heading"
				title="The name of this project. Anyone who has it can read and write."
				data-testid="project-words">{project.words}</span
			>
		{:else}
			<span
				class="rounded-md border border-border bg-surface px-2 py-1 text-sm text-heading"
				title="Everything in it is sealed. Only its members read it; anyone else with the link gets ciphertext."
				data-testid="project-private">Private project</span
			>
		{/if}
		<button
			class="rounded-md border border-border bg-surface px-3 py-1 text-sm text-heading"
			onclick={copyLink}
			data-testid="copy-link"
		>
			{copied ? 'Copied' : 'Copy link'}
		</button>
		{#if session.creator && !moved}
			<button
				class="rounded-md border border-border bg-surface px-3 py-1 text-sm text-heading"
				aria-pressed={showMembers}
				onclick={() => (showMembers = !showMembers)}
				data-testid="members-open"
			>
				Members
			</button>
		{/if}
		<p class="text-sm text-faint" data-testid="me" data-did={session.me.did ?? ''}>
			Writing as <Author did={session.me.did} name={session.me.name} />
		</p>
		{#if addressBook}
			<AppSwitch connection={addressBook} onConnect={() => (showAddressBook = true)} />
		{/if}
		<p class="ml-auto flex flex-wrap gap-x-3 text-sm text-faint" aria-live="polite">
			<span data-testid="status-relay" data-connected={status.relay}>
				{status.relay ? 'Relay connected' : 'No relay'}
			</span>
			<span data-testid="status-others" data-count={status.others}>
				{status.others === 0
					? 'Nobody else here'
					: status.others === 1
						? '1 other here'
						: `${status.others} others here`}
			</span>
			<span data-testid="status-saving" data-saving={status.saving}>
				{status.saving ? 'Saving…' : 'Saved'}
			</span>
		</p>
	</header>

	{#if addressBook}
		<AddressBook connection={addressBook} bind:open={showAddressBook} />
	{/if}

	{#if moved}
		<section
			class="mb-3 rounded-xl border border-heading bg-surface p-4"
			aria-labelledby="moved-title"
			data-testid="moved"
			data-follows={moved.to !== null}
		>
			{#if moved.to}
				<h2 id="moved-title" class="font-semibold text-heading">This project has moved</h2>
				<p class="mt-1 text-sm">
					Its creator removed a member, and the project moved to a new link with a new key. Every
					sheet came along as it stood then, and so did you. What is here stays readable, older
					versions included, and nothing more is written here.
				</p>
				<button
					class="mt-3 rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading"
					disabled={following}
					onclick={follow}
					data-testid="moved-follow"
				>
					{following ? 'Opening…' : 'Go to the new project'}
				</button>
				{#if followFailed}
					<p class="mt-2 text-sm text-alert" role="alert">That did not work. Try again.</p>
				{/if}
			{:else}
				<h2 id="moved-title" class="font-semibold text-heading">
					Its creator has closed this project
				</h2>
				<p class="mt-1 text-sm" data-testid="moved-closed">
					What was written until then stays readable here, and nothing more is written here.
				</p>
			{/if}
		</section>
	{/if}

	{#if copyFailed}
		<p class="mb-3 text-sm text-alert" role="alert" data-testid="copy-failed">
			Your browser did not let pad copy the link. The address bar shows the same one.
		</p>
	{/if}

	{#if inviting && requests.length === 0 && !moved}
		<section
			class="mb-3 rounded-xl border border-border bg-surface p-4"
			aria-labelledby="invite-title"
			data-testid="invite"
		>
			<div class="flex items-baseline justify-between gap-3">
				<h2 id="invite-title" class="font-semibold text-heading">The link alone opens nothing</h2>
				<button
					class="text-sm text-link underline"
					onclick={() => (inviting = false)}
					data-testid="invite-close"
				>
					Close
				</button>
			</div>
			{#if session.creator}
				<ol class="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm">
					<li>
						Whoever you send it to opens it with a passkey and chooses “Ask to be let in”. Their
						passkey has to be able to give a key (PRF); not every passkey manager can.
					</li>
					<li>
						Their request appears here, with a code. Have them tell you theirs, in a call or a chat,
						and compare.
					</li>
					<li>You click “Let in”. From then on they open the project whenever they like.</li>
				</ol>
				<p class="mt-2 text-sm">
					For this you both need pad open at the same time. You can work in another tab meanwhile:
					the title of this one says when somebody asks.
				</p>
			{:else}
				<p class="mt-2 text-sm">
					Only the person who started this project can let somebody in. They need to have it open
					while whoever you send the link to asks.
				</p>
			{/if}
		</section>
	{/if}

	{#if session.creator && showMembers && !moved}
		<section
			class="mb-3 rounded-xl border border-border bg-surface p-4"
			aria-labelledby="members-title"
			data-testid="members"
		>
			<h2 id="members-title" class="font-semibold text-heading">Members</h2>
			{#if members.length === 0}
				<p class="mt-1 text-sm" data-testid="members-none">
					Nobody else is a member yet. Copy the link and send it: whoever opens it can ask to be let
					in, while you have the project open.
				</p>
			{:else}
				<ul class="mt-3 flex flex-col gap-2">
					{#each members as member (member.did)}
						<li
							class="flex flex-wrap items-center gap-x-3 gap-y-1"
							data-testid="member"
							data-did={member.did}
						>
							<span class="text-heading" data-testid="member-name"
								>{member.name ?? 'No name given'}</span
							>
							<span class="font-mono text-sm text-heading" title={member.did}>{member.code}</span>
							{#if removing === member.did}
								<span class="w-full text-sm" data-testid="remove-explained">
									Removing {member.name ?? 'them'} moves this project to a new link with a new key: every
									sheet as it stands now, and the other members, without asking again.
									{member.name ?? 'They'} keep what they could read until now and get no key to the new
									project. The versions before stay here.
								</span>
								<button
									class="rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading"
									disabled={moving}
									onclick={() => remove(member.did)}
									data-testid="remove-confirm"
								>
									{moving ? 'Moving…' : 'Remove and move'}
								</button>
								<button
									class="px-2 py-1 text-sm text-link underline"
									disabled={moving}
									onclick={() => (removing = null)}
									data-testid="remove-cancel"
								>
									Cancel
								</button>
							{:else}
								<button
									class="px-2 py-1 text-sm text-link underline"
									disabled={moving}
									onclick={() => (removing = member.did)}
									data-testid="member-remove"
								>
									Remove
								</button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if removeFailed}
					<p class="mt-2 text-sm text-alert" role="alert">
						The move did not work, and this project is unchanged. Try again.
					</p>
				{/if}
			{/if}
		</section>
	{/if}

	{#if session.creator && requests.length > 0}
		<section
			class="mb-3 rounded-xl border border-heading bg-surface p-4"
			aria-labelledby="access-requests-title"
			data-testid="access-requests"
		>
			<h2 id="access-requests-title" class="font-semibold text-heading">
				{requests.length === 1
					? 'Someone asks to be let in'
					: `${requests.length} ask to be let in`}
			</h2>
			<p class="mt-1 text-sm">
				Ask them for their code over another channel and compare it: anyone with the link can ask,
				under any name. Letting someone in gives them the key. They read everything in this project,
				older versions included, and write.
			</p>
			<ul class="mt-3 flex flex-col gap-2">
				{#each requests as request (request.did)}
					<li
						class="flex flex-wrap items-center gap-x-3 gap-y-1"
						data-testid="access-request"
						data-did={request.did}
					>
						<span class="text-heading" data-testid="access-request-name"
							>{request.name ?? 'No name given'}</span
						>
						<span
							class="font-mono text-sm text-heading"
							title={request.did}
							data-testid="access-request-code">{request.code}</span
						>
						<button
							class="rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading"
							onclick={() => letIn(request.did)}
							data-testid="access-let-in"
						>
							Let in
						</button>
						<button
							class="px-2 py-1 text-sm text-link underline"
							onclick={() => session.dismiss(request.did)}
							data-testid="access-dismiss"
						>
							Dismiss
						</button>
						{#if letInFailed === request.did}
							<span class="text-sm text-alert" role="alert">That did not work. Try again.</span>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if access === 'locked'}
		<main class="mt-3 rounded-xl border border-border bg-surface p-6" data-testid="locked">
			<p class="text-heading">This project is private, and this browser holds no key for it.</p>
			<p class="mt-1 text-sm">
				Everything in it is sealed: only its members read and write. What reaches this browser stays
				ciphertext. Whoever created it can let you in.
			</p>
			{#if moved}
				<p class="mt-4 text-sm" data-testid="cannot-ask-moved">
					Its creator has closed it, so there is nobody to ask.
				</p>
			{:else if session.canAsk}
				{#if asking.asking}
					<p class="mt-4 text-heading" data-testid="asked" data-creator-here={asking.creatorHere}>
						{asking.creatorHere
							? 'Asked. The creator has the project open and sees your request.'
							: 'Asked. The creator does not have the project open right now; your request reaches them as soon as they do.'}
					</p>
					<p class="mt-1 text-sm">
						Keep this page open until they let you in: a request is not stored anywhere. Once they
						have, the key is in the project, and your passkey opens it here whenever you come back.
					</p>
				{:else}
					<button
						class="mt-4 rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading"
						onclick={ask}
						data-testid="ask-access"
					>
						Ask to be let in
					</button>
					<p class="mt-1 text-sm">
						The creator sees your name{session.me.name ? ` (${session.me.name})` : ''} and the code below.
					</p>
				{/if}
				<p class="mt-3 text-sm">
					Your code:
					<span
						class="font-mono text-heading"
						title={session.me.did ?? ''}
						data-testid="access-code">{session.code}</span
					>. Tell it to the creator over another channel, so that they know the request is yours.
				</p>
				{#if askFailed}
					<p class="mt-2 text-sm text-alert" role="alert">
						The request could not be made. Try again.
					</p>
				{/if}
			{:else}
				<p class="mt-4 text-sm" data-testid="cannot-ask">
					To ask to be let in, start pad with a passkey that has PRF. A private project hands its
					key only to a passkey that can open it again.
				</p>
			{/if}
		</main>
	{:else}
		<nav class="flex flex-wrap items-center gap-2" aria-label="Sheets">
			{#each sheets as sheet (sheet.id)}
				{#if renaming === sheet.id}
					<input
						class="rounded-md border border-border bg-surface px-3 py-1 text-sm text-heading"
						bind:this={titleInput}
						bind:value={draft}
						maxlength="80"
						aria-label="Title of this sheet"
						onblur={finishRenaming}
						onkeydown={(event) => {
							if (event.key === 'Enter') finishRenaming();
							if (event.key === 'Escape') renaming = null;
						}}
						data-testid="sheet-title-input"
					/>
				{:else}
					<button
						class={sheet.id === activeId
							? 'rounded-md border border-heading bg-surface px-3 py-1 text-sm font-semibold text-heading'
							: 'rounded-md border border-border px-3 py-1 text-sm text-text'}
						aria-current={sheet.id === activeId ? 'page' : undefined}
						onclick={() => choose(sheet.id)}
						ondblclick={() => {
							if (!moved) void startRenaming(sheet);
						}}
						data-testid="sheet-tab"
						data-sheet={sheet.id}
					>
						{sheet.title || 'Untitled'}
					</button>
				{/if}
			{/each}
			{#if !moved}
				<button
					class="rounded-md border border-dashed border-border px-3 py-1 text-sm text-heading"
					onclick={addSheet}
					data-testid="add-sheet"
				>
					+ Sheet
				</button>
			{/if}
			{#if active && renaming !== active.id}
				{#if !moved}
					<button
						class="px-2 py-1 text-sm text-link underline"
						onclick={() =>
							startRenaming({ id: active.id, title: project.sheets.titleOf(active.id) })}
						data-testid="rename-sheet"
					>
						Rename
					</button>
				{/if}
				<button
					class="px-2 py-1 text-sm text-link underline"
					aria-pressed={inHistory}
					onclick={() => (inHistory = !inHistory)}
					data-testid="history-open"
				>
					Versions
				</button>
				{#if !inHistory}
					<button
						class="px-2 py-1 text-sm text-link underline"
						aria-pressed={showColours}
						title="Each author's text in their colour. Only text written with a passkey has one."
						onclick={toggleColours}
						data-testid="colours-toggle"
					>
						{showColours ? 'Colours on' : 'Colours off'}
					</button>
				{/if}
			{/if}
		</nav>

		<main class="mt-3 rounded-xl border border-border bg-surface">
			{#if active && inHistory}
				{#key active.id}
					<History
						{project}
						sheet={active.id}
						{changes}
						readOnly={moved !== null}
						onClose={() => (inHistory = false)}
					/>
				{/key}
			{:else if active}
				{#key `${active.id}${moved ? ':moved' : ''}`}
					<Editor
						readOnly={moved !== null}
						text={active.text}
						{onRefused}
						colours={coloursOfActive}
						names={() => (active ? project.namesOn(active.id) : new Map())}
						{showColours}
						{changes}
						view={sheetView}
						onView={showAs}
					/>
				{/key}
			{:else}
				<div class="p-6" data-testid="no-sheets">
					<p class="text-heading">Nothing has arrived for this project yet.</p>
					<p class="mt-1 text-sm">
						If others have written here, their sheets appear as soon as this browser reaches them or
						the relay. If the project is new, add the first sheet.
					</p>
				</div>
			{/if}
		</main>

		{#if refused}
			<p class="mt-2 text-sm text-alert" role="alert" data-testid="too-much">
				That was too much at once and was not added. Paste it in smaller parts.
			</p>
		{/if}
	{/if}
</div>
