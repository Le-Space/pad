<script>
	/**
	 * The text of one sheet.
	 *
	 * CodeMirror as a plain text field, bound to the sheet's Yjs text. Typing
	 * changes the Yjs text at once; a change that came from the log changes the
	 * editor. There is no awareness channel: nothing but log entries travels.
	 */
	import { onMount } from 'svelte';
	import { EditorState } from '@codemirror/state';
	import { EditorView, keymap, placeholder } from '@codemirror/view';
	import { defaultKeymap } from '@codemirror/commands';
	import { yCollab, ySyncAnnotation, yUndoManagerKeymap } from 'y-codemirror.next';
	import { MAX_INSERT_CHARS } from '$lib/project/entry.js';

	/** @type {{ text: import('yjs').Text, onRefused?: () => void }} */
	let { text, onRefused } = $props();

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

	onMount(() => {
		const view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: text.toString(),
				extensions: [
					keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
					EditorView.lineWrapping,
					placeholder('Write here.'),
					notTooMuchAtOnce,
					yCollab(text, null),
					EditorView.contentAttributes.of({
						'aria-label': 'Text of this sheet',
						'data-testid': 'sheet-text'
					}),
					theme
				]
			})
		});

		return () => view.destroy();
	});
</script>

<div bind:this={host}></div>
