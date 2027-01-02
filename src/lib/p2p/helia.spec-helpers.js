/**
 * For the unit tests: two of pad's Helia nodes that meet in this page, and
 * made-up blocks.
 */
import { expect, vi } from 'vitest';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify } from '@libp2p/identify';
import { memory } from '@libp2p/memory';
import { createLibp2p } from 'libp2p';
import { createHeliaWithLibp2p } from './node.js';

const DAG_CBOR = 0x71;

/** @param {any} helia Helia's side of bitswap: who was asked for what, and who asks */
export const bitswapOf = (helia) =>
	helia.blockBrokers.find((/** @type {any} */ broker) => broker.name === 'bitswap').bitswap;

/**
 * Without identify push: two seconds into a connection it makes libp2p report
 * the peer as if it had just connected, and bitswap sends the whole list once
 * more. In pad that happens now and then, too, and here it would hide what
 * happens when it does not.
 */
const node = () =>
	createLibp2p({
		addresses: { listen: [`/memory/${crypto.randomUUID()}`] },
		transports: [memory()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: { identify: identify() }
	});

/**
 * One that will hold the blocks and one that asks for them, connected, and
 * each known to the other's bitswap: that takes until after identify.
 */
export async function heliaPair() {
	const [holder, asker] = await Promise.all(
		[node(), node()].map(async (libp2p) => createHeliaWithLibp2p(await libp2p).start())
	);
	await asker.libp2p.dial(holder.libp2p.getMultiaddrs());
	await vi.waitFor(() => {
		for (const helia of [holder, asker]) expect(bitswapOf(helia).wantList.peers.size).toBe(1);
	});
	return { holder, asker, stop: () => Promise.all([holder.stop(), asker.stop()]) };
}

/** @param {number} count */
export function madeUpBlocks(count) {
	return Promise.all(
		Array.from({ length: count }, async () => {
			const bytes = crypto.getRandomValues(new Uint8Array(200));
			return { bytes, cid: CID.createV1(DAG_CBOR, await sha256.digest(bytes)) };
		})
	);
}

/**
 * @param {any} helia
 * @param {CID} cid
 * @param {number} [withinMs]
 * @returns {Promise<number>} how many bytes came: none, if none did in time
 */
export async function fetched(helia, cid, withinMs = 3_000) {
	let length = 0;
	try {
		const signal = AbortSignal.timeout(withinMs);
		for await (const part of helia.blockstore.get(cid, { signal })) length += part.length;
	} catch {
		return 0;
	}
	return length;
}

/**
 * Resolves once `holder` was asked for that many blocks, looked for each and
 * found none.
 *
 * @param {any} holder
 * @param {any} asker
 * @param {number} count
 */
export function askedInVain(holder, asker, count) {
	return vi.waitFor(() => {
		const wants = bitswapOf(holder).getPeerWantlist(asker.libp2p.peerId) ?? [];
		expect(wants.filter((/** @type {any} */ want) => want.haveBlock === false)).toHaveLength(count);
	});
}

/** @param {number} ms */
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
