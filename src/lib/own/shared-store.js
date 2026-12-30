/**
 * What pad keeps for one person on all their devices, sealed under their
 * passkey.
 *
 * Made for the pairing with another app, which is to hold wherever its owner
 * opens pad with the same passkey (decided 2026-12-30). The records travel as
 * entries of a small log of the passkey's own (`own-log.js`); the relay holds
 * it, so a device that comes later finds them. What belongs to one device
 * only, such as a statement for its peer ID, goes into `sealed-store.js`.
 *
 * What others see. Every entry is `{ v, shelf, id, iv, ct }`, with HMACs for
 * names and the rest sealed, a deletion like a value. The log's address and
 * the key that signs in it come from the passkey's PRF output and are not the
 * passkey's DID: nobody gets from one to the other by reading. But the address
 * is the same in every session, and a browser that opens the log subscribes
 * to it, which every peer it is connected to can see. So **it is opened on
 * first use and not before**: a session that never uses it says nothing.
 *
 * Which of two values counts: the one written later, by the clock of the
 * device that wrote it. Not by the order of the log. A device that has not
 * heard of the others yet starts at the beginning of that order, and what it
 * writes would lose to everything older. A device whose clock is behind still
 * replaces what it has seen, because it writes a later time than that.
 *
 * What this does not do: take anything back. The log only grows, so a value
 * that was replaced or deleted stays in it, sealed, wherever it is held.
 */
import { deriveAesKey, deriveSubkey } from '@le-space/orbitdb-identity-provider-webauthn-did/vault';
import {
	copyOf,
	createTurns,
	deriveNameKey,
	hidden,
	sameContent,
	seal,
	shelfNames,
	unseal
} from './sealing.js';

/** What the keys are derived under. Changing one empties the store on every device. */
const SEAL_INFO = 'pad/own-log/seal/v1';
const NAME_INFO = 'pad/own-log/name/v1';
const SIGN_INFO = 'pad/own-log/sign/v1';

/** What the log's name starts with; the rest only the passkey's owner can compute. */
export const OWN_LOG_PREFIX = 'pad-own-v1-';

const VERSION = 1;

/** @typedef {{ address: string, writers: string[], heads: string[] }} LogState */

/**
 * The log the records travel in.
 *
 * @typedef {{
 *   append: (value: any) => Promise<unknown>,
 *   entries: () => Promise<{ hash: string, value: any }[]>,
 *   onEntry: (listener: () => void) => void,
 *   heard: (timeoutMs: number) => Promise<boolean>,
 *   describe: () => Promise<LogState>,
 *   close: () => Promise<void>
 * }} OwnLog `heard` says whether a peer that holds the log has answered since it was opened
 */

/** @typedef {(keys: { name: string, signingKey: Uint8Array }) => Promise<OwnLog>} OpenOwnLog */

/**
 * @typedef {{
 *   shelf: <T = any>(name: string) => import('./sealing.js').Shelf<T>,
 *   onChange: (listener: () => void) => () => void,
 *   arrived: (options?: { timeoutMs?: number }) => Promise<boolean>,
 *   describe: () => Promise<LogState | null>,
 *   close: () => Promise<void>
 * }} SharedStore `onChange`: something came from another device. `arrived`:
 *   whether what the relay or another device holds is in; false when nobody
 *   answered in time, and then an empty shelf says nothing. `describe`: null
 *   while the log was not opened
 */

/**
 * @param {string} shelf
 * @param {string} id
 */
const placeOf = (shelf, id) => `pad/own-log/v1\n${shelf}\n${id}`;

/**
 * The store of the passkey that gave `prfOutput`. The bytes are not kept; the
 * caller wipes them once this has resolved. The log is not opened here.
 *
 * @param {Uint8Array} prfOutput
 * @param {OpenOwnLog} openLog
 * @param {{ now?: () => number }} [options]
 * @returns {Promise<SharedStore>}
 */
