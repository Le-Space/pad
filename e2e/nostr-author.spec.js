// What this measures: entries written under a Nostr key, as the other
// browsers and the relay take them in. pad does not offer Nostr on its start
// card yet; every browser has to know the type before it does.
//
// Nadia writes through a stand-in for a Nostr extension: a NIP-07 signer in
// software, in the test's own process, that approves every request. Olga reads
// without a passkey. Then both leave, and Pia opens the link in a fresh
// browser: what she gets came from the relay, which keeps a project only if it
// can check its entries.
import { expect, test } from '@playwright/test';
import { idFromPubkey, npubFromId } from '@le-space/orbitdb-identity-provider-nostr';
import { createSoftwareSigner } from '@le-space/orbitdb-identity-provider-nostr/testing';
import {
	ask,
	connectionsToOthers,
	openProject,
	relayHoldsWhatThisBrowserHas,
	startProject,
	textOf,
	type
} from './support/pad.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */

const TEXT = 'Nadia wrote this with her Nostr key.';

const signer = createSoftwareSigner();
const did = idFromPubkey(signer.pubkey);
const npub = npubFromId(did);
/** How many statements the stand-in signed. */
let signed = 0;

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let nadia;
/** @type {Page} */
let olga;
/** @type {{ hash: string, sheet: string }} */
let project;

/**
 * Put a stand-in for a Nostr extension on the page, before anything of it
 * loads. The page reaches the signer through two functions the test exposes.
 *
 * @param {Page} page
 */
async function withNostrExtension(page) {
	await page.exposeFunction('__padE2ENostrGetPublicKey', () => signer.getPublicKey());
	await page.exposeFunction('__padE2ENostrSignEvent', (/** @type {any} */ template) => {
		signed += 1;
		return signer.signEvent(template);
	});
	await page.addInitScript(() => {
		const page = /** @type {any} */ (window);
		page.__padE2ENostr = {
			getPublicKey: () => page.__padE2ENostrGetPublicKey(),
			signEvent: (/** @type {any} */ template) => page.__padE2ENostrSignEvent(template)
		};
	});
}

/** @param {import('@playwright/test').Browser} browser */
async function newPage(browser) {
	const context = await browser.newContext();
	contexts.push(context);
	return context.newPage();
}

/**
 * The text of the marks for one author, as the page shows it.
 *
 * @param {Page} page
 */
async function markedForNadia(page) {
	const marks = page.locator(`.cm-content .author-mark[data-author="${did}"]`);
	return (await marks.allTextContents()).join('');
}

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('a browser writing as a Nostr key is named by its npub in every browser', async ({
	browser
}) => {
	nadia = await newPage(browser);
	await withNostrExtension(nadia);
	project = await startProject(nadia);
	expect((await ask(nadia, 'getMe')).did).toBe(did);
	// One statement for the session, and nothing asked again for each entry.
	expect(signed).toBe(1);

	await ask(nadia, 'settled');
	await type(nadia, TEXT);
	await ask(nadia, 'settled');

	olga = await newPage(browser);
	await openProject(olga, project.hash);
	await expect.poll(() => textOf(olga, project.sheet), { timeout: 60_000 }).toBe(TEXT);

	// Olga checked Nadia's statement, and names her by the key it vouches for.
	const expected = [{ from: 0, to: TEXT.length, did }];
	await expect.poll(() => ask(olga, 'getColours', project.sheet)).toEqual(expected);
	await expect.poll(() => markedForNadia(olga)).toBe(TEXT);
	await expect(
		olga.locator(`.cm-content .author-mark[data-author="${did}"]`).first()
	).toHaveAttribute('title', `${npub.slice(-10)}: written with this Nostr key`);

	// And in the versions of the sheet.
	await olga.getByTestId('history-open').click();
	const author = olga.getByTestId('version').first().getByTestId('author');
	await expect(author).toHaveAttribute('data-did', did);
	await expect(author.getByTestId('author-short')).toHaveText(npub.slice(-10));
	await expect(author).toHaveAttribute('title', `Checked: signed with the Nostr key ${npub}.`);
	await olga.getByTestId('history-close').click();

	expect(signed).toBe(1);
});

test('the relay keeps it, and a browser that comes after everybody left gets it from there', async ({
	browser
}) => {
	// The relay holds a new database only some time after it first saw it,
	// and only if it could check every entry.
	await relayHoldsWhatThisBrowserHas(nadia);
	const heads = await ask(nadia, 'getHeads');
	await Promise.all(contexts.splice(0).map((context) => context.close()));

	const pia = await newPage(browser);
	await openProject(pia, project.hash);
	await expect.poll(() => textOf(pia, project.sheet), { timeout: 120_000 }).toBe(TEXT);
	await expect.poll(() => ask(pia, 'getHeads')).toEqual(heads);
	await expect
		.poll(() => ask(pia, 'getColours', project.sheet))
		.toEqual([{ from: 0, to: TEXT.length, did }]);

	// Nobody but the relay to have it from.
	expect(await connectionsToOthers(pia)).toEqual([]);
});
