<script>
	/**
	 * Formatting for people who do not write Markdown, and the switch between
	 * the two views. The buttons write the same signs a hand would.
	 */

	/** @typedef {import('$lib/editor/commands.js').Formats} Formats */
	/** @typedef {'bold' | 'italic' | 'code' | 'bullet' | 'ordered' | 'task' | 'quote' | 'link'} Action */

	/**
	 * @type {{
	 *   formats: Formats,
	 *   view: 'live' | 'markdown',
	 *   readOnly?: boolean,
	 *   onAction: (action: Action) => void,
	 *   onHeading: (level: number) => void,
	 *   onView: (view: 'live' | 'markdown') => void
	 * }}
	 */
	let { formats, view, readOnly = false, onAction, onHeading, onView } = $props();

	const mac = /Mac|iPhone|iPad/u.test(navigator.platform);
	const withKey = (/** @type {string} */ name, /** @type {string} */ key) =>
		`${name} (${mac ? '⌘' : 'Ctrl+'}${key})`;

	/** Paths on a 16 by 16 grid, drawn with the text's colour. */
	const LINES = 'M6.5 3.5h7M6.5 8h7M6.5 12.5h7';

	/** @type {{ action: Action, name: string, title: string, on: (formats: Formats) => boolean, path: string }[][]} */
	const groups = [
		[
			{
				action: 'bold',
				name: 'Bold',
				title: withKey('Bold', 'B'),
				on: (f) => f.bold,
				path: 'M4.5 8h4a2.4 2.4 0 0 0 0-5h-4v10h4.6a2.5 2.5 0 0 0 0-5'
			},
			{
				action: 'italic',
				name: 'Italic',
				title: withKey('Italic', 'I'),
				on: (f) => f.italic,
				path: 'M6.5 3h5M4.5 13h5M9.2 3 6.8 13'
			},
			{
				action: 'code',
				name: 'Code',
				title: withKey('Code', 'E'),
				on: (f) => f.code,
				path: 'M5.5 4 1.8 8l3.7 4M10.5 4l3.7 4-3.7 4'
			},
			{
				action: 'link',
				name: 'Link',
				title: withKey('Link', 'K'),
				on: (f) => f.link,
				path: 'M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.3-2.3A2.6 2.6 0 0 0 9 3.3l-.9.9M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.3 9A2.6 2.6 0 0 0 7 12.7l.9-.9'
			}
		],
		[
			{
				action: 'bullet',
				name: 'Bullet list',
				title: 'Bullet list',
				on: (f) => f.list === 'bullet',
				path: `${LINES}M2.9 3.5h.01M2.9 8h.01M2.9 12.5h.01`
			},
			{
				action: 'ordered',
				name: 'Numbered list',
				title: 'Numbered list',
				on: (f) => f.list === 'ordered',
				path: `${LINES}M2.2 2.6l1-.6v3.4M2 9h2L2.2 11.4h2`
			},
			{
				action: 'task',
				name: 'Task list',
				title: 'Task list',
				on: (f) => f.list === 'task',
				path: 'M2 3h10.5v10.5H2zM4.6 8.2l2 2 3.4-4'
			},
			{
				action: 'quote',
				name: 'Quote',
				title: 'Quote',
				on: (f) => f.quote,
				path: 'M2.5 3v10M6 4.5h7.5M6 8h7.5M6 11.5h4.5'
			}
		]
	];

	/** @type {{ view: 'live' | 'markdown', name: string, title: string }[]} */
	const views = [
		{
			view: 'live',
			name: 'Live preview',
			title: 'Formatted while you write. The signs show on the line you are on.'
		},
		{ view: 'markdown', name: 'Markdown', title: 'The text as it is stored, with every sign.' }
	];

	/** A press on a button leaves the cursor and the selection in the text. */
	const keepFocus = (/** @type {MouseEvent} */ event) => event.preventDefault();
</script>

<div
	class="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-t-xl border-b border-border bg-surface px-3 py-2"
>
	{#if !readOnly}
		<!-- On a phone the switch moves up beside the kind of line: two rows, not three. -->
		<div class="contents" role="group" aria-label="Formatting">
			<select
				class="h-8 rounded-md border border-border bg-surface px-2 text-sm text-heading"
				aria-label="Kind of line"
				value={String(formats.heading)}
				onchange={(event) => onHeading(Number(event.currentTarget.value))}
				data-testid="format-heading"
			>
				<option value="0">Text</option>
				<option value="1">Heading 1</option>
				<option value="2">Heading 2</option>
				<option value="3">Heading 3</option>
				{#if formats.heading > 3}
					<option value={String(formats.heading)}>Heading {formats.heading}</option>
				{/if}
			</select>
			<div class="order-2 flex w-full items-center gap-3 sm:order-none sm:w-auto">
				{#each groups as group, i (i)}
					<div class="flex items-center gap-0.5">
						{#each group as { action, name, title, on, path } (action)}
							<button
								class={on(formats)
									? 'grid h-8 w-8 place-items-center rounded-md bg-heading text-bg'
									: 'grid h-8 w-8 place-items-center rounded-md text-heading hover:bg-surface-2'}
								aria-label={name}
								aria-pressed={on(formats)}
								{title}
								onmousedown={keepFocus}
								onclick={() => onAction(action)}
								data-testid={`format-${action}`}
							>
								<svg
									viewBox="0 0 16 16"
									width="16"
									height="16"
									fill="none"
									stroke="currentColor"
									stroke-width={action === 'bold' ? 2.2 : 1.6}
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<path d={path} />
								</svg>
							</button>
						{/each}
					</div>
				{/each}
			</div>
		</div>
	{/if}
	<div
		class="order-1 ml-auto flex rounded-md border border-border p-0.5 sm:order-none"
		role="group"
		aria-label="How this sheet is shown"
	>
		{#each views as choice (choice.view)}
			<button
				class={choice.view === view
					? 'rounded bg-surface-2 px-2 py-1 text-sm font-semibold text-heading'
					: 'rounded px-2 py-1 text-sm text-text'}
				aria-pressed={choice.view === view}
				title={choice.title}
				onmousedown={keepFocus}
				onclick={() => onView(choice.view)}
				data-testid={`view-${choice.view}`}
			>
				{choice.name}
			</button>
		{/each}
	</div>
</div>
