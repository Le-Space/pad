// What this measures: a block is asked for before the peer that was asked has
// it, and arrives once the peer does.
//
// It happens when somebody opens a project while its entries are still on
// their way to the relay, or to the other browser. Until Helia 7.1.16 the
// answer never came: bitswap 4.0.20 looks for a wanted block once, and again
// when Helia announces it, and Helia announced a block before storing it. The
// second look found nothing, and the peer answered no later request for that
// block either, until the connection was a new one. Whoever had been let into
// a private project then stayed locked out of it.
//
// Here a peer with today's Helia answers, and nobody asks twice. What pad does
// about a peer that does not answer is in `ask-again.spec.js`.
import { expect, it } from 'vitest';
import { askedInVain, fetched, heliaPair, madeUpBlocks } from './helia.spec-helpers.js';

it('gets a block it asked for before the other peer had it', async () => {
	const { holder, asker, stop } = await heliaPair();
	try {
		const blocks = await madeUpBlocks(10);
		const arriving = blocks.map(({ cid }) => fetched(asker, cid));
		await askedInVain(holder, asker, blocks.length);
		for (const { cid, bytes } of blocks) await holder.blockstore.put(cid, bytes);

		expect(await Promise.all(arriving)).toEqual(blocks.map(({ bytes }) => bytes.length));
	} finally {
		await stop();
	}
});
