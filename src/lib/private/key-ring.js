/**
 * The keys of one private project this browser holds, and how its entries are
 * sealed and opened with them (a `Codec`, `project/codec.js`).
 *
 * Keys arrive as grants in the log, each sealed to one member. A grant to this
 * member is opened with the agreement key the passkey gave this session; one to
 * anyone else is noted and read past. Entries sealed with an epoch whose key
 * has not arrived wait, and are read when it does.
 *
 * Only the creator's grants count. Members write to the log too, so a member
 * could append a grant of their own: to a newcomer, with a key of their
 * choosing, and whoever reads it first would seal with a key that member
 * holds. A grant signed by anyone but the creator is therefore skipped.
 *
 * When the creator removes a member, the project moves (step 3), and the log
 * gets a hint of where to, sealed for each remaining member (`moved.js`). The
 * ring reads it like a grant: only the creator's counts, and it opens only
 * the envelope sealed for this member.
 *
 * Keys live here, in memory, as keys that cannot be exported. Nothing writes
 * them down: a new session opens its grant again. The one time a key's bytes
 * are needed -- to seal it to someone else -- this member's own grant is
 * opened once more, and the bytes are wiped when the new grant is made
 * (`withKeyBytes`).
 */
import { HANDLED, WAITING } from '../project/codec.js';
import { openGrant, openGrantBytes, readGrant, readSealed, seal, unseal } from './sealing.js';
import { openMoved, readMoved } from './moved.js';

/** @typedef {ReturnType<typeof createKeyRing>} KeyRing */

/**
 * @param {{
 *   address: string,
 *   did: string | null,
 *   agreementKey: { publicKey: Uint8Array, privateKey: CryptoKey } | null,
 *   signedByCreator: (entry: any) => Promise<boolean>,
 *   onError?: (error: unknown) => void
 * }} member this project's address; this browser's DID and agreement key, or
 *   nulls for a reader without them; whether a log entry is the creator's
 */
export function createKeyRing({
	address,
	did,
	agreementKey,
	signedByCreator,
	onError = console.warn
}) {
	/** @type {Map<number, CryptoKey>} */
	const keys = new Map();
	/** @type {{ epoch: number, key: CryptoKey } | null} */
	let current = null;
	/** @type {Set<() => void>} */
	const listeners = new Set();
	/** This member's own grants, by epoch: what `withKeyBytes` opens again. @type {Map<number, any>} */
	const ownGrants = new Map();
	/** Every DID the log holds a grant for, and the epochs. @type {Map<string, Set<number>>} */
	const granted = new Map();
	/**
	 * The agreement key each grant was sealed to, by DID: what the creator seals
	 * a new project's key to when a member is removed and the rest move (step 3).
	 *
	 * @type {Map<string, Uint8Array>}
	 */
	const publicKeys = new Map();
	/**
	 * Once the creator moved the project: when, and where to if the hint was
	 * sealed for this member. The newest hint counts.
	 *
	 * @type {{ at: number, to: string | null } | null}
	 */
	let moved = null;
	/** @type {Set<() => void>} */
	const movedListeners = new Set();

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

	/**
	 * @param {{ to: string, epoch: number, publicKey?: Uint8Array | null }} grant
	 */
	function note({ to, epoch, publicKey }) {
		const epochs = granted.get(to) ?? new Set();
		epochs.add(epoch);
		granted.set(to, epochs);
		if (publicKey) publicKeys.set(to, publicKey);
	}

	return {
		add,

		/**
		 * A key this browser made, with the grant it sealed it into for itself:
		 * held at once, without waiting for the grant to be read back.
		 *
		 * @param {{ epoch: number, to: string, envelope: any, publicKey?: Uint8Array | null }} grant the grant's inner part
		 * @param {CryptoKey} key
		 */
		addMine(grant, key) {
			if (grant.to !== did) throw new Error("That grant is not this member's own.");
			ownGrants.set(grant.epoch, grant);
			note(grant);
			add(grant.epoch, key);
		},

		/** Whether this browser can read and write: it holds a key. */
		get member() {
			return current !== null;
		},

		/**
		 * Whether the creator moved this project, and where to for this
		 * member: a database id, or null when the hint was not for them.
		 */
		get moved() {
			return moved;
		},

		/** @param {() => void} listener told when the project turns out to have moved */
		onMoved(listener) {
			movedListeners.add(listener);
			return () => movedListeners.delete(listener);
		},

		/** The epoch new entries are sealed with, or null. */
		get epoch() {
			return current?.epoch ?? null;
		},

		/**
		 * Whether the log holds a grant of the current epoch for this DID: a
		 * member, or someone let in whose key is on its way to them.
		 *
		 * @param {string} member
		 */
		hasGrant(member) {
			return current !== null && (granted.get(member)?.has(current.epoch) ?? false);
		},

		/**
		 * Who holds a grant of the current epoch, and the agreement key it was
		 * sealed to: null for a grant written before step 2, which kept none.
		 * This browser's own DID among them.
		 *
		 * @returns {{ did: string, publicKey: Uint8Array | null }[]}
		 */
		members() {
			if (!current) return [];
			const epoch = current.epoch;
			return Array.from(granted)
				.filter(([, epochs]) => epochs.has(epoch))
				.map(([member]) => ({ did: member, publicKey: publicKeys.get(member) ?? null }));
		},

		/**
		 * Run `use` with the bytes of the current key, opened from this
		 * member's own grant, and wipe them afterwards.
		 *
		 * @template T
		 * @param {(raw: Uint8Array, epoch: number) => Promise<T>} use
		 * @returns {Promise<T>}
		 */
		async withKeyBytes(use) {
			const grant = current ? ownGrants.get(current.epoch) : undefined;
			if (!current || !grant || !agreementKey) {
				throw new Error('This browser holds no grant of its own to open again.');
			}
			const raw = await openGrantBytes(grant, agreementKey, { address });
			try {
				return await use(raw, current.epoch);
			} finally {
				raw.fill(0);
			}
		},

		/** @param {unknown} value */
		async encode(value) {
			if (!current) throw new Error('This browser holds no key for this private project.');
			return seal(value, current.key, { address, epoch: current.epoch });
		},

		/**
		 * @param {unknown} value
		 * @param {any} [entry] the log entry it came in
		 */
		async decode(value, entry) {
			const hint = readMoved(value);
			if (hint) {
				if (!(await signedByCreator(entry))) return HANDLED;
				if (moved && moved.at >= hint.at) return HANDLED;
				/** @type {string | null} */
				let to = null;
				try {
					to = await openMoved(hint, { did, agreementKey }, { address });
				} catch (error) {
					// Sealed for this DID and not opening: tampered with, or
					// copied from another project. Moved all the same.
					onError(error);
				}
				moved = { at: hint.at, to };
				for (const listener of movedListeners) listener();
				return HANDLED;
			}
			const grant = readGrant(value);
			if (grant) {
				if (!(await signedByCreator(entry))) return HANDLED;
				note(grant);
				if (grant.to === did && !ownGrants.has(grant.epoch)) ownGrants.set(grant.epoch, grant);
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
