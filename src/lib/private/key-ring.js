/**
 * The keys of one private project this browser holds, and how its entries are
 * sealed and opened with them (a `Codec`, `project/codec.js`).
 *
 * Keys arrive as grants in the log, each sealed to one member. A grant to this
 * member is opened with the agreement key the passkey gave this session; one to
 * anyone else is read past. Entries sealed with an epoch whose key has not
 * arrived wait, and are read when it does.
 *
 * Keys live here, in memory, as keys that cannot be exported. Nothing writes
 * them down: a new session opens its grant again.
 */
import { HANDLED, WAITING } from '../project/codec.js';
import { openGrant, readGrant, readSealed, seal, unseal } from './sealing.js';

/** @typedef {ReturnType<typeof createKeyRing>} KeyRing */

/**
 * @param {{
 *   address: string,
 *   did: string | null,
 *   agreementKey: { publicKey: Uint8Array, privateKey: CryptoKey } | null,
 *   onError?: (error: unknown) => void
 * }} member this project's address; this browser's DID and agreement key, or
 *   nulls for a reader without them
 */
export function createKeyRing({ address, did, agreementKey, onError = console.warn }) {
	/** @type {Map<number, CryptoKey>} */
	const keys = new Map();
	/** @type {{ epoch: number, key: CryptoKey } | null} */
	let current = null;
	/** @type {Set<() => void>} */
	const listeners = new Set();

	/**
	 * @param {number} epoch
	 * @param {CryptoKey} key
	 */
	function add(epoch, key) {
		if (keys.has(epoch)) return;
		keys.set(epoch, key);
		if (!current || epoch > current.epoch) current = { epoch, key };
		for (const listener of listeners) listener();
	}

	return {
		add,

		/** Whether this browser can read and write: it holds a key. */
		get member() {
			return current !== null;
		},

		/** The epoch new entries are sealed with, or null. */
		get epoch() {
			return current?.epoch ?? null;
		},

		/** @param {unknown} value */
		async encode(value) {
			if (!current) throw new Error('This browser holds no key for this private project.');
			return seal(value, current.key, { address, epoch: current.epoch });
		},

		/** @param {unknown} value */
		async decode(value) {
			const grant = readGrant(value);
			if (grant) {
				if (grant.to === did && agreementKey && !keys.has(grant.epoch)) {
					try {
						add(grant.epoch, await openGrant(grant, agreementKey, { address }));
					} catch (error) {
						// Addressed to this DID and not opening: made for another
						// project, or tampered with. Nothing to read in it.
						onError(error);
					}
				}
				return HANDLED;
			}
			const sealed = readSealed(value);
			if (!sealed) return null;
			const key = keys.get(sealed.epoch);
			if (!key) return WAITING;
			try {
				return await unseal(sealed, key, { address });
			} catch {
				// Sealed with this epoch's key and not opening: not for this
				// project, or changed on the way. Refused like any bad entry.
				return null;
			}
		},

		/** @param {() => void} listener */
		onKey(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}
	};
}
