import { markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { livePreview } from './live-preview.js';

/** @type {EditorView[]} */
const views = [];
afterEach(() => {
	for (const view of views.splice(0)) {
		view.dom.parentElement?.remove();
		view.destroy();
	}
});

/**
 * @param {string} doc
 * @param {{ readOnly?: boolean }} [options]
 */
function show(doc, { readOnly = false } = {}) {
	const parent = document.body.appendChild(document.createElement('div'));
	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc,
			extensions: [
				markdownLanguage,
				livePreview(),
				EditorState.readOnly.of(readOnly),
				EditorView.editable.of(!readOnly)
			]
		})
	});
	views.push(view);
	return view;
}

/**
 * The lines as they read on screen. A box is `[ ]` or `[x]`.
 *
 * @param {EditorView} view
 */
function seen(view) {
	return [...view.contentDOM.querySelectorAll('.cm-line')].map((line) => {
		const copy = /** @type {HTMLElement} */ (line.cloneNode(true));
		for (const box of copy.querySelectorAll('input')) {
			box.replaceWith(box.checked ? '[x]' : '[ ]');
		}
		return copy.textContent;
	});
}

/**
 * Put the cursor somewhere, with the editor in focus.
 *
 * @param {EditorView} view
 * @param {number} anchor
 * @param {number} [head]
 */
async function select(view, anchor, head = anchor) {
	view.focus();
	view.dispatch({ selection: EditorSelection.single(anchor, head) });
	// CodeMirror tells its extensions about the focus a moment later.
	await expect.poll(() => view.dom.classList.contains('cm-focused')).toBe(true);
}

/** @param {EditorView} view */
const box = (view) => /** @type {HTMLInputElement} */ (view.contentDOM.querySelector('input'));

describe('the live preview', () => {
	it('hides the signs and formats the words', () => {
		const view = show(
			'# Head\nSome **bold**, *it*, ~~old~~ and `code`.\n> said\n- one\n1. first\n\\*no\\*'
		);
		expect(seen(view)).toEqual([
			'Head',
			'Some bold, it, old and code.',
			'said',
			'•one',
			'1.first',
			'*no*'
		]);
		const text = (/** @type {string} */ name) =>
			view.contentDOM.querySelector(`.${name}`)?.textContent;
		expect(text('md-h1')).toBe('Head');
		expect(text('md-strong')).toBe('bold');
		expect(text('md-em')).toBe('it');
		expect(text('md-strike')).toBe('old');
		expect(text('md-code')).toBe('code');
		expect(text('md-quote')).toBe('said');
	});

	it('never changes the text', async () => {
		const doc = '# Head\n**bold** [x](https://example.org)\n- [ ] do\n---\n';
		const view = show(doc);
		await select(view, 3);
		await select(view, doc.length);
		expect(view.state.doc.toString()).toBe(doc);
	});

	it('shows the signs of the line the cursor is on, and of no other', async () => {
		const view = show('# Head\n**bold**\n**more**');
		await select(view, 9);
		await expect.poll(() => seen(view)).toEqual(['Head', '**bold**', 'more']);
		await select(view, 0);
		await expect.poll(() => seen(view)).toEqual(['# Head', 'bold', 'more']);
		await select(view, 9, 18);
		await expect.poll(() => seen(view)).toEqual(['Head', '**bold**', '**more**']);
	});

	it('shows none while the editor is not in focus', async () => {
		const view = show('# Head');
		await select(view, 2);
		await expect.poll(() => seen(view)).toEqual(['# Head']);
		view.contentDOM.blur();
		await expect.poll(() => seen(view)).toEqual(['Head']);
	});

	it('opens no line while the mouse button is down', async () => {
		const view = show('one\n**bold**');
		await select(view, 0);
		view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
		view.dispatch({ selection: EditorSelection.single(6) });
		expect(seen(view)).toEqual(['one', 'bold']);
		window.dispatchEvent(new MouseEvent('mouseup'));
		expect(seen(view)).toEqual(['one', '**bold**']);
	});

	it('leaves alone what is no formatting', () => {
		const lines = [
			'5 * 3 * 2',
			'snake_case_name',
			'[brackets]',
			'#tag',
			'![a](https://example.org/a.png)'
		];
		expect(seen(show(lines.join('\n\n'))).filter(Boolean)).toEqual(lines);
	});

	it('keeps the sign of a heading that has no words yet', () => {
		expect(seen(show('# \n\ntext'))[0]).toBe('# ');
	});

	it('draws a rule and keeps the lines of code as written', () => {
		const view = show('---\n\n```js\nconst a = "**b**";\n```');
		expect(seen(view)).toEqual(['', '', '```js', 'const a = "**b**";', '```']);
		expect(view.contentDOM.querySelectorAll('.md-rule')).toHaveLength(1);
		expect(view.contentDOM.querySelectorAll('.md-codeblock')).toHaveLength(3);
	});

	it('formats what arrives from elsewhere without opening its line', async () => {
		const view = show('one\n');
		await select(view, 0);
		view.dispatch({ changes: { from: 4, insert: '**two**' } });
		await expect.poll(() => seen(view)).toEqual(['one', 'two']);
	});
});

