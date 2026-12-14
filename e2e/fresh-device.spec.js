import { expect, test } from '@playwright/test';
import {
	ask,
	connectionsToOthers,
	openProject,
	relayRecord,
	startProject,
	textOf,
	type
} from './support/pad.mjs';

/**
 * A device that comes after everybody left.
 *
 * The path measured here is the relay holding the data: the first browser is
 * closed before the second starts, so nothing can come from it. The relay is
 * a participant in this test, not a route.
 */
test('a browser that opens the link after the author left gets the text from the relay', async ({
	browser
}) => {
	const aliceContext = await browser.newContext();
	const alice = await aliceContext.newPage();
	const project = await startProject(alice);
	await type(alice, 'Written before anyone else came.');
	await alice.getByTestId('add-sheet').click();
	await type(alice, 'And a second sheet.');
	await ask(alice, 'settled');

	const { address, entries } = await ask(alice, 'getProject');
	const heads = await ask(alice, 'getHeads');
	// One entry per sheet at least: a title and what was typed right after it
	// are one pause of typing, and so one entry.
	expect(entries).toBeGreaterThanOrEqual(2);

	// The relay holds a new database only some time after it first saw it.
	// Closing the author before that would test nothing but an empty project.
	// So wait until the newest entry the relay names is the author's newest.
	await expect
		.poll(async () => heads.includes((await relayRecord(address))?.lastRecord?.hash), {
			timeout: 120_000,
			intervals: [1_000]
		})
		.toBe(true);

	await aliceContext.close();

	const carolContext = await browser.newContext();
	const carol = await carolContext.newPage();
	await openProject(carol, project.hash);

	await expect
		.poll(() => textOf(carol, project.sheet), { timeout: 120_000 })
		.toBe('Written before anyone else came.');
	await expect(carol.getByTestId('sheet-tab')).toHaveCount(2);
	await expect(carol.getByTestId('sheet-text')).toContainText('Written before anyone else came.');

	// The same log, up to the same newest entry.
	await expect.poll(() => ask(carol, 'getHeads')).toEqual(heads);
	expect((await ask(carol, 'getProject')).entries).toBe(entries);

	// And nobody but the relay to have it from.
	expect(await connectionsToOthers(carol)).toEqual([]);

	await carolContext.close();
});
