// What this measures: a private project, for its creator alone (milestone 4,
// step 1).
//
// Alice starts one with her passkey. What leaves her browser is sealed, and
// the project key is kept nowhere: it is sealed to a key her passkey gives
// (PRF), as the project's first entry. Bob, with a passkey of his own, opens
// her link and gets ciphertext. Alice comes back -- once with what her browser
// kept, once on a browser that kept nothing -- and her passkey opens it again.
//
// Every prompt is counted: a private project costs none more than an open one.
import { expect, test } from '@playwright/test';
import {
	answerStartCard,
	ask,
	relayHoldsWhatThisBrowserHas,
	textOf,
	type
} from './support/pad.mjs';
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
/** @type {Page} */
let bob;
/** @type {Page} */
let carol;
/** The project's link, its first sheet, and how many sealed entries Alice wrote at first. */
const project = { hash: '', sheet: '', sealed: 0 };

const WRITTEN = 'Sealed words from Alice.';

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ prf?: boolean }} [options]
 */
async function newBrowser(browser, { prf = true } = {}) {
	const context = await browser.newContext();
	contexts.push(context);
	const page = await context.newPage();
	await recordCeremonies(page);
	await addVirtualAuthenticator(page, { prf });
	return page;
}

/**
 * Every value the log of the page's project holds, as the relay holds it.
 *
 * @param {Page} page
 * @returns {Promise<Buffer[]>}
 */
async function rawValues(page) {
	/** @type {string[]} */
	const values = await ask(page, 'getRawValues');
	return values.map((value) => Buffer.from(value, 'base64'));
}

/**
 * Everything this origin keeps -- localStorage, sessionStorage, every record
 * of every IndexedDB database -- as one text: strings as they are, bytes as
 * hex, keys and values alike.
 *
 * @param {Page} page
 * @returns {Promise<string>}
 */
