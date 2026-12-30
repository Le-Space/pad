/**
 * What pad keeps for one person, sealed under their passkey.
 *
 * A project belongs to everyone who has its link. This store belongs to one
 * passkey, and is no project: nothing in it is replicated, and no other
 * browser or relay is asked for it. It is made for what a connection to
 * another app needs kept, secrets among them.
 *
 * Where it lives follows the choice on the start card, like everything else:
 *
 * - **Kept in this browser**: IndexedDB, in a database of its own.
 * - **Keep nothing**: this tab. A reload starts with an empty store.
 *
 * Both hold the same sealed records, so neither has the plain text. A record
 * is `{ iv, ct }` under a shelf and a name, and both of those are HMACs: who
 * reads the database sees how many records there are, how large each one is
 * and which lie on one shelf, but not what a shelf or a record is called, nor
 * whose it is. The keys come from the passkey's PRF output, so every session
 * derives them again and none of them is stored.
 *
 * What this does not do: notice a record that was put back to an older state,
 * or taken away, by somebody who can write to this browser's profile. And
 * deleting a record tells the browser to drop it; when the bytes leave the
 * disk is the browser's business.
 */
import * as dagCbor from '@ipld/dag-cbor';
import { base64url } from 'multiformats/bases/base64';
import { deriveAesKey, deriveSubkey } from '@le-space/orbitdb-identity-provider-webauthn-did/vault';
import { sealedRecords } from '../storage/session-store.js';
import { getPersistentStorageEnabled, OWN_STORE_DATABASE } from '../storage/storage-mode.js';

/** What the two keys are derived under. Changing either one empties every store. */
const SEAL_INFO = 'pad/own-store/seal/v1';
const NAME_INFO = 'pad/own-store/name/v1';

const RECORDS = 'records';
const IV_BYTES = 12;

/** @typedef {{ iv: Uint8Array, ct: Uint8Array }} SealedRecord */

/**
 * Where sealed records lie. `shelf` and `id` are HMACs already.
 *
 * @typedef {{
 *   get: (shelf: string, id: string) => Promise<SealedRecord | undefined>,
 *   put: (shelf: string, id: string, record: SealedRecord) => Promise<void>,
 *   remove: (shelf: string, id: string) => Promise<void>,
 *   all: (shelf: string) => Promise<{ id: string, record: SealedRecord }[]>
 * }} Records
 */

/**
 * One shelf: names and values, in the shape `@le-space/ucep` takes as a store.
 *
 * @template T
 * @typedef {{
 *   get: (name: string) => Promise<T | undefined>,
 *   set: (name: string, value: T) => Promise<void>,
 *   delete: (name: string) => Promise<void>,
 *   values: () => Promise<T[]>
 * }} Shelf
 */

/**
 * @typedef {{
 *   shelf: <T = any>(name: string) => Shelf<T>,
 *   outlivesPage: () => Promise<boolean>,
 *   close: () => Promise<void>
 * }} OwnStore `outlivesPage` says whether what is written is there after a
 *   reload: no when nothing is to be kept, and no when the browser refused
 */

/**
 * WebCrypto's types want an ArrayBuffer-backed view; the bytes here are.
 *
 * @param {Uint8Array} bytes
 * @returns {BufferSource}
 */
const buffer = (bytes) => /** @type {BufferSource} */ (bytes);

const utf8 = new TextEncoder();

/**
 * Open the store of the passkey that gave `prfOutput`. The bytes are not kept;
 * the caller wipes them once this has resolved. Nothing is written, and no
 * database is made, before the store is first used.
 *
 * @param {Uint8Array} prfOutput
 * @param {{ persistent?: boolean }} [options] what the start card was answered with
 * @returns {Promise<OwnStore>}
 */
export async function openOwnStore(prfOutput, { persistent = getPersistentStorageEnabled() } = {}) {
	const [sealKey, nameKey] = await Promise.all([
		deriveAesKey(prfOutput, SEAL_INFO),
		deriveNameKey(prfOutput)
	]);

	/** @type {Promise<{ records: Records, kept: boolean, close: () => void }> | null} */
	let opened = null;
	const place = () => (opened ??= persistent ? onDevice() : Promise.resolve(inTab()));

	// One thing after the other. Sealing takes a moment, and two writes of one
	// name would otherwise land in the order their sealing finished.
	/** @type {Promise<unknown>} */
	let last = Promise.resolve();
	/**
	 * @template R
	 * @param {() => Promise<R>} work
	 * @returns {Promise<R>}
	 */
	const inTurn = (work) => {
		const turn = last.then(work);
		last = turn.catch(() => {});
		return turn;
	};

	/** @param {string} text */
	const hidden = async (text) =>
		base64url.baseEncode(
			new Uint8Array(await crypto.subtle.sign('HMAC', nameKey, buffer(utf8.encode(text))))
		);

	return {
		shelf: (name) => {
			const label = hidden(`shelf\n${name}`);
			/** @param {string} key */
			const idOf = async (key) => hidden(`record\n${await label}\n${key}`);

			return {
				get: (key) =>
					inTurn(async () => {
						const [{ records }, shelf, id] = await Promise.all([place(), label, idOf(key)]);
						const record = await records.get(shelf, id);
						return record && (await unseal(record, sealKey, shelf, id))?.value;
					}),
				// `async`, so that a value that cannot be kept is a rejection. It is
				// encoded before the first wait: what counts is the value as it was
				// when it was handed over.
				set: async (key, value) => {
					const plain = dagCbor.encode({ value: withoutUndefined(value) });
					return inTurn(async () => {
						const [{ records }, shelf, id] = await Promise.all([place(), label, idOf(key)]);
						await records.put(shelf, id, await seal(plain, sealKey, shelf, id));
					});
				},
				delete: (key) =>
					inTurn(async () => {
						const [{ records }, shelf, id] = await Promise.all([place(), label, idOf(key)]);
						await records.remove(shelf, id);
					}),
				values: () =>
					inTurn(async () => {
						const [{ records }, shelf] = await Promise.all([place(), label]);
						const all = await Promise.all(
							(await records.all(shelf)).map(({ id, record }) => unseal(record, sealKey, shelf, id))
						);
						return all.filter((one) => one !== undefined).map(({ value }) => value);
					})
			};
		},
		outlivesPage: async () => persistent && (await place()).kept,
		close: () =>
			inTurn(async () => {
				if (opened) (await opened).close();
			})
	};
}

