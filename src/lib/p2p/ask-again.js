/**
 * Ask again for every block that was asked for and has not come.
 *
 * Bitswap asks each peer for a block once. Whether the answer gets lost, or
 * the peer does not have the block yet and never comes back to it, nothing
 * asks again, and OrbitDB gives up after 30 seconds: it drops the entry it
 * was reading, for good. That is how somebody who was let into a private
 * project could stay locked out of it while the relay held their key.
 *
 * The peer that does not come back to it is no exception. A relay with Helia
 * up to 7.1.15 announces a block to bitswap before it has stored it; bitswap
 * 4.0.20 looks, finds nothing, and from then on passes over every want of
 * that block from this browser (`blocks.spec.js`). Only a message that says
 * it is the whole list clears that, and bitswap sends one only to a peer that
 * has just connected.
 *
 * So as long as something is missing, every peer is sent the whole list
 * again every few seconds, as if it had just connected. Whoever has the block
 * answers, and to anyone else the list says nothing new.
 *
 * `wantList.peerConnected` is bitswap's own, and not part of what the library
 * documents. Should a later version lack it, pad asks once, as before, and
 * `ask-again.spec.js` fails.
 */

/** How often what is still missing is asked for again. */
export const ASK_AGAIN_MS = 5_000;

/**
 * @param {any} helia
 * @param {{ everyMs?: number }} [options]
 * @returns {() => void} stop asking
 */
export function keepAskingForBlocks(helia, { everyMs = ASK_AGAIN_MS } = {}) {
	const wantList = helia.blockBrokers?.find(
		(/** @type {any} */ broker) => broker.name === 'bitswap'
	)?.bitswap?.wantList;
	if (typeof wantList?.peerConnected !== 'function' || !(wantList.wants instanceof Map)) {
		console.warn('This bitswap keeps no list pad can send again: each block is asked for once.');
		return () => {};
	}

	/** What was missing at the last look: new wants are on their way already. @type {Set<string>} */
	let before = new Set();
	const look = () => {
		const missing = new Set();
		for (const [key, want] of wantList.wants) if (!want.cancel) missing.add(key);
		const waiting = Array.from(missing).some((key) => before.has(key));
		before = missing;
		if (!waiting) return;
		// It reports its own failures, and a peer that is gone is asked no more.
		for (const peer of Array.from(wantList.peers.keys())) void wantList.peerConnected(peer);
	};
	const timer = setInterval(look, everyMs);
	return () => clearInterval(timer);
}