export async function openSharedStore(prfOutput, openLog, { now = Date.now } = {}) {
	const [sealKey, nameKey, signingKey] = await Promise.all([
		deriveAesKey(prfOutput, SEAL_INFO),
		deriveNameKey(prfOutput, NAME_INFO),
		deriveSubkey(prfOutput, SIGN_INFO)
	]);
	const name = OWN_LOG_PREFIX + (await hidden(nameKey, 'log'));

	/**
	 * What counts, by shelf and id. Sealed, as it lies in the log.
	 *
	 * @type {Map<string, { shelf: string, id: string, at: number, hash: string, gone: boolean,
	 *   record: import('./sealing.js').SealedRecord }>}
	 */
	const newest = new Map();
	/** Hashes of the entries read so far. */
	const read = new Set();
	/** @type {Set<() => void>} */
	const listeners = new Set();
	const inTurn = createTurns();

	/** @type {Promise<OwnLog> | null} */
	let opened = null;
	let closed = false;

	/** The log, opened by whoever needs it first. One that did not open is tried again. */
	function log() {
		if (closed) return Promise.reject(new Error('This session is over.'));
		opened ??= openAndRead().catch((error) => {
			opened = null;
			throw error;
		});
		return opened;
	}

	async function openAndRead() {
		const log = await openLog({ name, signingKey });
		try {
			await readFrom(log);
		} catch (error) {
			await log.close();
			throw error;
		}
		log.onEntry(
			() =>
				void inTurn(async () => {
					if (!closed && (await readFrom(log))) for (const tell of listeners) tell();
				}).catch(console.error)
		);
		return log;
	}

	/**
	 * Read what the log has and this store has not.
	 *
	 * @param {OwnLog} log
	 * @returns {Promise<boolean>} whether anything that counts changed
	 */
	async function readFrom(log) {
		let changed = false;
		for (const { hash, value } of await log.entries()) {
			if (read.has(hash)) continue;
			read.add(hash);
			const record = await open(value);
			if (!record) continue;
			const key = `${value.shelf}/${value.id}`;
			const known = newest.get(key);
			if (known && (known.at > record.at || (known.at === record.at && known.hash >= hash)))
				continue;
			newest.set(key, {
				shelf: value.shelf,
				id: value.id,
				at: record.at,
				hash,
				gone: !('value' in record),
				record: { iv: value.iv, ct: value.ct }
			});
			changed = true;
		}
		return changed;
	}

	/**
	 * @param {any} entry
	 * @returns {Promise<{ at: number, value?: any } | null>} null for what is no record of this store
	 */
	async function open(entry) {
		if (
			entry?.v !== VERSION ||
			typeof entry.shelf !== 'string' ||
			typeof entry.id !== 'string' ||
			!(entry.iv instanceof Uint8Array) ||
			!(entry.ct instanceof Uint8Array)
		)
			return null;
		const content = await unseal(entry, sealKey, placeOf(entry.shelf, entry.id));
		return Number.isSafeInteger(content?.at) ? content : null;
	}

	/**
	 * @param {{ shelf: string, id: string, record: import('./sealing.js').SealedRecord }} known
	 */
	const valueOf = async ({ shelf, id, record }) =>
		(await unseal(record, sealKey, placeOf(shelf, id)))?.value;

	/**
	 * @param {string} shelf
	 * @param {string} id
	 * @param {{ value: any } | {}} content nothing in it: the record is gone
	 */
	async function write(shelf, id, content) {
		const place = await log();
		const known = newest.get(`${shelf}/${id}`);
		// Nothing new to say: the log keeps every entry for good.
		if (!('value' in content) && (!known || known.gone)) return;
		if ('value' in content && known && !known.gone) {
			const before = await valueOf(known);
			if (before !== undefined && sameContent({ value: before }, content)) return;
		}
		const at = Math.max(Math.trunc(now()), (known?.at ?? 0) + 1);
		const { iv, ct } = await seal({ ...content, at }, sealKey, placeOf(shelf, id));
		await place.append({ v: VERSION, shelf, id, iv, ct });
		await readFrom(place);
	}

	return {
		shelf: (name) => {
			const names = shelfNames(nameKey, name);
			return {
				get: (key) =>
					inTurn(async () => {
						await log();
						const known = newest.get(`${await names.shelf}/${await names.id(key)}`);
						return known && !known.gone ? valueOf(known) : undefined;
					}),
				// `async` and copied at once, as in `sealed-store.js`.
				set: async (key, value) => {
					const content = copyOf({ value });
					return inTurn(async () => write(await names.shelf, await names.id(key), content));
				},
				delete: (key) => inTurn(async () => write(await names.shelf, await names.id(key), {})),
				values: () =>
					inTurn(async () => {
						await log();
						const shelf = await names.shelf;
						return Promise.all(
							[...newest.values()].filter((one) => one.shelf === shelf && !one.gone).map(valueOf)
						);
					})
			};
		},
		onChange: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		arrived: async ({ timeoutMs = 15_000 } = {}) => {
			const place = await inTurn(log);
			const heard = await place.heard(timeoutMs);
			// What it answered with is in the log now; read it before saying so.
			if (heard) await inTurn(() => readFrom(place));
			return heard;
		},
		describe: async () => (opened ? (await opened).describe() : null),
		close: () =>
			inTurn(async () => {
				closed = true;
				listeners.clear();
				await (await opened?.catch(() => null))?.close();
			})
	};
}
