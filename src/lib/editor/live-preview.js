/**
 * Markdown shown formatted while it is written.
 *
 * Decorations only: the text, the log and the versions hold the Markdown as it
 * was typed, and two people can look at one sheet in two views. The signs that
 * make the formatting (`**`, `#`, a link's address) are hidden, except on the
 * lines the selection touches while the editor has the focus.
 *
 * Nothing here turns text into HTML. A sheet is written by others, so what it
 * says reaches the page as text, as a class on text, or as one of the three
 * widgets below.
 */
import { syntaxTree } from '@codemirror/language';
import { StateEffect } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { safeHref } from './links.js';

/** @typedef {import('@codemirror/state').Range<Decoration>} DecorationRange */
/** @typedef {{ from: number, to: number }} Span */

const hide = Decoration.replace({});
const sign = Decoration.mark({ class: 'md-sign' });

/** The nodes that only put a class on their text. */
const TEXT_CLASS = /** @type {Record<string, Decoration>} */ ({
	StrongEmphasis: Decoration.mark({ class: 'md-strong' }),
	Emphasis: Decoration.mark({ class: 'md-em' }),
	Strikethrough: Decoration.mark({ class: 'md-strike' }),
	InlineCode: Decoration.mark({ class: 'md-code' })
});

/** What stands before an item: a dot, or its number. As wide as a box. */
class Marker extends WidgetType {
	/** @param {string} number empty for a dot */
	constructor(number) {
		super();
		this.number = number;
	}
	/** @param {Marker} other */
	eq(other) {
		return other.number === this.number;
	}
	toDOM() {
		const marker = document.createElement('span');
		marker.className = this.number ? 'md-number' : 'md-bullet';
		marker.textContent = this.number || '•';
		return marker;
	}
	ignoreEvent() {
		return false;
	}
}

class Checkbox extends WidgetType {
	/**
	 * @param {boolean} done
	 * @param {string} label the task's own text
	 * @param {boolean} readOnly
	 */
	constructor(done, label, readOnly) {
		super();
		this.done = done;
		this.label = label;
		this.readOnly = readOnly;
	}
	/** @param {Checkbox} other */
	eq(other) {
		return (
			other.done === this.done && other.label === this.label && other.readOnly === this.readOnly
		);
	}
	/** @param {EditorView} view */
	toDOM(view) {
		const wrap = document.createElement('span');
		wrap.className = 'md-task';
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.checked = this.done;
		box.disabled = this.readOnly;
		box.setAttribute('aria-label', this.label || 'Task');
		// The text decides what the box shows, so the click changes the text and
		// the box follows; a refused change leaves it as it was.
		box.addEventListener('click', (event) => {
			event.preventDefault();
			toggleTaskAt(view, view.posAtDOM(wrap));
		});
		wrap.append(box);
		return wrap;
	}
	// The box answers its own clicks; the cursor stays where it was.
	ignoreEvent() {
		return true;
	}
}

class OpenLink extends WidgetType {
	/** @param {string} href */
	constructor(href) {
		super();
		this.href = href;
	}
	/** @param {OpenLink} other */
	eq(other) {
		return other.href === this.href;
	}
	toDOM() {
		const link = document.createElement('a');
		link.className = 'md-open';
		link.href = this.href;
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		// The address, because the text of a link can claim any other.
		link.title = `Open ${this.href}`;
		link.setAttribute('aria-label', `Open ${this.href}`);
		// The second character asks for the sign, not for the emoji phones draw.
		link.textContent = '↗\uFE0E';
		return link;
	}
	ignoreEvent() {
		return true;
	}
}

/**
 * Tick or untick the task whose sign stands at `pos`.
 *
 * @param {EditorView} view
 * @param {number} pos
 */
function toggleTaskAt(view, pos) {
	if (view.state.readOnly) return;
	const { doc } = view.state;
	const rest = doc.sliceString(pos, doc.lineAt(pos).to);
	const box = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\]/u.exec(rest);
	if (!box) return;
	const at = pos + box[0].length - 2;
	view.dispatch({
		changes: { from: at, to: at + 1, insert: box[1] === ' ' ? 'x' : ' ' },
		userEvent: 'input.task'
	});
}

