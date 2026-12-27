import { markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { yCollab } from 'y-codemirror.next';
import * as Y from 'yjs';
import { colourRanges } from '$lib/project/colour-ranges.js';
import {
	editLink,
	formatsAt,
	setHeading,
	toggleInline,
	toggleList,
	toggleQuote
} from './commands.js';

/**
 * A state from a text with its selection written into it: `‹` and `›` around
 * a selection, `¦` for a cursor.
 *
 * @param {string} marked
 */
function stateOf(marked) {
	const cursor = marked.indexOf('¦');
	const from = cursor === -1 ? marked.indexOf('‹') : cursor;
	const to = cursor === -1 ? marked.indexOf('›') - 1 : cursor;
	return EditorState.create({
		doc: marked.replace(/[‹›¦]/gu, ''),
		selection: EditorSelection.single(from, to),
		extensions: [markdownLanguage]
	});
}

/** @param {EditorState} state */
function marked(state) {
	const { from, to } = state.selection.main;
	const text = state.doc.toString();
	if (from === to) return `${text.slice(0, from)}¦${text.slice(from)}`;
	return `${text.slice(0, from)}‹${text.slice(from, to)}›${text.slice(to)}`;
}

/** @typedef {(state: EditorState) => import('@codemirror/state').TransactionSpec | null} Command */

/**
 * @param {string} before
 * @param {Command} command
 */
function run(before, command) {
	const state = stateOf(before);
	const change = command(state);
	return marked(change ? state.update(change).state : state);
}

/** @type {Command} */
const bold = (state) => toggleInline(state, 'bold');
/** @type {Command} */
const italic = (state) => toggleInline(state, 'italic');
/** @type {Command} */
const code = (state) => toggleInline(state, 'code');

describe('bold, italic and code', () => {
	it.each([
		['a selection', 'one ‹two› three', 'one **‹two›** three'],
		['spaces at its ends stay outside', 'one‹ two ›three', 'one‹ **two** ›three'],
		['the word the cursor is in', 'one tw¦o three', 'one **tw¦o** three'],
		['nothing to format: a pair to write in', 'one ¦', 'one **¦**'],
		['the pair again: gone', 'one **¦**', 'one ¦'],
		['bold already: off', 'one **‹two›** three', 'one ‹two› three'],
		['bold already, signs selected too: off', 'one ‹**two**› three', 'one ‹two› three'],
		['the cursor in bold: off', 'one **tw¦o** three', 'one tw¦o three'],
		['a part that is bold already', '‹one **two** three›', '**‹one two three›**'],
		['two lines, each its own', '‹one\ntwo›', '**‹one**\n**two›**'],
		['a list keeps its signs', '‹- one\n- [ ] two›', '‹- **one**\n- [ ] **two›**'],
		['two bold lines: both off', '‹**one**\n**two**›', '‹one\ntwo›'],
		['an empty line between', '‹one\n\ntwo›', '**‹one**\n\n**two›**']
	])('bold: %s', (_, before, after) => {
		expect(run(before, bold)).toBe(after);
	});

	it('a selection that begins inside bold grows over it', () => {
		expect(run('**one t‹wo** three›', bold)).toBe('**one t‹wo three›**');
		expect(run('‹one **tw›o**', bold)).toBe('**‹one tw›o**');
	});

	it('italic and code have their own signs', () => {
		expect(run('one ‹two›', italic)).toBe('one *‹two›*');
		expect(run('one ‹two›', code)).toBe('one `‹two›`');
		expect(run('one `t¦wo`', code)).toBe('one t¦wo');
	});

	it('italic in bold, and off again, leaves the bold', () => {
		expect(run('**‹two›**', italic)).toBe('***‹two›***');
		expect(run('***‹two›***', italic)).toBe('**‹two›**');
		// Between two bold signs stand no two italic ones.
		expect(run('**¦**', italic)).toBe('***¦***');
	});

	it('a selection of nothing but spaces changes nothing', () => {
		expect(run('one‹  ›two', bold)).toBe('one‹  ›two');
	});
});

describe('headings', () => {
	it.each([
		['text', 2, 'on¦e', '## on¦e'],
		['another level', 1, '### on¦e', '# on¦e'],
		['back to text', 0, '## on¦e', 'on¦e'],
		['the level it has', 2, '## on¦e', '## on¦e'],
		['an empty line', 1, '¦', '# ¦'],
		['an item of a list stops being one', 1, '- [ ] on¦e', '# on¦e'],
		['in a quote', 1, '> on¦e', '> # on¦e'],
		['several lines', 1, '‹one\n\ntwo›', '# ‹one\n\n# two›']
	])('%s', (_, level, before, after) => {
		expect(run(before, (state) => setHeading(state, level))).toBe(after);
	});
});

describe('lists and quotes', () => {
	/** @type {[string, import('./commands.js').List, string, string][]} */
	const cases = [
		['bullets', 'bullet', '‹one\ntwo›', '- ‹one\n- two›'],
		['bullets off', 'bullet', '‹- one\n- two›', '‹one\ntwo›'],
		['numbers', 'ordered', '‹one\ntwo›', '1. ‹one\n2. two›'],
		['numbers go on from the line above', 'ordered', '3. one\ntw¦o', '3. one\n4. tw¦o'],
		['bullets become numbers', 'ordered', '- on¦e', '1. on¦e'],
		['numbers become bullets', 'bullet', '7. on¦e', '- on¦e'],
		['a bullet becomes a task', 'task', '- on¦e', '- [ ] on¦e'],
		['a done task becomes a bullet', 'bullet', '- [x] on¦e', '- on¦e'],
		['tasks off', 'task', '- [x] on¦e', 'on¦e'],
		['a heading becomes an item', 'bullet', '## on¦e', '- on¦e'],
		['an empty line', 'task', '¦', '- [ ] ¦'],
		['indented', 'bullet', '  on¦e', '  - on¦e'],
		['some are already', 'bullet', '‹- one\ntwo›', '‹- one\n- two›']
	];
	it.each(cases)('%s', (_, kind, before, after) => {
		expect(run(before, (state) => toggleList(state, kind))).toBe(after);
	});

	it('quotes, and takes one level off', () => {
		expect(run('‹one\ntwo›', toggleQuote)).toBe('> ‹one\n> two›');
		expect(run('> on¦e', toggleQuote)).toBe('on¦e');
		expect(run('> > on¦e', toggleQuote)).toBe('> on¦e');
	});
});

describe('links', () => {
	it('makes the selection a link and selects the address to be written', () => {
		expect(run('see ‹this›.', editLink)).toBe('see [this](‹https://›).');
	});
	it('starts one with nothing selected', () => {
		expect(run('see ¦', editLink)).toBe('see [‹text›](https://)');
	});
	it('selects the address of the link it is in', () => {
		expect(run('[th¦is](https://example.org)', editLink)).toBe('[this](‹https://example.org›)');
	});
});

describe('what the toolbar shows as on', () => {
	it.each([
		['plain ¦', {}],
		['**b¦old**', { bold: true }],
		['**bold**¦', {}],
		['***bo¦th***', { bold: true, italic: true }],
		['`co¦de`', { code: true }],
		['## he¦ad', { heading: 2 }],
		['- on¦e', { list: 'bullet' }],
		['2. on¦e', { list: 'ordered' }],
		['- [x] on¦e', { list: 'task' }],
		['> on¦e', { quote: true }],
		['[th¦is](https://example.org)', { link: true }]
	])('%s', (text, on) => {
		expect(formatsAt(stateOf(text))).toEqual({
			bold: false,
			italic: false,
			strike: false,
			code: false,
			link: false,
			quote: false,
			heading: 0,
			list: null,
			...on
		});
	});
});

describe("somebody else's text", () => {
	it('stays theirs when it is formatted: only the signs are new', () => {
		const alice = new Y.Doc();
		alice.getText('text').insert(0, 'one two\nthree');
		const bob = new Y.Doc();
		Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
		const text = bob.getText('text');
		const view = new EditorView({
			state: EditorState.create({
				doc: text.toString(),
				selection: EditorSelection.single(4, 13),
				extensions: [markdownLanguage, yCollab(text, null)]
			})
		});
		for (const command of [
			bold,
			(/** @type {EditorState} */ state) => toggleList(state, 'ordered'),
			(/** @type {EditorState} */ state) => toggleList(state, 'task'),
			toggleQuote
		]) {
			const change = command(view.state);
			if (change) view.dispatch(change);
		}
		expect(text.toString()).toBe('> - [ ] one **two**\n> - [ ] **three**');

		const owner = new Map([
			[alice.clientID, 'did:key:alice'],
			[bob.clientID, 'did:key:bob']
		]);
		const hers = colourRanges(text, (client) => owner.get(client), {
			client: bob.clientID,
			did: 'did:key:bob'
		})
			.filter(({ did }) => did === 'did:key:alice')
			.map(({ from, to }) => text.toString().slice(from, to));
		expect(hers.join('|')).toBe('one |two|\n|three');
		view.destroy();
	});
});
