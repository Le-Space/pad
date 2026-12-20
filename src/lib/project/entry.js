/**
 * What one entry in a project's log says.
 *
 *     { v: 1, sheet: 'k3x9p2mwq1', update: Uint8Array, at: 1765700000000 }
 *
 * One Yjs update for exactly one sheet. OrbitDB wraps it in its own frame
 * (signature, clock, back-references); this is only the value.
 *
 * An entry written by a restore also says which version it went back to:
 *
 *     { …, restores: 'zdpuAm…' }
 *
 * That is its author's statement and nothing more. The entry is an update
 * like any other, and nothing checks that it leads to that version.
 *
 * An entry written with a passkey may carry the name its author gave:
 *
 *     { …, name: 'Ana' }
 *
 * Also a statement and nothing more: what is checked is the identity that
 * signed the entry, which OrbitDB holds beside the value. A name is cleaned
 * the same way when it is written and when it is read (`identity/author.js`).
 *
 * An entry that carries a sheet over from the project this one moved from,
 * when a member was removed (milestone 4, step 3), names that project:
 *
 *     { …, carried: 'zdpu…' }
 *
 * It counts only in an entry its creator signed (`project.js`).
 *
 * All three fields are optional, so a reader of milestone 1 or 2 reads such an
 * entry as the update it is.
 *
 * Anyone may append to an open project, so everything read from the log
 * passes `readEntry` first, and what it refuses is skipped. Refusing is all
 * this can do: the entry stays in the log and is still stored and fetched.
 */

import { cleanName } from '../identity/author.js';

export const ENTRY_VERSION = 1;

/**
 * The most one entry may carry. A reader refuses more, so a writer must never
 * produce more: `project.js` splits what it writes, and the editor refuses a
 * single paste that could not fit (`MAX_INSERT_CHARS`).
 */
export const MAX_UPDATE_BYTES = 256 * 1024;

/**
 * The most the editor accepts in one change. 40,000 UTF-16 units are at most
 * 120 KiB of UTF-8, which leaves room for Yjs's own bytes within one entry.
 */
export const MAX_INSERT_CHARS = 40_000;

const SHEET_ID = /^[a-z0-9]{6,24}$/;

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isSheetId(value) {
	return typeof value === 'string' && SHEET_ID.test(value);
}

/**
 * A new sheet's id: ten characters, about 51 bits. Random rather than
 * counted, because two browsers add sheets without asking each other.
 *
 * @returns {string}
 */
export function newSheetId() {
	const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
	const values = crypto.getRandomValues(new Uint8Array(10));
	// 252 is the largest multiple of 36 a byte can hold; above it the modulo
	// would favour the first letters.
	return Array.from(values, (value) => {
		let v = value;
		while (v >= 252) v = crypto.getRandomValues(new Uint8Array(1))[0];
		return alphabet[v % 36];
	}).join('');
}

/** An OrbitDB database's id as its address ends: a dag-cbor CID in base58btc. */
const DATABASE_ID = /^zdpu[1-9A-HJ-NP-Za-km-z]{40,60}$/;

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isDatabaseId(value) {
	return typeof value === 'string' && DATABASE_ID.test(value);
}

// An entry's hash as OrbitDB writes it: a CID in base58btc.
const ENTRY_HASH = /^z[1-9A-HJ-NP-Za-km-z]{20,120}$/;

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isEntryHash(value) {
	return typeof value === 'string' && ENTRY_HASH.test(value);
}

/**
 * @param {string} sheet
 * @param {Uint8Array} update a Yjs update
 * @param {number} [at] when, by this browser's clock
 * @param {{ restores?: string | null, name?: string | null, carried?: string | null }} [says] the version this entry goes back to, if it is a restore; the name its author gives; the project it carries the sheet over from
 */
export function makeEntry(sheet, update, at = Date.now(), { restores, name, carried } = {}) {
	if (!isSheetId(sheet)) throw new TypeError(`Not a sheet id: ${String(sheet)}`);
	if (!(update instanceof Uint8Array)) throw new TypeError('An update is bytes.');
	if (update.byteLength > MAX_UPDATE_BYTES) {
		throw new RangeError(`An entry carries at most ${MAX_UPDATE_BYTES} bytes.`);
	}
	/** @type {{ v: number, sheet: string, update: Uint8Array, at: number, restores?: string, name?: string, carried?: string }} */
	const entry = { v: ENTRY_VERSION, sheet, update, at };
	if (restores != null) {
		if (!isEntryHash(restores)) throw new TypeError(`Not an entry's hash: ${String(restores)}`);
		entry.restores = restores;
	}
	const cleaned = cleanName(name);
	if (cleaned) entry.name = cleaned;
	if (carried != null) {
		if (!isDatabaseId(carried)) throw new TypeError(`Not a database id: ${String(carried)}`);
		entry.carried = carried;
	}
	return entry;
}

/**
 * @param {unknown} value what a log entry carries
 * @returns {{ sheet: string, update: Uint8Array, at: number, restores: string | null, name: string | null, carried: string | null } | null} null for anything that is not a version 1 entry
 */
export function readEntry(value) {
	if (value == null || typeof value !== 'object') return null;

	const { v, sheet, update, at, restores, name, carried } = /** @type {Record<string, unknown>} */ (
		value
	);
	if (v !== ENTRY_VERSION) return null;
	if (!isSheetId(sheet)) return null;
	if (!(update instanceof Uint8Array)) return null;
	if (update.byteLength === 0 || update.byteLength > MAX_UPDATE_BYTES) return null;
	if (typeof at !== 'number' || !Number.isFinite(at)) return null;

	// The update is what counts. A statement about it that makes no sense is
	// dropped, and the update is still read.
	return {
		sheet,
		update,
		at,
		restores: isEntryHash(restores) ? restores : null,
		name: cleanName(name),
		carried: isDatabaseId(carried) ? carried : null
	};
}