/** The mouse button was let go of: lines may show their signs again. */
const released = StateEffect.define();

/**
 * The lines that show their signs.
 *
 * @param {EditorView} view
 * @returns {Span[]}
 */
function openLines(view) {
	if (!view.hasFocus) return [];
	const { doc, selection } = view.state;
	return selection.ranges.map(({ from, to }) => ({
		from: doc.lineAt(from).from,
		to: doc.lineAt(to).to
	}));
}

/**
 * @param {EditorView} view
 * @param {Span[]} open
 */
function decorate(view, open) {
	const { state } = view;
	const { doc } = state;
	/** @type {DecorationRange[]} */
	const ranges = [];
	/** A node that reaches over two visible stretches is entered twice. */
	const seen = new Set();

	const isOpen = (/** @type {number} */ from, /** @type {number} */ to) =>
		open.some((line) => from <= line.to && to >= line.from);
	/** Hidden on a line nobody is on, pale on one somebody is. */
	const signs = (/** @type {number} */ from, /** @type {number} */ to) => {
		if (to > from) ranges.push((isOpen(from, to) ? sign : hide).range(from, to));
	};
	const spacesAfter = (/** @type {number} */ pos, /** @type {number} */ end) => {
		let to = pos;
		while (to < end && /[ \t]/u.test(doc.sliceString(to, to + 1))) to += 1;
		return to;
	};

	for (const visible of view.visibleRanges) {
		/**
		 * @param {Span} node
		 * @param {string} name
		 */
		const lines = ({ from, to }, name) => {
			let pos = Math.max(from, visible.from);
			const end = Math.min(to, visible.to);
			while (pos <= end) {
				const line = doc.lineAt(pos);
				const key = `${name}@${line.from}`;
				if (!seen.has(key)) {
					seen.add(key);
					ranges.push(Decoration.line({ class: name }).range(line.from));
				}
				pos = line.to + 1;
			}
		};

		syntaxTree(state).iterate({
			from: visible.from,
			to: visible.to,
			enter(node) {
				const { name, from, to } = node;
				const key = `${name}:${from}:${to}`;
				if (seen.has(key)) return undefined;
				// Blocks are entered again for the lines the first stretch had not.
				const heading = /^(?:ATX|Setext)Heading([1-6])$/u.exec(name);
				if (heading) {
					lines(node, `md-h md-h${heading[1]}`);
					return undefined;
				}
				if (name === 'Blockquote') {
					lines(node, 'md-quote');
					return undefined;
				}
				if (name === 'FencedCode') {
					lines(node, 'md-codeblock');
					return undefined;
				}
				seen.add(key);

				if (TEXT_CLASS[name]) {
					ranges.push(TEXT_CLASS[name].range(from, to));
					return undefined;
				}

				const parent = node.node.parent;
				const line = doc.lineAt(from);

				/**
				 * @param {number} textFrom
				 * @param {number} textTo
				 * @param {Span} address
				 * @param {() => void} hideSigns
				 */
				const link = (textFrom, textTo, address, hideSigns) => {
					// A replaced range may not reach over a line's end.
					if (to > line.to) return;
					const href = safeHref(doc.sliceString(address.from, address.to));
					if (!href) return;
					ranges.push(
						Decoration.mark({ class: 'md-link', attributes: { title: href } }).range(
							textFrom,
							textTo
						)
					);
					hideSigns();
					if (!isOpen(from, to)) {
						ranges.push(Decoration.widget({ widget: new OpenLink(href), side: 1 }).range(to));
					}
				};

				switch (name) {
					case 'EmphasisMark':
					case 'StrikethroughMark':
						signs(from, to);
						return undefined;
					case 'CodeMark':
						if (parent?.name === 'InlineCode') signs(from, to);
						else ranges.push(sign.range(from, to));
						return undefined;
					case 'CodeInfo':
						ranges.push(sign.range(from, to));
						return undefined;
					case 'Escape':
						signs(from, from + 1);
						return undefined;
					case 'HeaderMark': {
						if (parent?.name.startsWith('Setext')) {
							ranges.push(sign.range(from, to));
							return undefined;
						}
						if (from === parent?.from) {
							const text = spacesAfter(to, line.to);
							// A heading without words yet: its sign is all there is to see.
							if (text === line.to) ranges.push(sign.range(from, to));
							else signs(from, text);
							return undefined;
						}
						let start = from;
						while (start > line.from && doc.sliceString(start - 1, start) === ' ') start -= 1;
						signs(start, to);
						return undefined;
					}
					case 'QuoteMark':
						signs(from, Math.min(to + 1, spacesAfter(to, line.to)));
						return undefined;
					case 'HorizontalRule':
						if (isOpen(from, to)) ranges.push(sign.range(from, to));
						else {
							lines(node, 'md-rule');
							ranges.push(hide.range(from, to));
						}
						return undefined;
					case 'ListMark': {
						lines({ from, to: from }, 'md-item');
						const found = parent?.getChild('Task')?.getChild('TaskMarker');
						// A box on the line below its sign is left as written: nothing
						// here may be replaced over the end of a line.
						const task = found && found.to <= line.to ? found : null;
						const ordered = parent?.parent?.name === 'OrderedList';
						if (isOpen(from, to)) {
							ranges.push(sign.range(from, to));
						} else if (task) {
							const done = doc.sliceString(task.from + 1, task.from + 2) !== ' ';
							const label = doc.sliceString(task.to, line.to).trim();
							ranges.push(
								Decoration.replace({
									widget: new Checkbox(done, label, state.readOnly)
								}).range(from, Math.min(task.to + 1, line.to))
							);
							if (done && task.to + 1 < line.to) {
								ranges.push(Decoration.mark({ class: 'md-done' }).range(task.to + 1, line.to));
							}
						} else {
							ranges.push(
								Decoration.replace({
									widget: new Marker(ordered ? doc.sliceString(from, to) : '')
								}).range(from, Math.min(to + 1, line.to))
							);
						}
						return undefined;
					}
					case 'TaskMarker':
						if (isOpen(from, to)) ranges.push(sign.range(from, to));
						return undefined;
					case 'Link': {
						// `[words]` alone is a link by the grammar; without an address it
						// is what somebody put in brackets.
						const address = node.node.getChild('URL');
						const [, close] = node.node.getChildren('LinkMark');
						if (!address || !close || close.from === from + 1) return undefined;
						link(from + 1, close.from, address, () => {
							signs(from, from + 1);
							signs(close.from, to);
						});
						return undefined;
					}
					case 'Autolink': {
						const address = node.node.getChild('URL');
						if (!address) return undefined;
						link(address.from, address.to, address, () => {
							signs(from, address.from);
							signs(address.to, to);
						});
						return false;
					}
					case 'URL':
						// In a link it is part of the signs; on its own it is a link.
						if (parent?.name === 'Link' || parent?.name === 'LinkReference') return undefined;
						link(from, to, { from, to }, () => {});
						return undefined;
					case 'Image':
						// The policy loads no picture from elsewhere, so it stays as written.
						return false;
					default:
						return undefined;
				}
			}
		});
	}
	return Decoration.set(ranges, true);
}

