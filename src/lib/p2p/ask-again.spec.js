// What this measures: a block the other peer never comes back to is asked for
// again until it arrives, and a block that is not missing is not.
import { expect, it, vi } from 'vitest';
import { keepAskingForBlocks } from './ask-again.js';
import {
	askedInVain,
	bitswapOf,
	fetched,
	heliaPair,
	madeUpBlocks,
	pause
} from './helia.spec-helpers.js';

/**
 * A peer as a relay with Helia 7.1.0 is when it is unlucky: it looks for a
 * wanted block at the moment it is told of it, and it is not stored yet.
 *
 * @param {any} helia
 */
function announceBeforeStoring(helia) {
	const broker = helia.blockBrokers.find((/** @type {any} */ b) => b.name === 'bitswap');
	const announce = broker.announce.bind(broker);
	const put = helia.blockstore.put.bind(helia.blockstore);
	broker.announce = async () => {};
	helia.blockstore.put = async (/** @type {any} */ cid, /** @type {Uint8Array} */ bytes) => {
		await announce(cid);
		await pause(50);
		return put(cid, bytes);
	};
}

it('a peer that looked too early answers once it is asked again', async () => {
	const { holder, asker, stop } = await heliaPair();
	announceBeforeStoring(holder);
	try {
		const blocks = await madeUpBlocks(10);
		const store = async () => {
			await askedInVain(holder, asker, blocks.length);
			await Promise.all(blocks.map(({ cid, bytes }) => holder.blockstore.put(cid, bytes)));
		};
		const all = () => Promise.all(blocks.map(({ cid }) => fetched(asker, cid, 2_000)));

		// Asked once, as bitswap does by itself: nothing comes, and asking anew
		// for the same block does not help either.
		const [once] = await Promise.all([all(), store()]);
		expect(once).toEqual(blocks.map(() => 0));
		expect(await all()).toEqual(blocks.map(() => 0));

		const stopAsking = keepAskingForBlocks(asker, { everyMs: 200 });
		expect(await all()).toEqual(blocks.map(({ bytes }) => bytes.length));
		stopAsking();
	} finally {
		await stop();
	}
});

it('sends nothing while nothing is missing', async () => {
	const { asker, stop } = await heliaPair();
	const { wantList } = bitswapOf(asker);
	const stopAsking = keepAskingForBlocks(asker, { everyMs: 50 });
	const sent = vi.spyOn(wantList, 'peerConnected');
	try {
		await pause(300);
		expect(sent).not.toHaveBeenCalled();

		const [{ cid }] = await madeUpBlocks(1);
		await fetched(asker, cid, 400);
		expect(sent).toHaveBeenCalled();

		await pause(100);
		sent.mockClear();
		await pause(300);
		expect(sent).not.toHaveBeenCalled();
	} finally {
		stopAsking();
		await stop();
	}
});