/**
 * The key shelves and records are named with.
 *
 * @param {Uint8Array} prfOutput
 */
async function deriveNameKey(prfOutput) {
	const raw = await deriveSubkey(prfOutput, NAME_INFO);
	try {
		return await crypto.subtle.importKey(
			'raw',
			buffer(raw),
			{ name: 'HMAC', hash: 'SHA-256' },
			false,
			['sign']
		);
	} finally {
		raw.fill(0);
	}
}

/**
 * The place a record is sealed for, so that one moved to another name or
 * shelf does not open there.
 *
 * @param {string} shelf
 * @param {string} id
 */
const placeOf = (shelf, id) => buffer(utf8.encode(`pad/own-store/v1\n${shelf}\n${id}`));

/**
 * @param {Uint8Array} plain
 * @param {CryptoKey} key
 * @param {string} shelf
 * @param {string} id
 * @returns {Promise<SealedRecord>}
 */
async function seal(plain, key, shelf, id) {
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const ct = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: placeOf(shelf, id) },
		key,
		buffer(plain)
	);
	return { iv, ct: new Uint8Array(ct) };
}

/**
 * @param {SealedRecord} record
 * @param {CryptoKey} key
 * @param {string} shelf
 * @param {string} id
 * @returns {Promise<{ value: any } | undefined>} undefined for a record that
 *   was damaged or moved: it counts as not there, and the others still open
 */
async function unseal(record, key, shelf, id) {
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: buffer(record.iv), additionalData: placeOf(shelf, id) },
			key,
			buffer(record.ct)
		);
		return dagCbor.decode(new Uint8Array(plain));
	} catch {
		return undefined;
	}
}

/**
 * dag-cbor has no `undefined`; a field that has none is a field left out.
 *
 * @param {any} value
 * @returns {any}
 */
function withoutUndefined(value) {
	if (Array.isArray(value)) return value.map(withoutUndefined);
	if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([, field]) => field !== undefined)
			.map(([name, field]) => [name, withoutUndefined(field)])
	);
}

/** Records that die with the tab, or with `forgetSession()`. */
function inTab() {
	/** @param {string} shelf */
	const on = (shelf) => {
		const there = sealedRecords.get(shelf) ?? new Map();
		sealedRecords.set(shelf, there);
		return there;
	};
	return {
		kept: false,
		close: () => {},
		/** @type {Records} */
		records: {
			get: async (shelf, id) => on(shelf).get(id),
			put: async (shelf, id, record) => void on(shelf).set(id, record),
			remove: async (shelf, id) => void on(shelf).delete(id),
			all: async (shelf) => [...on(shelf)].map(([id, record]) => ({ id, record }))
		}
	};
}

/**
 * Records in this browser's IndexedDB. Falls back to the tab where the
 * browser refuses (some private modes do), as `remember()` does.
 */
async function onDevice() {
	/** @type {IDBDatabase} */
	let database;
	try {
		database = await openDatabase();
	} catch {
		return inTab();
	}

	const tab = inTab();
	const place = {
		kept: true,
		close: () => database.close(),
		/** @type {Records} */
		records: {
			get: (shelf, id) => run('readonly', (store) => store.get([shelf, id])),
			put: (shelf, id, { iv, ct }) =>
				run('readwrite', (store) => store.put({ shelf, id, iv, ct })).then(() => {}),
			remove: (shelf, id) => run('readwrite', (store) => store.delete([shelf, id])),
			all: async (shelf) =>
				// An array sorts after every string: all of this shelf, nothing else.
				(
					await run('readonly', (store) => store.getAll(IDBKeyRange.bound([shelf], [shelf, []])))
				).map((/** @type {SealedRecord & { id: string }} */ { id, iv, ct }) => ({
					id,
					record: { iv, ct }
				}))
		}
	};

	/**
	 * @param {IDBTransactionMode} mode
	 * @param {(store: IDBObjectStore) => IDBRequest} ask
	 * @returns {Promise<any>} the answer, once the transaction is through
	 */
	function run(mode, ask) {
		return new Promise((resolve, reject) => {
			const transaction = database.transaction(RECORDS, mode, { durability: 'strict' });
			const request = ask(transaction.objectStore(RECORDS));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
	}

	// Another tab was told to keep nothing and deletes what was written. Let go
	// at once, or the deletion waits for this tab; and do not write it again:
	// what this session still needs stays in the tab.
	database.onversionchange = () => {
		database.close();
		place.kept = false;
		place.records = tab.records;
	};

	return place;
}

/** @returns {Promise<IDBDatabase>} */
function openDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(OWN_STORE_DATABASE, 1);
		request.onupgradeneeded = () =>
			request.result.createObjectStore(RECORDS, { keyPath: ['shelf', 'id'] });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