const plugin = ViewPlugin.fromClass(
	class {
		/** @param {EditorView} view */
		constructor(view) {
			this.view = view;
			/** While the mouse button is down, no line opens or closes under it. */
			this.pressed = false;
			this.open = openLines(view);
			this.decorations = decorate(view, this.open);
			this.release = () => {
				if (!this.pressed) return;
				this.pressed = false;
				view.dispatch({ effects: released.of(null) });
			};
			window.addEventListener('mouseup', this.release);
			window.addEventListener('dragend', this.release);
		}

		/** @param {import('@codemirror/view').ViewUpdate} update */
		update(update) {
			const letGo = update.transactions.some((t) => t.effects.some((e) => e.is(released)));
			if (
				!letGo &&
				!update.docChanged &&
				!update.selectionSet &&
				!update.viewportChanged &&
				!update.focusChanged &&
				syntaxTree(update.startState) === syntaxTree(update.state)
			) {
				return;
			}
			this.open = this.pressed
				? this.open.map(({ from, to }) => ({
						from: update.changes.mapPos(from),
						to: update.changes.mapPos(to, 1)
					}))
				: openLines(update.view);
			this.decorations = decorate(update.view, this.open);
		}

		destroy() {
			window.removeEventListener('mouseup', this.release);
			window.removeEventListener('dragend', this.release);
		}
	},
	{
		decorations: (value) => value.decorations,
		eventHandlers: {
			mousedown() {
				this.pressed = true;
				return false;
			}
		}
	}
);