describe('tasks', () => {
	it('a click ticks the box in the text, and the cursor stays', async () => {
		const view = show('here\n- [ ] do\n  - [x] done');
		await select(view, 2);
		expect(seen(view)).toEqual(['here', '[ ]do', '  [x]done']);
		expect(box(view).getAttribute('aria-label')).toBe('do');
		box(view).click();
		expect(view.state.doc.toString()).toBe('here\n- [x] do\n  - [x] done');
		expect(box(view).checked).toBe(true);
		expect(view.state.selection.main.head).toBe(2);
		box(view).click();
		expect(view.state.doc.toString()).toBe('here\n- [ ] do\n  - [x] done');
		expect(box(view).checked).toBe(false);
	});

	it('finds the box of an item in an item', () => {
		const view = show('> - 1. [ ] do');
		box(view).click();
		expect(view.state.doc.toString()).toBe('> - 1. [x] do');
	});

	it('leaves a box on the line below its sign as written', () => {
		const view = show('-\n  [ ] do\n\n**on**');
		expect(seen(view)).toEqual(['•', '  [ ] do', '', 'on']);
	});

	it('a sheet that is only read has boxes nobody can tick', () => {
		const view = show('- [ ] do', { readOnly: true });
		expect(box(view).disabled).toBe(true);
		box(view).click();
		expect(view.state.doc.toString()).toBe('- [ ] do');
	});
});

describe('links', () => {
	/** @param {EditorView} view */
	const opens = (view) => [...view.contentDOM.querySelectorAll('a')].map((a) => a.href);

	it('shows the words, and an arrow that says where it leads', () => {
		const view = show('See [the bank](https://example.org/x "title") now');
		expect(seen(view)).toEqual(['See the bank↗\uFE0E now']);
		const arrow = /** @type {HTMLAnchorElement} */ (view.contentDOM.querySelector('a'));
		expect(arrow.href).toBe('https://example.org/x');
		expect(arrow.title).toBe('Open https://example.org/x');
		expect(arrow.rel).toBe('noopener noreferrer');
		expect(arrow.target).toBe('_blank');
	});

	it('knows an address without signs around it', () => {
		expect(opens(show('https://example.org/a and <https://example.org/b>'))).toEqual([
			'https://example.org/a',
			'https://example.org/b'
		]);
	});

	it('opens nothing but pages and mail, and hides no address it does not open', () => {
		const doc = '[click](javascript:alert(1)) [me](data:text/html,x)';
		const view = show(doc);
		expect(opens(view)).toEqual([]);
		expect(seen(view)).toEqual([doc]);
	});

	it('turns no HTML in a sheet into HTML on the page', () => {
		const doc = '<img src=x onerror=alert(1)> <b>b</b>';
		const view = show(doc);
		expect(seen(view)).toEqual([doc]);
		expect(view.contentDOM.querySelector('img, b, script')).toBeNull();
	});
});
