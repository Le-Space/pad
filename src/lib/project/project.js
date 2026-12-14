/**
 * A project: one OrbitDB log, and the sheets folded from it.
 *
 * Two directions, and the log is between them in both:
 *
 * - **Typed here.** The editor changes a sheet's Yjs document at once. The
 *   updates that produces are collected and, at the next pause in typing,
 *   appended to the log as one entry.
 * - **From anywhere.** Every entry that joins the log, our own included, is
 *   applied to its sheet's document.
 *
 * Nothing reaches a document except through one of these, so the entries an
 * entry points back to always contain what its update was built on.
 */
import { IPFSAccessController } from '@orbitdb/core';
import * as Y from 'yjs';
import { MAX_UPDATE_BYTES, makeEntry, newSheetId, readEntry } from './entry.js';
import { createSheets } from './sheets.js';

/**
 * The database name a project's three words stand for. The address follows
 * from it, the type and the access controller alone, which is why every
 * browser that knows the words opens the same database.
 *
 * Changing this renames every project out of existence.
 *
 * @param {string} words
 */
export function projectDatabaseName(words) {
	return `pad-v1-${words}`;
}

/** How long to wait before trying again to write what could not be written. */
const RETRY_MS = 2_000;

/**
 * @param {any} orbitdb
 * @param {string} words the project's three words, normalised
 * @param {object} [options]
 * @param {() => void} [options.onChange] a sheet, the list of sheets or the peers changed
 * @param {(error: unknown) => void} [options.onError]
 * @param {number} [options.pauseMs] how long typing has to rest before an entry is written
 * @param {number} [options.atLatestMs] how long typing without a rest may delay an entry
 */