/**
 * Paler than the words, and a link's own colour: each moved towards the words
 * until it reaches 4.5 to 1 on every author's colour, in the light and in the
 * dark. The palette's own two fall to 3.6 on some.
 */
const SIGN = 'color-mix(in srgb, var(--text) 60%, var(--heading))';
const LINK = 'color-mix(in srgb, var(--link) 60%, var(--heading))';

const theme = EditorView.theme({
	'.md-sign': { color: SIGN, fontWeight: 'normal', fontStyle: 'normal' },
	'.md-h': { color: 'var(--heading)', fontWeight: '700', lineHeight: '1.3' },
	'.md-h1': { fontSize: '1.75em', paddingTop: '0.35em' },
	'.md-h2': { fontSize: '1.4em', paddingTop: '0.3em' },
	'.md-h3': { fontSize: '1.18em', paddingTop: '0.25em' },
	'.md-strong': { fontWeight: '700' },
	'.md-em': { fontStyle: 'italic' },
	'.md-strike': { textDecoration: 'line-through' },
	// See-through, so that an author's colour stays visible behind code.
	'.md-code': {
		fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
		fontSize: '0.9em',
		backgroundColor: 'color-mix(in srgb, var(--heading) 9%, transparent)',
		borderRadius: '4px',
		padding: '0.1em 0.25em'
	},
	'.md-codeblock': {
		fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
		fontSize: '0.9em',
		backgroundColor: 'color-mix(in srgb, var(--heading) 6%, transparent)'
	},
	'.md-link': { color: LINK, textDecoration: 'underline' },
	'.md-open': {
		color: LINK,
		textDecoration: 'none',
		padding: '0 0.2em',
		cursor: 'pointer'
	},
	'.md-quote': {
		boxShadow: 'inset 3px 0 0 var(--border)',
		marginLeft: '1.25rem',
		paddingLeft: '0.9rem !important',
		fontStyle: 'italic'
	},
	'.md-item': { paddingLeft: 'calc(1.25rem + 1.5em) !important', textIndent: '-1.5em' },
	'.md-bullet, .md-number, .md-task': {
		display: 'inline-block',
		minWidth: '1.5em',
		boxSizing: 'border-box',
		textIndent: '0'
	},
	'.md-bullet': { color: SIGN, paddingLeft: '0.35em' },
	'.md-number': { color: SIGN, paddingRight: '0.3em' },
	'.md-task input': {
		width: '1em',
		height: '1em',
		margin: '0',
		verticalAlign: '-0.12em',
		accentColor: 'var(--link)',
		cursor: 'pointer'
	},
	'.md-task input:disabled': { cursor: 'default' },
	'.md-done': { textDecoration: 'line-through', color: SIGN },
	'.md-rule': {
		backgroundImage: 'linear-gradient(var(--border), var(--border))',
		backgroundSize: 'calc(100% - 2.5rem) 2px',
		backgroundPosition: 'center',
		backgroundRepeat: 'no-repeat'
	}
});

/** @returns {import('@codemirror/state').Extension} needs the Markdown language beside it */
export function livePreview() {
	return [plugin, theme];
}
