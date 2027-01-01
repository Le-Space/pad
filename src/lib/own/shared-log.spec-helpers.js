/**
 * The log of `shared-store.js` without a network, for the unit tests.
 */
import * as dagCbor from '@ipld/dag-cbor';

/**
 * One device's copy of the log. Like the real one it takes what dag-cbor can
 * write and nothing else, hands out copies, and tells its listeners of its own
 * entries too.
 */
export function createLog() {
	/** @type {{ hash: string, bytes: Uint8Array }[]} */
	const held = [];
	/** @type {Set<() => void>} */
	const listeners = new Set();
	const state = { opened: 0, closed: 0, answers: true };
	let keys = /** @type {{ name: string, signingKey: Uint8Array } | null} */ (null);

	/** @param {{ hash: string, bytes: Uint8Array }[]} entries */
	const take = (entries) => {
		for (const entry of entries) {
			if (held.some(({ hash }) => hash === entry.hash)) continue;
			held.push(entry);
			for (const tell of listeners) tell();
		}
	};
	/** @param {any} value */
	const append = async (value) =>
		take([{ hash: crypto.randomUUID(), bytes: dagCbor.encode(value) }]);

	return {
		state,
		held,
		take,
		append,
		keys: () => keys,
		values: () => held.map(({ bytes }) => /** @type {any} */ (dagCbor.decode(bytes))),
		/** @type {import('./shared-store.js').OpenOwnLog} */
		open: async (given) => {
			keys = given;
			state.opened += 1;
			return {
				append,
				entries: async () =>
					held.map(({ hash, bytes }) => ({ hash, value: dagCbor.decode(bytes) })),
				onEntry: (listener) => void listeners.add(listener),
				heard: async () => state.answers,
				describe: async () => ({ address: given.name, writers: [], heads: [] }),
				close: async () => void (state.closed += 1)
			};
		}
	};
}

/** @typedef {ReturnType<typeof createLog>} Log */

/**
 * What a meeting of two devices, or of each with the relay, comes to.
 *
 * @param {Log} one
 * @param {Log} other
 */
export function meet(one, other) {
	const before = [...one.held];
	one.take(other.held);
	other.take(before);
}
