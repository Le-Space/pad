// What this measures: identity documents travel beside the entries, on a
// gossipsub topic of the project's own (milestone 3, part three).
//
// OrbitDB takes an entry only once it holds the identity document of its
// signer, and fetches that by CID over bitswap -- which does not cross a
// relayed connection (AGENTS.md, "A circuit carries data"). Gossipsub does.
// Here a browser that writes is heard on the project's topic, by those
// already there and by those who come later, with a passkey or without; a
// browser that only reads is heard by nobody.
//
// Not measured here: two browsers whose only path is a circuit, with no relay
// holding the project. The relay in these tests holds everything, and hands a
// document over itself.
import { expect, test } from '@playwright/test';
import { answerStartCard, ask, connectedDirectly, type } from './support/pad.mjs';
import { addVirtualAuthenticator } from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;
/** @type {Page} */
let bob;
/** @type {Page} */
let carol;
/** @type {string} */
let hash;
/** @type {string} */
let sheet;

/** @param {Page} page */
const heardBy = (page) => /** @type {Promise<string[]>} */ (ask(page, 'getHeardIdentities'));
/** @param {Page} page */
const ownOf = (page) => /** @type {Promise<string>} */ (ask(page, 'getOwnIdentity'));

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ passkey: boolean }} options
 */
async function newBrowser(browser, { passkey }) {
	const context = await browser.newContext();
	contexts.push(context);
	const page = await context.newPage();
	if (passkey) await addVirtualAuthenticator(page);
	return page;
}

test.beforeAll(async ({ browser }) => {
	[alice, bob, carol] = await Promise.all([
		newBrowser(browser, { passkey: true }),
		newBrowser(browser, { passkey: true }),
		newBrowser(browser, { passkey: false })
	]);

	await alice.goto('/');
	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		kind: 'open',
		button: 'start-new'
	});
	await expect.poll(() => alice.evaluate(() => location.hash)).toContain('&sheet=');
	hash = await alice.evaluate(() => location.hash);
	sheet = /** @type {string} */ (new URLSearchParams(hash.slice(1)).get('sheet'));

	await bob.goto(`/${hash}`);
	await answerStartCard(bob, { who: 'passkey-create', name: 'Bob', button: 'start-open' });
	await connectedDirectly(alice, bob);
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('a browser that writes is heard by those already there; one that only reads, by nobody', async () => {
	const [hers, his] = await Promise.all([ownOf(alice), ownOf(bob)]);
	expect(hers).not.toBe(his);

	// Alice wrote her first sheet before Bob came, so she offered her document
	// when he joined the topic.
	await ask(alice, 'settled');
	await type(alice, 'Alice wrote this.');
	await ask(alice, 'settled');
	await expect.poll(() => heardBy(bob)).toContain(hers);
	// It is the document her entries name, and Bob reads it as hers.
	await expect
		.poll(async () =>
			(await ask(bob, 'getVersions', sheet)).map((/** @type {any} */ version) => version.author)
		)
		.toContain(hers);
	expect((await ask(bob, 'getAuthor', hers))?.did).toBe((await ask(alice, 'getMe')).did);

	// Bob has only read, so far: Alice has not heard of his passkey.
	expect(await heardBy(alice)).not.toContain(his);

	await type(bob, ' Bob wrote this.');
	await ask(bob, 'settled');
	await expect.poll(() => heardBy(alice)).toContain(his);
});

test('a browser that comes later hears those who wrote, and is heard once it writes, with a passkey or without', async () => {
	await carol.goto(`/${hash}`);
	await answerStartCard(carol, { who: 'anonymous', button: 'start-open' });
	await connectedDirectly(alice, carol);
	await connectedDirectly(bob, carol);

	const [hers, his, theirs] = await Promise.all([ownOf(alice), ownOf(bob), ownOf(carol)]);
	// Offered when Carol joined the topic, by both who had written.
	await expect.poll(() => heardBy(carol)).toEqual(expect.arrayContaining([hers, his]));
	// Carol, who has only read, was announced to nobody when she joined.
	const [aliceHeard, bobHeard] = await Promise.all([heardBy(alice), heardBy(bob)]);
	expect(aliceHeard).not.toContain(theirs);
	expect(bobHeard).not.toContain(theirs);

	// Without a passkey, too: OrbitDB checks every signer's document.
	await type(carol, ' Carol wrote this.');
	await ask(carol, 'settled');
	await expect.poll(() => heardBy(alice)).toContain(theirs);
	await expect.poll(() => heardBy(bob)).toContain(theirs);
});
