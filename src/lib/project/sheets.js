/**
 * The sheets of a project: one Yjs document each, folded from log entries.
 *
 * This module knows nothing of OrbitDB. It takes entries that were read from
 * the log and applies them, and it reports what was typed here so that it can
 * be written to the log. Nothing else may reach a document: that is the
 * invariant versions rest on (docs/design.md).
 *
 * Applying is safe to repeat and safe in any order. That is Yjs's property,
 * and it is why entries can be applied as they happen to arrive.
 */
import * as Y from 'yjs';
import { MAX_INSERT_CHARS } from './entry.js';
import { stepsTo } from './history.js';

/** The origin of every change that came from the log. Anything else was typed here. */
export const FROM_LOG = Symbol('from the log');

const TEXT = 'text';
const META = 'meta';
const TITLE = 'title';
const MAX_TITLE_CHARS = 80;

/**
 * @typedef {object} Sheet
 * @property {string} id
 * @property {Y.Doc} doc
 * @property {Y.Text} text
 * @property {Y.Map<unknown>} meta
 * @property {number} entries how many log entries this sheet was folded from
 * @property {number} firstAt the earliest time an entry of this sheet states
 * @property {boolean} madeHere made in this browser and perhaps not in the log yet
 */

/**
 * @param {object} [hooks]
 * @param {(sheet: string, update: Uint8Array) => void} [hooks.onLocalUpdate] something was typed here
 * @param {(sheet: string) => void} [hooks.onChange] a sheet changed, from here or from the log
 */
export function createSheets({ onLocalUpdate, onChange } = {}) {
	/** @type {Map<string, Sheet>} */
	const sheets = new Map();

	/**
	 * @param {string} id
	 * @returns {Sheet}
	 */
	function open(id) {
		const existing = sheets.get(id);
		if (existing) return existing;

		const doc = new Y.Doc();
		/** @type {Sheet} */
		const sheet = {
			id,
			doc,
			text: doc.getText(TEXT),
			meta: doc.getMap(META),
			entries: 0,
			firstAt: Number.POSITIVE_INFINITY,
			madeHere: false
		};
		doc.on('update', (/** @type {Uint8Array} */ update, /** @type {unknown} */ origin) => {
			if (origin !== FROM_LOG) onLocalUpdate?.(id, update);
			onChange?.(id);
		});
		sheets.set(id, sheet);
		return sheet;
	}

	/**
	 * Fold one entry in.
	 *
	 * @param {{ sheet: string, update: Uint8Array, at: number }} entry
	 * @returns {boolean} false if the bytes were no Yjs update
	 */
	function apply({ sheet: id, update, at }) {
		const sheet = open(id);
		try {
			Y.applyUpdate(sheet.doc, update, FROM_LOG);
		} catch {
			// Anyone may write to an open project, also bytes that are no update.
			return false;
		}
		const isFirst = sheet.entries === 0;
		sheet.entries += 1;
		sheet.firstAt = Math.min(sheet.firstAt, at);
		// An update that changes nothing fires no Yjs event, and the first entry
		// of a sheet may be one: the sheet still has to appear in the list.
		if (isFirst) onChange?.(id);
		return true;
	}

	/**
	 * Make a sheet here. It reaches the log, and so everyone else, through the
	 * update that sets its title.
	 *
	 * @param {string} id
	 * @param {string} title
	 * @returns {Sheet}
	 */
	function create(id, title) {
		const sheet = open(id);
		sheet.madeHere = true;
		sheet.firstAt = Math.min(sheet.firstAt, Date.now());
		rename(id, title);
		return sheet;
	}

	/**
	 * @param {string} id
	 * @param {string} title
	 */
	function rename(id, title) {
		const sheet = sheets.get(id);
		if (!sheet) return;
		const clean = cleanTitle(title);
		if (sheet.meta.get(TITLE) === clean) return;
		sheet.doc.transact(() => sheet.meta.set(TITLE, clean));
	}

	/**
	 * @param {string} id
	 * @returns {string} the title, or an empty string if the sheet has none
	 */
	function titleOf(id) {
		const title = sheets.get(id)?.meta.get(TITLE);
		return typeof title === 'string' ? cleanTitle(title) : '';
	}

	/**
	 * The sheets that exist: those the log has entries for, and those made
	 * here. A sheet named only by a link does not exist until one of the two
	 * is true.
	 *
	 * In the order of their first entry's stated time, which is the author's
	 * own clock and proves nothing; the id breaks a tie the same way everywhere.
	 *
	 * @returns {{ id: string, title: string }[]}
	 */
	function list() {
		return Array.from(sheets.values())
			.filter((sheet) => sheet.entries > 0 || sheet.madeHere)
			.sort((a, b) => a.firstAt - b.firstAt || (a.id < b.id ? -1 : 1))
			.map((sheet) => ({ id: sheet.id, title: titleOf(sheet.id) }));
	}

	/**
	 * @param {string} id
	 * @returns {Sheet | undefined} the sheet, if it exists
	 */
	function get(id) {
		const sheet = sheets.get(id);
		return sheet && (sheet.entries > 0 || sheet.madeHere) ? sheet : undefined;
	}

	/**
	 * Make a sheet's text the given one, as an edit made here: it reaches the
	 * log like typing does, and what it replaces stays in the log.
	 *
	 * In pieces no longer than the editor accepts, so that each fits an entry.
	 *
	 * @param {string} id
	 * @param {string} target
	 * @returns {boolean} false if the sheet does not exist or already has this text
	 */
	function setText(id, target) {
		const sheet = get(id);
		if (!sheet) return false;
		const steps = stepsTo(sheet.text.toString(), target, MAX_INSERT_CHARS);
		if (!steps) return false;

		if (steps.remove > 0) sheet.doc.transact(() => sheet.text.delete(steps.from, steps.remove));
		let at = steps.from;
		for (const piece of steps.inserts) {
			sheet.doc.transact(() => sheet.text.insert(at, piece));
			at += piece.length;
		}
		return true;
	}

	function destroy() {
		for (const sheet of sheets.values()) sheet.doc.destroy();
		sheets.clear();
	}

	return { apply, create, rename, setText, titleOf, list, get, destroy };
}

