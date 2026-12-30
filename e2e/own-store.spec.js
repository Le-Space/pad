// What this measures: the store a passkey has for itself, in no project
// (src/lib/own/sealed-store.js).
//
// Nothing in the app writes to it yet, so the test does, through the hook.
// Alice's browser keeps things: what she puts in is on the device, sealed, and
// there after a reload at no prompt more than before. Then she chooses "keep
// nothing", and it is gone. Carol's passkey gives no PRF output, and Dave has
// no passkey: neither has such a store, because nothing could seal it.
import { expect, test } from '@playwright/test';
import { answerStartCard, ask } from './support/pad.mjs';
import { everythingStored } from './support/stored.mjs';
import { addVirtualAuthenticator, recordCeremonies, takeCeremonies } from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;

const SHELF = 'a-shelf-of-the-test';
const NAME = 'a-name-of-the-test';
const SECRET = 'a secret nobody may read on this device';

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ passkey: boolean, prf?: boolean }} options
 */
async function newBrowser(browser, { passkey, prf = true }) {
	const context = await browser.newContext();
	contexts.push(context);
	const page = await context.newPage();
	if (passkey) {
		await recordCeremonies(page);
		await addVirtualAuthenticator(page, { prf });
	}
	return page;
}

/**
 * @param {Page} page
 * @returns {Promise<string[]>}
 */
const databases = (page) =>
	page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => String(name)));

test.beforeAll(async ({ browser }) => {
	alice = await newBrowser(browser, { passkey: true });
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('what a passkey keeps for itself is on the device, sealed', async () => {
	await alice.goto('/');
	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		keep: true,
		button: 'start-new'
	});
	expect(await takeCeremonies(alice)).toHaveLength(3);
	expect(await ask(alice, 'hasOwnStore')).toBe(true);
	expect(await databases(alice)).not.toContain('pad/own');

	await ask(alice, 'keepOwn', SHELF, NAME, { secret: SECRET });
	expect(await ask(alice, 'getOwn', SHELF, NAME)).toEqual({ secret: SECRET });
	expect(await ask(alice, 'ownOutlivesPage')).toBe(true);
	expect(await databases(alice)).toContain('pad/own');

	const stored = await everythingStored(alice);
	for (const word of [SECRET, SHELF, NAME]) {
		expect(stored).not.toContain(word);
		expect(stored).not.toContain(Buffer.from(word).toString('hex'));
	}
	// Nor is any of it in the project, where the relay would hold it.
	/** @type {string[]} */
	const values = await ask(alice, 'getRawValues');
	for (const value of values) expect(Buffer.from(value, 'base64').includes(SECRET)).toBe(false);
});

test('after a reload the passkey opens it, at no prompt more than the start asks', async () => {
	await alice.reload();
	await answerStartCard(alice, { who: 'passkey-use', button: 'start-open' });
	const asked = await takeCeremonies(alice);
	expect(asked.map(({ kind, prf }) => ({ kind, prf }))).toEqual([{ kind: 'get', prf: true }]);

	expect(await ask(alice, 'getOwn', SHELF, NAME)).toEqual({ secret: SECRET });
	expect(await takeCeremonies(alice)).toEqual([]);
});

test('“keep nothing” takes it from the device', async () => {
	await alice.reload();
	await answerStartCard(alice, { who: 'passkey-use', keep: false, button: 'start-open' });
	expect(await databases(alice)).not.toContain('pad/own');
	expect(await ask(alice, 'getOwn', SHELF, NAME)).toBeNull();

	// What is put in now is there while the tab is, and nowhere else.
	await ask(alice, 'keepOwn', SHELF, NAME, { secret: SECRET });
	expect(await ask(alice, 'getOwn', SHELF, NAME)).toEqual({ secret: SECRET });
	expect(await ask(alice, 'ownOutlivesPage')).toBe(false);
	expect(await databases(alice)).not.toContain('pad/own');
});

test('without a passkey that has PRF there is none', async ({ browser }) => {
	const [carol, dave] = await Promise.all([
		newBrowser(browser, { passkey: true, prf: false }),
		newBrowser(browser, { passkey: false })
	]);
	await Promise.all([carol.goto('/'), dave.goto('/')]);
	await answerStartCard(carol, { who: 'passkey-create', name: 'Carol', button: 'start-new' });
	await answerStartCard(dave, { who: 'anonymous', button: 'start-new' });
	expect(await ask(carol, 'hasOwnStore')).toBe(false);
	expect(await ask(dave, 'hasOwnStore')).toBe(false);
});
