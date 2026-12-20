<script>
	/**
	 * The text of one sheet.
	 *
	 * CodeMirror as a plain text field, bound to the sheet's Yjs text. Typing
	 * changes the Yjs text at once; a change that came from the log changes the
	 * editor. There is no awareness channel: nothing but log entries travels.
	 *
	 * Each author's text has a background of their colour, when `showColours`
	 * says so (decided for milestone 3: on unless switched off). The colours
	 * are decorations only: they change nothing in the text or the log.
	 */
	import { onMount } from 'svelte';
	import { EditorState, StateEffect, StateField } from '@codemirror/state';
	import { Decoration, EditorView, keymap, placeholder } from '@codemirror/view';
	import { defaultKeymap } from '@codemirror/commands';
	import { yCollab, ySyncAnnotation, yUndoManagerKeymap } from 'y-codemirror.next';
	import { MAX_INSERT_CHARS } from '$lib/project/entry.js';
	import { authorHue, keyKind, shortDid } from '$lib/identity/author.js';

	/**
	 * @type {{
	 *   text: import('yjs').Text,
	 *   onRefused?: () => void,
	 *   colours?: () => import('$lib/project/colour-ranges.js').ColourRange[],
	 *   names?: () => Map<string, string>,
	 *   showColours?: boolean,
	 *   changes?: number,
	 *   readOnly?: boolean
	 * }}
	 */
	let {
		text,
		onRefused,
		colours = () => [],
		names = () => new Map(),
		showColours = false,
		changes = 0,
		readOnly = false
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
	let view = null;
	let frame = 0;

	/**
	 * Read the colours again, once per frame at most, and never inside an
	 * update of the editor: Yjs reports a change while the editor applies it.
	 */
	function recolour() {
		if (frame || !view) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!view) return;
			const length = view.state.doc.length;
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
			view.dispatch({ effects: setColours.of(Decoration.set(marks)) });
		});
	}

	// Every change of the project counts: new text, and a signer that has
	// just been read and gives text its colour.
	$effect(() => {
		void changes;
		void showColours;
		recolour();
	});

	onMount(() => {
		view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: text.toString(),
				extensions: [
					keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
					EditorView.lineWrapping,
					placeholder('Write here.'),
					notTooMuchAtOnce,
					// A project that moved is read, not written (milestone 4, step 3).
					EditorState.readOnly.of(readOnly),
					EditorView.editable.of(!readOnly),
					yCollab(text, null),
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
			view?.destroy();
			view = null;
		};
	});
</script>

<div bind:this={host}></div>