/**
 * What a set of updates folds to, without touching any open sheet.
 *
 * @param {Uint8Array[]} updates in any order
 * @returns {{ text: string, title: string }}
 */
export function stateFrom(updates) {
	const doc = new Y.Doc();
	for (const update of updates) {
		try {
			Y.applyUpdate(doc, update);
		} catch {
			// As in `apply`: bytes that are no update are skipped.
		}
	}
	const title = doc.getMap(META).get(TITLE);
	const state = {
		text: doc.getText(TEXT).toString(),
		title: typeof title === 'string' ? cleanTitle(title) : ''
	};
	doc.destroy();
	return state;
}

/**
 * The updates that make a new document hold a title and a text: what a sheet
 * carried over from another project is written as (milestone 4, step 3).
 *
 * From a document of its own, under a client ID nothing else writes under, so
 * that what is typed into the sheet later is told apart from what was carried.
 * In pieces no longer than the editor accepts, so that each fits an entry.
 *
 * @param {{ title: string, text: string }} state
 * @returns {Uint8Array[]}
 */
export function updatesFor({ title, text }) {
	const doc = new Y.Doc();
	/** @type {Uint8Array[]} */
	const updates = [];
	doc.on('update', (/** @type {Uint8Array} */ update) => updates.push(update));
	doc.transact(() => doc.getMap(META).set(TITLE, cleanTitle(title)));
	let at = 0;
	for (const piece of stepsTo('', text, MAX_INSERT_CHARS)?.inserts ?? []) {
		doc.transact(() => doc.getText(TEXT).insert(at, piece));
		at += piece.length;
	}
	doc.destroy();
	return updates;
}

/** @param {string} title */
function cleanTitle(title) {
	return String(title).replace(/\s+/gu, ' ').trim().slice(0, MAX_TITLE_CHARS);
}
