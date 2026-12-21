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
import { IPFSAccessController, OrbitDBAccessController, useAccessController } from '@orbitdb/core';
import * as Y from 'yjs';
import { HANDLED, WAITING, plainCodec } from './codec.js';
import { accessControllerKeepingLogsInMemory } from '../storage/keep-logs-in-memory.js';
import { waitingForTheWriteSet } from './write-set.js';
import { MAX_UPDATE_BYTES, makeEntry, newSheetId, readEntry } from './entry.js';
import { entriesUpTo, newestFirst } from './history.js';
import { authorDid } from '../identity/author.js';
import { createAuthorship } from './authorship.js';
import { createSheets, stateFrom, updatesFor } from './sheets.js';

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

/** What a private project's database name starts with; the rest is random. */
export const PRIVATE_NAME_PREFIX = 'pad-private-v1-';

/** A new private project's database name: nobody guesses it, and nobody needs to. */
function privateDatabaseName() {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return PRIVATE_NAME_PREFIX + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * OrbitDB's own access controller, with its write set's database following
 * the storage choice, and a refusal that waits for the write set to arrive
 * (`write-set.js`). Registered under OrbitDB's type, because a database
 * opened by its address builds its controller from the registry by type, not
 * from what the caller passes (`orbitdb.js`, `open`).
 *
 * @param {{ write?: string[] }} [options]
 */
const PrivateAccessController = (options) =>
	waitingForTheWriteSet(accessControllerKeepingLogsInMemory(OrbitDBAccessController(options)));
PrivateAccessController.type = 'orbitdb';
let privateControllerRegistered = false;

/**
 * What a project is opened from: its three words (open), or a private
 * project's address, or a new private project and the DID it belongs to.
 *
 * @typedef {{ words: string } | { address: string } | { owner: string }} ProjectTarget
 */

/**
 * @param {any} orbitdb
 * @param {ProjectTarget} target
 */
async function openDatabase(orbitdb, target) {
	if ('words' in target) {
		return orbitdb.open(projectDatabaseName(target.words), {
			// `events`, not a type of our own: a relay can only hold a database
			// whose type it knows, and `documents` drops the encryption option.
			type: 'events',
			create: true,
			sync: true,
			// An open project: whoever has the words reads and writes.
			AccessController: IPFSAccessController({ write: ['*'] })
		});
	}
	if (!privateControllerRegistered) {
		useAccessController(PrivateAccessController);
		privateControllerRegistered = true;
	}
	if ('owner' in target) {
		// Only its owner writes, for now (milestone 4, step 1). A controller
		// whose write set can grow, because members are what comes next.
		return orbitdb.open(privateDatabaseName(), {
			type: 'events',
			create: true,
			sync: true,
			AccessController: PrivateAccessController({ write: [target.owner] })
		});
	}
	const db = await orbitdb.open(`/orbitdb/${target.address}`, { sync: true });
	if (
		db.type !== 'events' ||
		!String(db.name).startsWith(PRIVATE_NAME_PREFIX) ||
		db.access?.type !== 'orbitdb'
	) {
		await db.close();
		throw new Error('This link does not lead to a pad project.');
	}
	return db;
}

/** How long to wait before trying again to write what could not be written. */
const RETRY_MS = 2_000;

/**
 * @param {any} orbitdb
 * @param {ProjectTarget} target the project's three words, normalised; or a
 *   private project's address (`zdpu…`); or the owner of a new private project
 * @param {object} [options]
 * @param {() => void} [options.onChange] a sheet, the list of sheets or the peers changed
 * @param {(error: unknown) => void} [options.onError]
 * @param {number} [options.pauseMs] how long typing has to rest before an entry is written
 * @param {number} [options.atLatestMs] how long typing without a rest may delay an entry
 * @param {string | null} [options.authorName] the name this browser's entries carry; only with a passkey or a Nostr key
 * @param {() => unknown} [options.beforeFirstWrite] awaited once, before this browser's first entry
 * @param {(address: string, helpers: { signedByCreator: (entry: any) => Promise<boolean> }) => import('./codec.js').Codec} [options.codecFor]
 *   how entries are written and read, once the address is known; as they are, by default
 */
export async function openProject(
	orbitdb,
	target,
	{
		onChange,
		onError = console.error,
		pauseMs = 400,
		atLatestMs = 2_000,
		authorName = null,
		beforeFirstWrite,
		codecFor = () => plainCodec
	} = {}
) {
	const db = await openDatabase(orbitdb, target);
	const address = db.address?.toString?.() ?? String(db.address);

	/**
	 * Whether a DID may let others in: an admin of the access controller,
	 * which for a private project is its creator alone (decided for
	 * milestone 4). Its root write set is fixed when the project is made, and
	 * nothing grants `admin`.
	 *
	 * @param {string | null} did
	 */
	async function isCreator(did) {
		if (!did || typeof db.access?.get !== 'function') return false;
		return (await db.access.get('admin')).has(did);
	}

	/**
	 * Whether an entry in the log was signed by the creator. OrbitDB checked
	 * its signature and identity when it took the entry in; this asks only
	 * whose identity that was.
	 *
	 * @param {any} entry
	 */
	async function signedByCreator(entry) {
		const identity = await orbitdb.identities.getIdentity(entry?.identity).catch(() => null);
		return isCreator(identity?.id ?? null);
	}

	const codec = codecFor(address, { signedByCreator });
	/** Sealed entries whose key has not arrived. Read when one does. */
	const waitingForKey = new Map();

	let closed = false;

	/** @type {Map<string, { updates: Uint8Array[], since: number, timer: ReturnType<typeof setTimeout> | null, restores?: string | null }>} */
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

	/**
	 * Every entry that was folded in, by sheet: the versions of that sheet.
	 *
	 * @type {Map<string, { list: import('./history.js').Version[], sorted: boolean }>}
	 */
	const history = new Map();

	/** Whose client IDs are whose, per sheet. */
	const authorship = createAuthorship();
	/**
	 * Who signed under each identity document, read once each (`author`).
	 * Declared before the first fold, which already asks.
	 *
	 * @type {Map<string, Promise<{ did: string | null }>>}
	 */
	const authors = new Map();
	/** What `authors` has answered so far, for those who cannot wait. */
	/** @type {Map<string, { did: string | null }>} */
	const resolved = new Map();

	/** @param {any} entry */
	async function fold(entry) {
		const decoded = await codec.decode(entry?.payload?.value, entry);
		if (decoded === HANDLED) return;
		if (decoded === WAITING) {
			waitingForKey.set(entry.hash, entry);
			return;
		}
		waitingForKey.delete(entry.hash);
		const value = readEntry(decoded);
		if (!value || !sheets.apply(value)) {
			refused += 1;
			return;
		}
		const signer = String(entry.identity ?? '');
		// Carried over by the creator when a member was removed: the creator's
		// signature, the text of many. Whose it was stays in the project it came
		// from; here it is nobody's, and gets no colour.
		const carried = value.carried && (await signedByCreator(entry)) ? value.carried : null;
		if (!carried) authorship.record(value.sheet, value.update, signer);
		// Read who signed it now, so that the colours do not wait for somebody
		// to open the versions.
		void author(signer);
		const versions = history.get(value.sheet) ?? { list: [], sorted: true };
		versions.list.push({
			hash: entry.hash,
			at: value.at,
			time: Number(entry.clock?.time ?? 0),
			clockId: String(entry.clock?.id ?? ''),
			author: String(entry.identity ?? ''),
			restores: value.restores,
			name: value.name,
			carried
		});
		versions.sorted = false;
		history.set(value.sheet, versions);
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
			await fold(entry);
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
	// A key arrived: what was sealed with it is read now, in any order --
	// Yjs takes updates in any order, and the versions are sorted when asked.
	const stopWaiting = codec.onKey(
		() =>
			void read(async () => {
				for (const entry of Array.from(waitingForKey.values())) await fold(entry);
				onChange?.();
			})
	);
	const onPeers = () => onChange?.();
	db.events.on('update', onUpdate);
	db.events.on('join', onPeers);
	db.events.on('leave', onPeers);

	// What this browser already holds, before anything that arrives.
	await read(async () => {
		for await (const entry of db.log.iterator()) {
			if (applied.has(entry.hash)) continue;
			applied.add(entry.hash);
			await fold(entry);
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

	/** @type {Promise<unknown> | null} */
	let firstWrite = null;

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
				await beforeFirst();
				for (const update of inEntrySizedPieces(waiting.updates)) {
					await db.add(
						await codec.encode(
							makeEntry(sheet, update, Date.now(), { restores: waiting.restores, name: authorName })
						)
					);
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
				later.restores ??= waiting.restores;
				later.timer = setTimeout(() => void write(sheet), RETRY_MS);
				pending.set(sheet, later);
			})
			.finally(() => {
				writing -= 1;
				onChange?.();
			});
		return writes;
	}

	/** Awaited before this browser's first entry, once, whichever writes it. */
	function beforeFirst() {
		// Its failure is reported, and holds up no entry.
		firstWrite ??= Promise.resolve()
			.then(() => beforeFirstWrite?.())
			.catch(onError);
		return firstWrite;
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

	// --- Versions ---------------------------------------------------------

	/**
	 * The versions of a sheet, newest first. Every entry is one.
	 *
	 * @param {string} sheet
	 * @returns {import('./history.js').Version[]}
	 */
	function versions(sheet) {
		const known = history.get(sheet);
		if (!known) return [];
		if (!known.sorted) {
			known.list.sort(newestFirst);
			known.sorted = true;
		}
		return known.list;
	}

	/**
	 * What a sheet looked like at one of its versions: what the entries
	 * before that entry fold to, the entry included.
	 *
	 * Read from the log each time. Nothing is kept per version, which is why
	 * a version costs a walk through what came before it and no storage.
	 *
	 * @param {string} sheet
	 * @param {string} hash the version
	 * @returns {Promise<{ text: string, title: string, missing: number }>} `missing`: entries the log names and does not hold, so the text may lack something
	 */
	async function versionAt(sheet, hash) {
		const { entries, missing } = await entriesUpTo((before) => db.log.get(before), hash);
		const updates = [];
		// Oldest first, so that each update finds what it was built on.
		for (const entry of entries.reverse()) {
			// A grant or a sealed entry this browser cannot open is no update.
			const value = readEntry(await codec.decode(entry?.payload?.value));
			if (value?.sheet === sheet) updates.push(value.update);
		}
		return { ...stateFrom(updates), missing: missing.length };
	}

	/**
	 * Give a sheet the text of one of its versions again.
	 *
	 * An edit like any other: it appends entries that say which version they
	 * go back to, and removes none. What the sheet looked like before the
	 * restore is a version too, and can be restored the same way.
	 *
	 * @param {string} sheet
	 * @param {string} hash the version to go back to
	 * @returns {Promise<boolean>} false if the sheet already has that text
	 */
	async function restore(sheet, hash) {
		if (closed) return false;
		const target = await versionAt(sheet, hash);
		// What was typed up to now is a version of its own, not part of this.
		await write(sheet);
		if (closed || !sheets.setText(sheet, target.text)) return false;
		const waiting = pending.get(sheet);
		if (waiting) waiting.restores = hash;
		await write(sheet);
		return true;
	}

	// --- Moving (milestone 4, step 3) --------------------------------------

	/**
	 * Every sheet as it stands: its id, title and text. What a move carries.
	 *
	 * @returns {Promise<{ id: string, title: string, text: string }[]>}
	 */
	async function snapshot() {
		await settled();
		return sheets.list().map(({ id, title }) => ({
			id,
			title,
			text: sheets.get(id)?.text.toString() ?? ''
		}));
	}

	/**
	 * Carry sheets over from the project this one moved from: each under its
	 * own id, with its title and text as they stood, in entries that name where
	 * they came from. The versions before stay in that project.
	 *
	 * @param {{ id: string, title: string, text: string }[]} carried from `snapshot`
	 * @param {string} from the project they come from, its address
	 */
	async function carryIn(carried, from) {
		if (closed) throw new Error('This project is closed.');
		const origin = String(from).split('/').filter(Boolean).pop();
		await beforeFirst();
		// One sheet after another, each stating a later time than the last: the
		// list keeps the order it had.
		let at = 0;
		for (const sheet of carried) {
			at = Math.max(Date.now(), at + 1);
			for (const update of inEntrySizedPieces(updatesFor(sheet))) {
				await db.add(await codec.encode(makeEntry(sheet.id, update, at, { carried: origin })));
			}
		}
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

	/**
	 * Who signed entries under one identity document: a passkey's DID, a Nostr
	 * key's, or nobody anyone can name.
	 *
	 * Every entry in the log passed OrbitDB's check of its identity, so the
	 * document is in this browser's storage already; this only reads it.
	 *
	 * @param {string} identityHash a version's `author`
	 * @returns {Promise<{ did: string | null }>}
	 */
	function author(identityHash) {
		let known = authors.get(identityHash);
		if (!known) {
			known = Promise.resolve(orbitdb.identities?.getIdentity?.(identityHash))
				.then((identity) => ({ did: authorDid(identity) }))
				.catch(() => ({ did: null }))
				.then((answer) => {
					resolved.set(identityHash, answer);
					// A colour may have become known.
					if (!closed) onChange?.();
					return answer;
				});
			authors.set(identityHash, known);
		}
		return known;
	}

	/**
	 * Who owns a client ID on a sheet: whose colour its text gets.
	 *
	 * @param {string} sheet
	 * @param {number} client
	 * @returns {string | null | undefined} a DID; null for nobody's; undefined
	 *   while it cannot be told, or when nothing in the log wrote under it yet
	 */
	function ownerOf(sheet, client) {
		return authorship.ownerOf(sheet, client, (identityHash) => resolved.get(identityHash));
	}

	/**
	 * The name each passkey or Nostr key last gave on a sheet, as far as its
	 * signers are read: what a tooltip says beside the DID.
	 *
	 * @param {string} sheet
	 * @returns {Map<string, string>} DID to name
	 */
	function namesOn(sheet) {
		/** @type {Map<string, string>} */
		const names = new Map();
		for (const version of versions(sheet)) {
			const did = resolved.get(version.author)?.did;
			if (did && version.name && !names.has(did)) names.set(did, version.name);
		}
		return names;
	}

	/**
	 * Append a value to the log as it is, unchecked and unsealed: a grant,
	 * which carries its own envelope; and for the browser tests, what a forger
	 * would write, which anyone can do from a console.
	 *
	 * @param {unknown} value
	 * @returns {Promise<string>} the entry's hash
	 */
	function appendAsIs(value) {
		return db.add(value);
	}

	async function close() {
		if (closed) return;
		await flush();
		closed = true;
		stopWaiting();
		db.events.off('update', onUpdate);
		db.events.off('join', onPeers);
		db.events.off('leave', onPeers);
		sheets.destroy();
		await db.close();
	}

	return {
		/** The three words of an open project; null for a private one. */
		words: 'words' in target ? target.words : null,
		/** @type {string} */
		address,
		/** Whether its entries are sealed. */
		isPrivate: !('words' in target),
		/** How many entries wait for a key this browser does not hold. */
		waitingCount: () => waitingForKey.size,
		isCreator,
		/**
		 * Let a DID write to a private project: a grant of `write` in its access
		 * controller. Only the creator's browser can; anyone else's is refused
		 * by the controller's own database.
		 *
		 * @param {string} did
		 */
		grantWrite: async (did) => {
			if (typeof db.access?.grant !== 'function') {
				throw new Error('An open project has nobody to let in.');
			}
			await db.access.grant('write', did);
		},
		/**
		 * Whether a DID may write here: anyone in an open project; in a private
		 * one, its creator and whoever was granted `write`.
		 *
		 * @param {string | null} did
		 */
		mayWrite: async (did) => {
			if (typeof db.access?.get !== 'function') return true;
			if (!did) return false;
			return (await db.access.get('write')).has(did) || (await isCreator(did));
		},
		sheets,
		addSheet,
		snapshot,
		carryIn,
		versions,
		author,
		ownerOf,
		namesOn,
		appendAsIs,
		versionAt,
		restore,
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
		/** Every entry's value as the log holds it, sealed or not. For the browser tests. */
		rawValues: async () =>
			(await db.log.values()).map((/** @type {any} */ entry) => entry.payload?.value),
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
