/**
 * What the toolbar and the shortcuts do to a sheet's Markdown.
 *
 * Every command answers with a transaction, or null for nothing to do, and
 * changes the signs only. The words between them are never written again:
 * whoever makes somebody else's text bold must not become its author, neither
 * in the colours nor in the versions.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';

/** @typedef {import('@codemirror/state').EditorState} EditorState */
/** @typedef {import('@codemirror/state').TransactionSpec} TransactionSpec */
/** @typedef {ReturnType<typeof syntaxTree>['topNode']} SyntaxNode */
/** @typedef {{ from: number, to: number }} Span */
/** @typedef {'bold' | 'italic' | 'strike' | 'code'} Inline */
/** @typedef {'bullet' | 'ordered' | 'task'} List */
/**
 * What the cursor stands in.
 *
 * @typedef {{ bold: boolean, italic: boolean, strike: boolean, code: boolean, link: boolean,
 *   quote: boolean, heading: number, list: List | null }} Formats
 */

const INLINE = /** @type {Record<Inline, { node: string, sign: string }>} */ ({
	bold: { node: 'StrongEmphasis', sign: '**' },
	italic: { node: 'Emphasis', sign: '*' },
	strike: { node: 'Strikethrough', sign: '~~' },
	code: { node: 'InlineCode', sign: '`' }
});

/** @type {Formats} */
export const NO_FORMATS = {
	bold: false,
	italic: false,
	strike: false,
	code: false,
	link: false,
	quote: false,
	heading: 0,
	list: null
};

/**
 * What stands before the words of a line: quote signs, indent, a list's sign,
 * a task's box, a heading's signs.
 */
