// What this measures: entries written under a Nostr key, as the other
// browsers and the relay take them in.
//
// Nadia picks "Use my Nostr key" on the start card, with a stand-in for a
// Nostr extension: a NIP-07 signer in software, in the test's own process,
// that approves every request. Olga reads without a passkey. Then both leave, and Pia opens the link in a fresh
// browser: what she gets came from the relay, which keeps a project only if it
// can check its entries.
import { expect, test } from '@playwright/test';
import { idFromPubkey, npubFromId } from '@le-space/orbitdb-identity-provider-nostr';
import { createSoftwareSigner } from '@le-space/orbitdb-identity-provider-nostr/testing';
import { withNostrExtension } from './support/nostr.mjs';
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

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let nadia;
/** @type {Page} */
let olga;
/** @type {{ hash: string, sheet: string }} */
let project;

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
	const asked = await withNostrExtension(nadia, { signer });
	project = await startProject(nadia, { who: 'nostr', name: 'Nadia' });
	expect(await ask(nadia, 'getMe')).toMatchObject({ did, name: 'Nadia' });
	// The key once, one statement for the session, and nothing asked again
	// for each entry.
	expect(asked).toEqual({ getPublicKey: 1, signEvent: 1 });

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
	).toHaveAttribute('title', `“Nadia” ${npub.slice(-10)}: written with this Nostr key`);

	// And in the versions of the sheet.
	await olga.getByTestId('history-open').click();
	const author = olga.getByTestId('version').first().getByTestId('author');
	await expect(author).toHaveAttribute('data-did', did);
	// The name she typed travels with her entries, unchecked; the key is what is checked.
	await expect(author).toHaveAttribute('data-name', 'Nadia');
	await expect(author.getByTestId('author-short')).toHaveText(npub.slice(-10));
	await expect(author).toHaveAttribute(
		'title',
		`Checked: signed with the Nostr key ${npub}. The name is what its author typed; anyone can type any name.`
	);
	await olga.getByTestId('history-close').click();

	expect(asked).toEqual({ getPublicKey: 1, signEvent: 1 });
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
