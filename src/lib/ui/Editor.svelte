<script>
	/**
	 * The text of one sheet.
	 *
	 * CodeMirror, bound to the sheet's Yjs text. Typing changes the Yjs text at
	 * once; a change that came from the log changes the editor. There is no
	 * awareness channel: nothing but log entries travels.
	 *
	 * The text is Markdown, and `view` says how it is shown: formatted while it
	 * is written, or as it stands. Both views are of the same characters, so each
	 * reader chooses for themselves and nothing in the text or the log changes.
	 *
	 * Each author's text has a background of their colour, when `showColours`
	 * says so (decided for milestone 3: on unless switched off). The colours
	 * are decorations only: they change nothing in the text or the log.
	 */
	import { onMount } from 'svelte';
	import {
		deleteMarkupBackward,
		insertNewlineContinueMarkupCommand,
		markdownLanguage,
		pasteURLAsLink
	} from '@codemirror/lang-markdown';
	import { syntaxTree } from '@codemirror/language';
	import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state';
	import { Decoration, EditorView, keymap, placeholder } from '@codemirror/view';
	import { defaultKeymap } from '@codemirror/commands';
	import { yCollab, ySyncAnnotation, yUndoManagerKeymap } from 'y-codemirror.next';
	import { MAX_INSERT_CHARS } from '$lib/project/entry.js';
	import { authorHue, keyKind, shortDid } from '$lib/identity/author.js';
	import {
		NO_FORMATS,
		editLink,
		formatsAt,
		setHeading,
		toggleInline,
		toggleList,
		toggleQuote
	} from '$lib/editor/commands.js';
	import { livePreview } from '$lib/editor/live-preview.js';
	import EditorToolbar from './EditorToolbar.svelte';

	/**
	 * @type {{
	 *   text: import('yjs').Text,
	 *   onRefused?: () => void,
	 *   colours?: () => import('$lib/project/colour-ranges.js').ColourRange[],
	 *   names?: () => Map<string, string>,
	 *   showColours?: boolean,
	 *   changes?: number,
	 *   readOnly?: boolean,
	 *   view?: 'live' | 'markdown',
	 *   onView?: (view: 'live' | 'markdown') => void
	 * }}
	 */
	let {
		text,
		onRefused,
		colours = () => [],
		names = () => new Map(),
		showColours = false,
		changes = 0,
		readOnly = false,
		view = 'live',
		onView = () => {}
	} = $props();

	/** @type {HTMLDivElement} */
	let host;

	const theme = EditorView.theme({
		'&': { color: 'var(--heading)', backgroundColor: 'transparent', fontSize: '1rem' },
		'&.cm-focused': { outline: 'none' },
		'.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6' },
		'.cm-content': { padding: '1rem 0', minHeight: '55vh', caretColor: 'var(--coral)' },
		'.cm-line': { padding: '0 1.25rem' },
		'.cm-cursor': { borderLeftColor: 'var(--coral)' },
		'.cm-placeholder': { color: 'var(--faint)' }
	});

	// One entry carries a bounded number of bytes, so one change may only be so
	// large. What came from the log already fitted and is never refused.
	const notTooMuchAtOnce = EditorState.transactionFilter.of((transaction) => {
		if (!transaction.docChanged || transaction.annotation(ySyncAnnotation)) return transaction;
		let inserted = 0;
		transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, added) => {
			inserted += added.length;
		});
		if (inserted <= MAX_INSERT_CHARS) return transaction;
		onRefused?.();
		return [];
	});

	/** Replaces the colours at once; between two, they move with the text. */
	/** @type {import('@codemirror/state').StateEffectType<import('@codemirror/view').DecorationSet>} */
	const setColours = StateEffect.define();
	const colourField = StateField.define({
		create: () => Decoration.none,
		update(decorations, transaction) {
			let next = decorations.map(transaction.changes);
			for (const effect of transaction.effects) {
				if (effect.is(setColours)) next = effect.value;
			}
			return next;
		},
		provide: (field) => EditorView.decorations.from(field)
	});

	/** @type {EditorView | null} */
	let editor = null;
	let frame = 0;

	/**
	 * Read the colours again, once per frame at most, and never inside an
	 * update of the editor: Yjs reports a change while the editor applies it.
	 */
	function recolour() {
		if (frame || !editor) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!editor) return;
			const length = editor.state.doc.length;
			const known = showColours ? names() : new Map();
			const marks = [];
			for (const { from, to, did } of showColours ? colours() : []) {
				if (to > length) break;
				const name = known.get(did);
				marks.push(
					Decoration.mark({
						class: 'author-mark',
						attributes: {
							style: `--author-hue: ${authorHue(did)}`,
							title: `${name ? `“${name}” ` : ''}${shortDid(did)}: written with this ${keyKind(did)}`,
							'data-author': did
						}
					}).range(from, to)
				);
			}
			editor.dispatch({ effects: setColours.of(Decoration.set(marks)) });
		});
	}

	// Every change of the project counts: new text, and a signer that has
	// just been read and gives text its colour.
	$effect(() => {
		void changes;
		void showColours;
		recolour();
	});

	/** What the cursor stands in: what the toolbar shows as on. */
	let formats = $state.raw(NO_FORMATS);

	/**
	 * @typedef {(state: EditorState) => import('@codemirror/state').TransactionSpec | null} Command
	 */

	/**
	 * A command that changes the signs around the selection.
	 *
	 * @param {Command} command
	 * @returns {(target: EditorView) => boolean}
	 */
	const formatting = (command) => (target) => {
		if (target.state.readOnly) return false;
		const change = command(target.state);
		if (change) target.dispatch({ ...change, scrollIntoView: true, userEvent: 'input.format' });
		target.focus();
		return true;
	};

	const actions = {
		bold: formatting((state) => toggleInline(state, 'bold')),
		italic: formatting((state) => toggleInline(state, 'italic')),
		code: formatting((state) => toggleInline(state, 'code')),
		link: formatting(editLink),
		bullet: formatting((state) => toggleList(state, 'bullet')),
		ordered: formatting((state) => toggleList(state, 'ordered')),
		task: formatting((state) => toggleList(state, 'task')),
		quote: formatting(toggleQuote)
	};

	const markdown = [
		markdownLanguage,
		pasteURLAsLink,
		// Before the default keys: ⌘I would select, Enter would only break the line.
		keymap.of([
			{ key: 'Mod-b', run: actions.bold },
			{ key: 'Mod-i', run: actions.italic },
			{ key: 'Mod-e', run: actions.code },
			{ key: 'Mod-k', run: actions.link },
			// Enter on an empty item ends the list, as in a word processor.
			{ key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
			{ key: 'Backspace', run: deleteMarkupBackward }
		])
	];

	const shown = new Compartment();
	const extensionFor = (/** @type {'live' | 'markdown'} */ chosen) =>
		chosen === 'live' ? livePreview() : [];

	$effect(() => {
		const effects = shown.reconfigure(extensionFor(view));
		editor?.dispatch({ effects });
	});

	onMount(() => {
		editor = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: text.toString(),
				extensions: [
					markdown,
					shown.of(extensionFor(view)),
					keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
					EditorView.lineWrapping,
					placeholder('Write here.'),
					notTooMuchAtOnce,
					// A project that moved is read, not written (milestone 4, step 3).
					EditorState.readOnly.of(readOnly),
					EditorView.editable.of(!readOnly),
					yCollab(text, null),
					EditorView.updateListener.of((update) => {
						if (
							update.docChanged ||
							update.selectionSet ||
							syntaxTree(update.startState) !== syntaxTree(update.state)
						) {
							formats = formatsAt(update.state);
						}
					}),
					colourField,
					EditorView.contentAttributes.of({
						'aria-label': 'Text of this sheet',
						'data-testid': 'sheet-text'
					}),
					theme
				]
			})
		});

		recolour();

		return () => {
			cancelAnimationFrame(frame);
			frame = 0;
			editor?.destroy();
			editor = null;
		};
	});
</script>

<EditorToolbar
	{formats}
	{view}
	{readOnly}
	{onView}
	onAction={(action) => editor && actions[action](editor)}
	onHeading={(level) => editor && formatting((state) => setHeading(state, level))(editor)}
/>
<div bind:this={host}></div>