const PREFIX =
	/^((?:[ ]{0,3}>[ ]?)*)([ \t]*)(?:([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\](?:[ \t]+|$))?)?(?:(#{1,6})([ \t]+|$))?/u;

/** @param {string} text one line */
function prefixOf(text) {
	const found = /** @type {RegExpExecArray} */ (PREFIX.exec(text));
	const [all, quote, indent, marker = '', gap = '', box = '', hashes = '', after = ''] = found;
	const markerAt = quote.length + indent.length;
	const boxAt = markerAt + marker.length + gap.length;
	/** @type {List | null} */
	let list = null;
	if (box) list = 'task';
	else if (marker) list = /\d/u.test(marker) ? 'ordered' : 'bullet';
	return {
		quote,
		indent,
		marker,
		markerAt,
		list,
		boxAt,
		box,
		hashesAt: boxAt + box.length,
		hashes,
		after,
		wordsAt: all.length
	};
}

/**
 * @param {EditorState} state
 * @param {number} upTo
 */
const treeOf = (state, upTo) => ensureSyntaxTree(state, upTo, 100) ?? syntaxTree(state);

/**
 * The innermost node of a kind around a stretch, or around a cursor that
 * stands inside it: at its outer edge a cursor writes outside.
 *
 * @param {ReturnType<typeof syntaxTree>} tree
 * @param {string} name
 * @param {Span} span
 * @returns {SyntaxNode | null}
 */
function around(tree, name, { from, to }) {
	const within = (/** @type {SyntaxNode} */ node) =>
		from === to ? node.from < from && node.to > to : node.from <= from && node.to >= to;
	for (const side of /** @type {const} */ ([1, -1])) {
		for (
			let node = /** @type {SyntaxNode | null} */ (tree.resolveInner(from, side));
			node;
			node = node.parent
		) {
			if (node.name === name && within(node)) return node;
		}
	}
	return null;
}

/**
 * Asked at every step of the cursor, so it takes the tree as far as it has
 * been read and waits for no more of it.
 *
 * @param {EditorState} state
 * @returns {Formats}
 */
export function formatsAt(state) {
	const { main } = state.selection;
	const line = prefixOf(state.doc.lineAt(main.head).text);
	const tree = syntaxTree(state);
	const inside = (/** @type {string} */ name) => around(tree, name, main) !== null;
	return {
		bold: inside(INLINE.bold.node),
		italic: inside(INLINE.italic.node),
		strike: inside(INLINE.strike.node),
		code: inside(INLINE.code.node),
		link: inside('Link'),
		quote: line.quote !== '',
		heading: line.hashes.length,
		list: line.list
	};
}

/**
 * The words a selection covers, line by line: formatting inside a line does
 * not reach over its end, and signs beside a space are no signs.
 *
 * @param {EditorState} state
 * @param {Span} range
 * @returns {Span[]}
 */
function wordsOf(state, range) {
	/** @type {Span[]} */
	const spans = [];
	for (let pos = range.from; pos <= range.to; ) {
		const line = state.doc.lineAt(pos);
		let from = Math.max(range.from, line.from + prefixOf(line.text).wordsAt);
		let to = Math.min(range.to, line.to);
		const text = state.doc.sliceString(from, Math.max(from, to));
		from += text.length - text.trimStart().length;
		to -= text.length - text.trimEnd().length;
		if (to > from) spans.push({ from, to });
		pos = line.to + 1;
	}
	return spans;
}

/**
 * Take a kind of formatting off a node: its two signs.
 *
 * @param {SyntaxNode} node
 */
function signsOf(node) {
	const first = /** @type {SyntaxNode} */ (node.firstChild);
	const last = /** @type {SyntaxNode} */ (node.lastChild);
	return [
		{ from: first.from, to: first.to },
		{ from: last.from, to: last.to }
	];
}

/**
 * Make the selection bold, or no longer bold; the same for the other kinds.
 *
 * Without a selection: the word the cursor stands in, or a pair of signs to
 * write between.
 *
 * @param {EditorState} state
 * @param {Inline} kind
 * @returns {TransactionSpec}
 */
export function toggleInline(state, kind) {
	const { node: name, sign } = INLINE[kind];
	return state.changeByRange((range) => {
		/** @type {{ from: number, to?: number, insert?: string }[]} */
		const changes = [];

		if (range.empty) {
			const node = around(treeOf(state, range.to), name, range);
			if (node) {
				changes.push(...signsOf(node));
			} else {
				const at = range.head;
				const before = state.doc.sliceString(Math.max(0, at - sign.length - 1), at);
				const after = state.doc.sliceString(at, at + sign.length + 1);
				const sameSign = sign[0];
				if (
					before.endsWith(sign) &&
					after.startsWith(sign) &&
					// `*|*`, not the middle of `**|**`.
					(before.length === sign.length || before[0] !== sameSign) &&
					(after.length === sign.length || after[sign.length] !== sameSign)
				) {
					const from = at - sign.length;
					return {
						changes: { from, to: at + sign.length },
						range: EditorSelection.cursor(from)
					};
				}
				const word = state.wordAt(at);
				if (!word || word.from === at || word.to === at) {
					return {
						changes: { from: at, insert: sign + sign },
						range: EditorSelection.cursor(at + sign.length)
					};
				}
				changes.push({ from: word.from, insert: sign }, { from: word.to, insert: sign });
			}
			const set = state.changes(changes);
			return { changes: set, range: EditorSelection.cursor(set.mapPos(range.head, -1)) };
		}

		const words = wordsOf(state, range);
		const tree = treeOf(state, range.to);
		const nodes = words.map((span) => around(tree, name, span));
		if (words.length > 0 && nodes.every(Boolean)) {
			// One piece can hold the words of more than one line.
			const pieces = new Map(nodes.map((node) => [node?.from, node]));
			for (const node of pieces.values()) if (node) changes.push(...signsOf(node));
		} else {
			words.forEach((span, i) => {
				if (nodes[i]) return;
				changes.push(...wrap(state, span, name, sign));
			});
		}
		const set = state.changes(changes);
		const from = set.mapPos(range.from, 1);
		const to = Math.max(from, set.mapPos(range.to, -1));
		return {
			changes: set,
			range:
				range.anchor <= range.head
					? EditorSelection.range(from, to)
					: EditorSelection.range(to, from)
		};
	});
}

/**
 * One pair of signs around a stretch. What in it has the same formatting
 * already gives up its own signs, and a stretch that begins or ends inside
 * such a piece grows over it.
 *
 * @param {EditorState} state
 * @param {Span} span
 * @param {string} name
 * @param {string} sign
 */
function wrap(state, span, name, sign) {
	let { from, to } = span;
	/** @type {Span[]} */
	const old = [];
	treeOf(state, to).iterate({
		from,
		to,
		enter(node) {
			if (node.name !== name || node.to <= from || node.from >= to) return;
			old.push(...signsOf(node.node));
		}
	});
	for (const { from: start, to: end } of old) {
		from = Math.min(from, start);
		to = Math.max(to, end);
	}
	// A sign that stands where a new one goes is kept, not written again.
	const opened = old.some((piece) => piece.from === from);
	const closed = old.some((piece) => piece.to === to);
	/** @type {{ from: number, to?: number, insert?: string }[]} */
	const changes = old.filter((piece) => piece.from !== from && piece.to !== to);
	if (!opened) changes.push({ from, insert: sign });
	if (!closed) changes.push({ from: to, insert: sign });
	return changes;
}

/**
 * The lines a selection touches. Empty ones only when it is the only line.
 *
 * @param {EditorState} state
 */
function linesOf(state) {
	/** @type {Map<number, import('@codemirror/state').Line>} */
	const lines = new Map();
	for (const { from, to } of state.selection.ranges) {
		for (let pos = from; pos <= to; ) {
			const line = state.doc.lineAt(pos);
			lines.set(line.number, line);
			pos = line.to + 1;
		}
	}
	const all = [...lines.values()].sort((a, b) => a.number - b.number);
	return all.length > 1 ? all.filter((line) => line.text.trim() !== '') : all;
}

/**
 * @param {EditorState} state
 * @param {{ from: number, to?: number, insert?: string }[]} changes
 * @returns {TransactionSpec | null}
 */
function lineChange(state, changes) {
	if (changes.length === 0) return null;
	const set = state.changes(changes);
	// A cursor at the start of a line stays with the words, after the new sign.
	return { changes: set, selection: state.selection.map(set, 1) };
}

/**
 * @param {EditorState} state
 * @param {number} level 0 for text, 1 to 6 for a heading
 */
export function setHeading(state, level) {
	const sign = '#'.repeat(level);
	return lineChange(
		state,
		linesOf(state).flatMap((line) => {
			const has = prefixOf(line.text);
			const at = line.from + has.hashesAt;
			if (level === 0) {
				return has.hashes ? [{ from: at, to: at + has.hashes.length + has.after.length }] : [];
			}
			// A heading is not an item of a list.
			const list = has.marker
				? [{ from: line.from + has.markerAt, to: line.from + has.hashesAt }]
				: [];
			if (has.hashes) {
				if (has.hashes.length === level) return list;
				return [...list, { from: at, to: at + has.hashes.length, insert: sign }];
			}
			return [...list, { from: at, insert: `${sign} ` }];
		})
	);
}

/**
 * Make the lines a list of a kind, or take the list off them if all of them
 * are one already.
 *
 * @param {EditorState} state
 * @param {List} kind
 */
export function toggleList(state, kind) {
	const lines = linesOf(state).map((line) => ({ line, has: prefixOf(line.text) }));
	const off = lines.length > 0 && lines.every(({ has }) => has.list === kind);
	let number = 0;
	if (kind === 'ordered' && lines.length > 0 && lines[0].line.number > 1) {
		// Below a numbered line the numbers go on.
		const above = prefixOf(state.doc.line(lines[0].line.number - 1).text);
		if (above.list === 'ordered' && above.indent === lines[0].has.indent) {
			number = Number.parseInt(above.marker, 10);
		}
	}
	return lineChange(
		state,
		lines.flatMap(({ line, has }) => {
			const marker = line.from + has.markerAt;
			const box = line.from + has.boxAt;
			const words = line.from + has.hashesAt;
			if (off) return [{ from: marker, to: words }];
			// An item is not a heading.
			const heading = has.hashes
				? [{ from: words, to: words + has.hashes.length + has.after.length }]
				: [];
			if (kind === 'ordered') {
				number += 1;
				if (has.list === 'ordered') {
					return [
						{ from: marker, to: marker + has.marker.length, insert: `${number}.` },
						...heading
					];
				}
				return [{ from: marker, to: words, insert: `${number}. ` }, ...heading];
			}
			const bullet = has.marker !== '' && !/\d/u.test(has.marker);
			if (kind === 'task') {
				if (has.list === 'task') return heading;
				if (bullet) return [{ from: box, insert: '[ ] ' }, ...heading];
				return [{ from: marker, to: words, insert: '- [ ] ' }, ...heading];
			}
			if (has.list === 'bullet') return heading;
			if (bullet) return [{ from: box, to: words }, ...heading];
			return [{ from: marker, to: words, insert: '- ' }, ...heading];
		})
	);
}

/** @param {EditorState} state */
export function toggleQuote(state) {
	const lines = linesOf(state);
	const off = lines.length > 0 && lines.every((line) => prefixOf(line.text).quote !== '');
	return lineChange(
		state,
		lines.map((line) => {
			if (!off) return { from: line.from, insert: '> ' };
			const [first] = /** @type {RegExpExecArray} */ (/^[ ]{0,3}>[ ]?/u.exec(line.text));
			return { from: line.from, to: line.from + first.length };
		})
	);
}

/** What stands in a new link until somebody writes over it. */
const LINK_TEXT = 'text';
const LINK_ADDRESS = 'https://';

/**
 * Make the selection a link and select its address to be written; in a link,
 * select the address it has.
 *
 * @param {EditorState} state
 * @returns {TransactionSpec}
 */
export function editLink(state) {
	const { main } = state.selection;
	const address = around(treeOf(state, main.to), 'Link', main)?.getChild('URL');
	if (address) return { selection: EditorSelection.range(address.from, address.to) };

	const [words] = wordsOf(state, main);
	if (!words) {
		const at = main.head;
		return {
			changes: { from: at, insert: `[${LINK_TEXT}](${LINK_ADDRESS})` },
			selection: EditorSelection.range(at + 1, at + 1 + LINK_TEXT.length)
		};
	}
	const start = words.to + '['.length + ']('.length;
	return {
		changes: [
			{ from: words.from, insert: '[' },
			{ from: words.to, insert: `](${LINK_ADDRESS})` }
		],
		selection: EditorSelection.range(start, start + LINK_ADDRESS.length)
	};
}
