// Anyone can write anything into an open project. Whatever it is, the preview
// shows it and goes on, and no button loses a letter of it.
import { markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState, findClusterBreak } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import {
	editLink,
	formatsAt,
	setHeading,
	toggleInline,
	toggleList,
	toggleQuote
} from './commands.js';
import { livePreview } from './live-preview.js';

const PIECES = [
	...['#', '## ', '- ', '* ', '+ ', '1. ', '12) ', '> ', '>', '[ ] ', '[x] ', '[ ]', '[X]'],
	...['**', '*', '_', '__', '~~', '~', '`', '``', '```', '```js\n', '    ', '  ', '\t', ' '],
	...['[', ']', '(', ')', '](', '<', '>', '!', '![', '\\', '|', '|-|-|', '---', '===', '&amp;'],
	...['https://example.org/a', 'www.example.org', 'a@example.org', 'javascript:x', '<b>', '"t"'],
	...['\n', '\n', '\n', '\n\n', 'one', 'two', 'three', 'é', '🙂', '\u200d', 'ا', '\u00a0']
];

/** The same numbers on every run, so that a failure can be looked at. */
function dice(/** @type {number} */ seed) {
	let state = seed;
	return (/** @type {number} */ sides) => {
		state = (Math.imul(state, 1103515245) + 12345) >>> 0;
		return Math.floor((state / 2 ** 32) * sides);
	};
}

/**
 * A place a cursor can stand: never inside a character of two units.
 *
 * @param {(sides: number) => number} roll
 * @param {string} text
 */
const anyPlace = (roll, text) => {
	const at = roll(text.length + 1);
	return at === 0 ? 0 : findClusterBreak(text, findClusterBreak(text, at, false), true);
};

/** @param {(sides: number) => number} roll */
const anyText = (roll) =>
	Array.from({ length: 1 + roll(40) }, () => PIECES[roll(PIECES.length)]).join('');

/**
 * What is left when every sign is gone: the letters, in order. Without the x,
 * which is a letter in a word and a sign in a box.
 */
const letters = (/** @type {string} */ text) => (text.match(/[^\P{L}xX]|🙂/gu) ?? []).join('');

describe('any text at all', () => {
	it('is shown, with the cursor anywhere, and stays what it is', () => {
		const roll = dice(1);
		const parent = document.body.appendChild(document.createElement('div'));
		for (let i = 0; i < 1500; i += 1) {
			const doc = anyText(roll);
			/** @type {unknown[]} */
			const thrown = [];
			const view = new EditorView({
				parent,
				state: EditorState.create({
					doc,
					extensions: [
						markdownLanguage,
						livePreview(),
						EditorView.exceptionSink.of((error) => thrown.push(error))
					]
				})
			});
			view.focus();
			for (let j = 0; j < 3; j += 1) {
				const anchor = roll(view.state.doc.length + 1);
				const head = roll(2) ? anchor : roll(view.state.doc.length + 1);
				view.dispatch({ selection: EditorSelection.single(anchor, head) });
			}
			expect(thrown, JSON.stringify(doc)).toEqual([]);
			expect(view.state.doc.toString()).toBe(doc);
			for (const { href } of view.contentDOM.querySelectorAll('a')) {
				expect(href, JSON.stringify(doc)).toMatch(/^(?:https?|mailto):/u);
			}
			view.destroy();
		}
		parent.remove();
	});

	it('keeps its letters under every button', () => {
		const roll = dice(2);
		/** @type {((state: EditorState) => import('@codemirror/state').TransactionSpec | null)[]} */
		const commands = [
			.../** @type {const} */ (['bold', 'italic', 'strike', 'code']).map(
				(kind) => (/** @type {EditorState} */ state) => toggleInline(state, kind)
			),
			.../** @type {const} */ (['bullet', 'ordered', 'task']).map(
				(kind) => (/** @type {EditorState} */ state) => toggleList(state, kind)
			),
			...[0, 1, 3].map((level) => (/** @type {EditorState} */ state) => setHeading(state, level)),
			toggleQuote
		];
		for (let i = 0; i < 3000; i += 1) {
			let state = EditorState.create({ doc: anyText(roll), extensions: [markdownLanguage] });
			for (let j = 0; j < 4; j += 1) {
				const before = state.doc.toString();
				state = state.update({
					selection: EditorSelection.single(anyPlace(roll, before), anyPlace(roll, before))
				}).state;
				const which = roll(commands.length);
				const change = commands[which](state);
				if (change) state = state.update(change).state;
				expect(letters(state.doc.toString()), `${which} on ${JSON.stringify(before)}`).toBe(
					letters(before)
				);
				formatsAt(state);
			}
			editLink(state);
		}
	});
});