function everythingStored(page) {
	return page.evaluate(async () => {
		/** @type {string[]} */
		const parts = [];
		const hex = (/** @type {Uint8Array} */ bytes) =>
			Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
		/** @param {unknown} value @param {number} depth */
		const visit = (value, depth) => {
			if (value == null || depth > 30) return;
			if (typeof value === 'string') parts.push(value);
			else if (value instanceof ArrayBuffer) parts.push(hex(new Uint8Array(value)));
			else if (ArrayBuffer.isView(value))
				parts.push(hex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
			else if (typeof value === 'object')
				for (const [key, inner] of Object.entries(value)) {
					parts.push(key);
					visit(inner, depth + 1);
				}
		};
		for (const storage of [localStorage, sessionStorage])
			for (let i = 0; i < storage.length; i += 1) {
				const key = /** @type {string} */ (storage.key(i));
				parts.push(key, String(storage.getItem(key)));
			}
		for (const { name } of await indexedDB.databases()) {
			if (!name) continue;
			/** @type {IDBDatabase} */
			const db = await new Promise((resolve, reject) => {
				const request = indexedDB.open(name);
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
			for (const store of Array.from(db.objectStoreNames)) {
				const [keys, values] = await Promise.all(
					['getAllKeys', 'getAll'].map(
						(method) =>
							new Promise((resolve, reject) => {
								const request = /** @type {any} */ (
									db.transaction(store, 'readonly').objectStore(store)
								)[method]();
								request.onsuccess = () => resolve(request.result);
								request.onerror = () => reject(request.error);
							})
					)
				);
				visit(keys, 0);
				visit(values, 0);
			}
			db.close();
		}
		return parts.join('\n');
	});
}

test.beforeAll(async ({ browser }) => {
	[alice, bob, carol] = await Promise.all([
		newBrowser(browser),
		newBrowser(browser),
		newBrowser(browser, { prf: false })
	]);
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('a private project needs a passkey, and asks for it no more than an open one', async () => {
	await alice.goto('/');
	await expect(alice.getByTestId('start')).toBeVisible();
	await alice.getByTestId('start-anonymous').click();
	await expect(alice.getByTestId('start-kind-private')).toBeDisabled();

	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		keep: true,
		kind: 'private',
		button: 'start-new'
	});
	// The passkey, its PRF output, the identity's signature: as for an open project.
	expect(await takeCeremonies(alice)).toHaveLength(3);

	await expect(alice.getByTestId('project-private')).toBeVisible();
	await expect(alice.getByTestId('project-words')).toHaveCount(0);
	project.hash = new URL(alice.url()).hash;
	expect(project.hash).toMatch(/^#db=zdpu[1-9A-HJ-NP-Za-km-z]+&sheet=[a-z0-9]{10}$/);
	project.sheet = /** @type {string} */ (new URLSearchParams(project.hash.slice(1)).get('sheet'));
	expect(await ask(alice, 'getAccess')).toBe('member');
	expect((await ask(alice, 'getProject')).isPrivate).toBe(true);

	// In one piece, as a paste: in the clear it would stand in the update as
	// these very bytes, which is what the next test looks for.
	await alice.getByTestId('sheet-text').click();
	await alice.keyboard.insertText(WRITTEN);
	await ask(alice, 'settled');
	await expect.poll(() => textOf(alice, project.sheet)).toBe(WRITTEN);
});

test('what leaves the browser is sealed, and the project key is kept nowhere', async () => {
	const values = await rawValues(alice);
	// The grant, then the sheet's creation and what was typed: one entry or
	// more, as the pause between them merged them.
	expect(values.length).toBeGreaterThanOrEqual(2);
	for (const value of values) {
		expect(value.includes(WRITTEN)).toBe(false);
		expect(value.includes('Sheet 1')).toBe(false);
		expect(value.includes('Alice')).toBe(false);
	}
	expect(values.filter((value) => value.includes('grant'))).toHaveLength(1);
	expect(values.filter((value) => value.includes('sealed'))).toHaveLength(values.length - 1);
	project.sealed = values.length - 1;

	// The relay holds all of it, and so all it holds is that.
	await relayHoldsWhatThisBrowserHas(alice);

	/** @type {string[]} */
	const keys = await ask(alice, 'getKeysMadeHere');
	expect(keys).toHaveLength(1);
	const key = Buffer.from(keys[0], 'base64');
	const stored = await everythingStored(alice);
	// Kept: the project, sealed -- the browser was told to keep it.
	expect(stored.length).toBeGreaterThan(0);
	expect(stored).not.toContain(key.toString('hex'));
	expect(stored).not.toContain(keys[0]);
	expect(stored).not.toContain(Buffer.from(WRITTEN).toString('hex'));
	expect(stored).not.toContain(WRITTEN);
});

test('another passkey opening the link gets ciphertext, and is told so', async () => {
	// Alice is gone: what Bob gets, he gets from the relay.
	await alice.goto('/robots.txt');

	await bob.goto(`/${project.hash}`);
	await expect(bob.getByTestId('start-private-link')).toBeVisible();
	await answerStartCard(bob, { who: 'passkey-create', name: 'Bob', button: 'start-open' });
	expect(await takeCeremonies(bob)).toHaveLength(3);

	await expect(bob.getByTestId('locked')).toBeVisible();
	await expect(bob.getByTestId('sheet-text')).toHaveCount(0);
	await expect(bob.getByTestId('add-sheet')).toHaveCount(0);
	expect(await ask(bob, 'getAccess')).toBe('locked');

	// All of it arrived, and stays sealed.
	await expect
		.poll(() => ask(bob, 'getWaiting'), { timeout: 120_000, intervals: [1_000] })
		.toBe(project.sealed);
	expect(await ask(bob, 'getSheets')).toEqual([]);
	for (const value of await rawValues(bob)) expect(value.includes(WRITTEN)).toBe(false);
	expect(await ask(bob, 'getAccess')).toBe('locked');
});

test('the creator’s passkey opens it again, with one prompt where the browser kept the rest', async () => {
	await alice.goto(`/${project.hash}`);
	await expect(alice.getByTestId('start-private-link')).toBeVisible();
	expect(await takeCeremonies(alice)).toEqual([]);

	await answerStartCard(alice, { who: 'passkey-use', button: 'start-open' });
	const asked = await takeCeremonies(alice);
	// The PRF output: the signing key and the key to the project, both from it.
	expect(asked.map(({ kind, prf }) => ({ kind, prf }))).toEqual([{ kind: 'get', prf: true }]);

	await expect.poll(() => textOf(alice, project.sheet), { timeout: 60_000 }).toBe(WRITTEN);
	expect(await ask(alice, 'getAccess')).toBe('member');
	expect(await ask(alice, 'getWaiting')).toBe(0);
});

test('on a browser that kept nothing, her passkey and the relay are enough', async () => {
	await forgetThisDevice(alice);
	await alice.goto(`/${project.hash}`);
	await expect(alice.getByTestId('start-private-link')).toBeVisible();

	await answerStartCard(alice, { who: 'passkey-use', keep: false, button: 'start-open' });
	// Two to find the passkey again, one for the identity: as for an open project.
	expect(await takeCeremonies(alice)).toHaveLength(3);

	await expect
		.poll(() => textOf(alice, project.sheet), { timeout: 120_000, intervals: [1_000] })
		.toBe(WRITTEN);
	expect(await ask(alice, 'getAccess')).toBe('member');

	// And what she writes now, Bob still cannot read.
	await type(alice, ' Again.');
	await ask(alice, 'settled');
	await relayHoldsWhatThisBrowserHas(alice);
	expect(await ask(bob, 'getAccess')).toBe('locked');
	expect(await ask(bob, 'getSheets')).toEqual([]);
});

test('a passkey without PRF is told so before its identity is signed, and starts open projects', async () => {
	await carol.goto('/');
	await expect(carol.getByTestId('start')).toBeVisible();
	await carol.getByTestId('start-passkey-create').click();
	await carol.getByTestId('start-kind-private').check();
	// Kept: a passkey without PRF is found again only where this browser kept
	// it, since finding it anew takes its PRF output.
	await carol.getByTestId('start-keep').check();
	await carol.getByTestId('start-new').click();

	await expect(carol.getByTestId('start-error')).toContainText('PRF');
	await expect(carol.getByTestId('project-private')).toHaveCount(0);
	const asked = await takeCeremonies(carol);
	// The passkey was made, and asked for a PRF output at most; nothing signed.
	expect(asked[0]?.kind).toBe('create');
	expect(asked.slice(1).every(({ prf }) => prf)).toBe(true);
	expect(asked.length).toBeLessThanOrEqual(2);

	// The same passkey still starts an open project.
	await answerStartCard(carol, { who: 'passkey-use', kind: 'open', button: 'start-new' });
	await expect(carol.getByTestId('project-words')).toBeVisible();
	expect((await ask(carol, 'getMe')).did).toMatch(/^did:key:/);
});