export async function openProject(
	orbitdb,
	words,
	{ onChange, onError = console.error, pauseMs = 400, atLatestMs = 2_000 } = {}
) {
	const db = await orbitdb.open(projectDatabaseName(words), {
		// `events`, not a type of our own: a relay can only hold a database
		// whose type it knows, and `documents` drops the encryption option.
		type: 'events',
		create: true,
		sync: true,
		// Open to all, until milestone 4. Whoever has the words reads and writes.
		AccessController: IPFSAccessController({ write: ['*'] })
	});

	let closed = false;

	/** @type {Map<string, { updates: Uint8Array[], since: number, timer: ReturnType<typeof setTimeout> | null }>} */
	const pending = new Map();
	let writing = 0;
	let refused = 0;

	const sheets = createSheets({
		onLocalUpdate: collect,
		onChange: () => onChange?.()
	});

	// --- From the log into the sheets -------------------------------------

	/** Hashes of the entries already folded in. Closed under "came before". */
	const applied = new Set();

	/** @param {any} entry */
	function fold(entry) {
		const value = readEntry(entry?.payload?.value);
		if (!value || !sheets.apply(value)) refused += 1;
	}

	/**
	 * Fold in an entry and everything before it that is not in yet.
	 *
	 * OrbitDB announces only the entry it was handed. What it fetched on the
	 * way to connect that entry to the log arrives without a word, so each
	 * announcement is followed back until it meets what is already applied.
	 *
	 * @param {any} head
	 */
	async function foldFrom(head) {
		const stack = [head];
		while (stack.length > 0) {
			const entry = stack.pop();
			if (!entry || applied.has(entry.hash)) continue;
			applied.add(entry.hash);
			fold(entry);
			for (const hash of entry.next ?? []) {
				if (applied.has(hash)) continue;
				const before = await db.log.get(hash);
				if (before) stack.push(before);
				else onError(new Error(`Entry ${hash} is named by the log and missing from it.`));
			}
		}
	}

	// One at a time: two announcements followed back at once would both walk
	// the same stretch of the log.
	let reading = Promise.resolve();
	/** @param {() => Promise<void>} task */
	const read = (task) => (reading = reading.then(task).catch(onError));

	/** @param {any} entry */
	const onUpdate = (entry) => void read(() => foldFrom(entry));
	const onPeers = () => onChange?.();
	db.events.on('update', onUpdate);
	db.events.on('join', onPeers);
	db.events.on('leave', onPeers);

	// What this browser already holds, before anything that arrives.
	await read(async () => {
		for await (const entry of db.log.iterator()) {
			if (applied.has(entry.hash)) continue;
			applied.add(entry.hash);
			fold(entry);
		}
	});

	// --- From the sheets into the log -------------------------------------

	/**
	 * @param {string} sheet
	 * @param {Uint8Array} update
	 */
	function collect(sheet, update) {
		if (closed) return;
		const now = Date.now();
		const waiting = pending.get(sheet) ?? { updates: [], since: now, timer: null };
		if (waiting.timer) clearTimeout(waiting.timer);
		waiting.updates.push(update);
		// At the next pause, but no later than `atLatestMs` after the first
		// keystroke: someone typing without a rest still gets versions.
		const wait = Math.max(0, Math.min(pauseMs, waiting.since + atLatestMs - now));
		waiting.timer = setTimeout(() => void write(sheet), wait);
		pending.set(sheet, waiting);
		onChange?.();
	}

	let writes = Promise.resolve();

	/**
	 * Append what was typed on one sheet since the last entry.
	 *
	 * @param {string} sheet
	 */
	function write(sheet) {
		const waiting = pending.get(sheet);
		if (!waiting) return writes;
		if (waiting.timer) clearTimeout(waiting.timer);
		pending.delete(sheet);

		writing += 1;
		writes = writes
			.then(async () => {
				for (const update of inEntrySizedPieces(waiting.updates)) {
					await db.add(makeEntry(sheet, update));
				}
			})
			.catch((error) => {
				onError(error);
				if (closed) return;
				// What was typed is on screen, so it has to reach the log. Writing
				// an update twice does no harm; losing one breaks the fold.
				const later = pending.get(sheet) ?? { updates: [], since: Date.now(), timer: null };
				if (later.timer) clearTimeout(later.timer);
				later.updates.unshift(...waiting.updates);
				later.timer = setTimeout(() => void write(sheet), RETRY_MS);
				pending.set(sheet, later);
			})
			.finally(() => {
				writing -= 1;
				onChange?.();
			});
		return writes;
	}

	/** Write everything that is waiting, now. */
	async function flush() {
		for (const sheet of Array.from(pending.keys())) write(sheet);
		await writes;
	}

	/** Resolves once nothing typed here is waiting and nothing read is half applied. */
	async function settled() {
		while (pending.size > 0 || writing > 0) await flush();
		await reading;
	}

	// --- Sheets -----------------------------------------------------------

	/**
	 * @param {string} title
	 * @returns {string} the new sheet's id
	 */
	function addSheet(title) {
		const id = newSheetId();
		sheets.create(id, title);
		return id;
	}

	async function close() {
		if (closed) return;
		await flush();
		closed = true;
		db.events.off('update', onUpdate);
		db.events.off('join', onPeers);
		db.events.off('leave', onPeers);
		sheets.destroy();
		await db.close();
	}

	return {
		words,
		/** @type {string} */
		address: db.address?.toString?.() ?? String(db.address),
		sheets,
		addSheet,
		flush,
		settled,
		close,
		/** True while something typed here is not in the log yet. */
		isSaving: () => pending.size > 0 || writing > 0,
		/** How many log entries are folded in. */
		entryCount: () => applied.size,
		/** How many of them were no valid entry and were skipped. */
		refusedCount: () => refused,
		/** The peers this project's log is exchanged with, the relay among them. */
		peers: () => Array.from(db.peers ?? [], String),
		/** The hashes of the log's newest entries. */
		heads: async () => (await db.log.heads()).map((/** @type {any} */ head) => head.hash)
	};
}

/**
 * Merge updates into as few as fit an entry each.
 *
 * Each single update fits, because the editor refuses a larger change. A
 * merge is in practice smaller than the sum of its parts; should one not be,
 * the parts are written one by one.
 *
 * @param {Uint8Array[]} updates
 * @returns {Uint8Array[]}
 */
export function inEntrySizedPieces(updates) {
	/** @type {Uint8Array[]} */
	const pieces = [];
	/** @type {Uint8Array[]} */
	let group = [];
	let size = 0;

	const close = () => {
		if (group.length === 0) return;
		const merged = group.length === 1 ? group[0] : Y.mergeUpdates(group);
		if (merged.byteLength <= MAX_UPDATE_BYTES) pieces.push(merged);
		else pieces.push(...group);
		group = [];
		size = 0;
	};

	for (const update of updates) {
		if (size + update.byteLength > MAX_UPDATE_BYTES) close();
		group.push(update);
		size += update.byteLength;
	}
	close();

	return pieces;
}
