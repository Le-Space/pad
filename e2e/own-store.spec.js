// What this measures: the store a passkey has for itself, in no project
// (src/lib/own/).
//
// Nothing in the app writes to it yet, so the test does, through the hook.
//
// The part for this device: Alice's browser keeps things, so what she puts in
// is on the device, sealed, and there after a reload at no prompt more than
// before. Then she chooses "keep nothing", and it is gone.
//
// The part for all her devices: she puts something in, the relay holds it, and
// she comes back on a browser that kept nothing. That stands for a second
// device, because a virtual authenticator cannot be moved to another page. The
// path measured is the relay: nobody else is there to have it from.
//
// Carol's passkey gives no PRF output, and Dave has no passkey: neither has
// such a store, because nothing could seal it.
import { expect, test } from '@playwright/test';
import { answerStartCard, ask, connectionsToOthers, relayHasEntry } from './support/pad.mjs';
import { everythingStored } from './support/stored.mjs';
import {
	addVirtualAuthenticator,
	forgetThisDevice,
	recordCeremonies,
	takeCeremonies
} from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;

/** Where the shared part lies and what is newest in it, as Alice's first browser left it. */
let shared = /** @type {unknown} */ (null);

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
		kind: 'open',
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

test('what all her devices share waits at the relay, under a name and a key that are not hers', async () => {
	// Not opened before it is used: a browser that only reads subscribes to
	// nothing that tells it from others.
	expect(await ask(alice, 'getSharedLog')).toBeNull();
	/** @type {{ topics: string[] }} */
	const before = await ask(alice, 'getPubsubState');

	await ask(alice, 'share', SHELF, NAME, { secret: SECRET });
	await ask(alice, 'share', SHELF, 'another', 'dropped again');
	await ask(alice, 'unshare', SHELF, 'another');
	expect(await ask(alice, 'getShared', SHELF, NAME)).toEqual({ secret: SECRET });

	/** @type {{ address: string, writers: string[], heads: string[] }} */
	const log = await ask(alice, 'getSharedLog');
	/** @type {{ did: string }} */
	const { did } = await ask(alice, 'getMe');
	expect(log.writers).toHaveLength(1);
	expect(log.writers[0]).not.toContain(did.replace('did:key:', ''));
	expect(log.writers[0]).toMatch(/^[0-9a-f]{66}$/);
	expect(log.heads).toHaveLength(1);
	shared = log;
	/** @type {{ topics: string[] }} */
	const { topics } = await ask(alice, 'getPubsubState');
	expect(topics.filter((topic) => !before.topics.includes(topic))).toEqual([log.address]);

	await expect
		.poll(() => relayHasEntry(log.address, log.heads[0]), {
			timeout: 120_000,
			intervals: [1_000]
		})
		.toBe(true);
});

test('her passkey finds it on a browser that never had it', async () => {
	await forgetThisDevice(alice);
	await alice.goto('/');
	await takeCeremonies(alice);
	await answerStartCard(alice, { who: 'passkey-use', kind: 'open', button: 'start-new' });
	expect(await takeCeremonies(alice)).toHaveLength(3);
	expect(await ask(alice, 'getSharedLog')).toBeNull();

	expect(await ask(alice, 'sharedArrived', 60_000)).toBe(true);
	expect(await ask(alice, 'getShared', SHELF, NAME)).toEqual({ secret: SECRET });
	expect(await ask(alice, 'getShared', SHELF, 'another')).toBeNull();
	expect(await ask(alice, 'getSharedLog')).toEqual(shared);
	expect(await connectionsToOthers(alice)).toEqual([]);
	// Nothing more was asked of the passkey for it.
	expect(await takeCeremonies(alice)).toEqual([]);
});

test('without a passkey that has PRF there is none', async ({ browser }) => {
	const [carol, dave] = await Promise.all([
		newBrowser(browser, { passkey: true, prf: false }),
		newBrowser(browser, { passkey: false })
	]);
	await Promise.all([carol.goto('/'), dave.goto('/')]);
	await answerStartCard(carol, {
		who: 'passkey-create',
		name: 'Carol',
		kind: 'open',
		button: 'start-new'
	});
	await answerStartCard(dave, { who: 'anonymous', kind: 'open', button: 'start-new' });
	expect(await ask(carol, 'hasOwnStore')).toBe(false);
	expect(await ask(dave, 'hasOwnStore')).toBe(false);
});
