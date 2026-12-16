// What this measures: writing with a passkey, and what the others see of it.
//
// Alice and Bob each have a virtual authenticator with PRF, as a phone or a
// laptop with a platform passkey would. Carol has none and writes without a
// passkey. All three are connected directly, as in two-browsers.spec.js.
//
// Every prompt is counted (`recordCeremonies`): how many a start costs is
// what the start card promises, so it is asserted here.
import { expect, test } from '@playwright/test';
import { ask, connectedDirectly, textOf, type } from './support/pad.mjs';
import { addVirtualAuthenticator, recordCeremonies, takeCeremonies } from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {{ hash: string, at: number, author: string, restores: string | null, name: string | null }} Version */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;
/** @type {Page} */
let bob;
/** @type {Page} */
let carol;
/** @type {{ hash: string, words: string, sheet: string }} */
let project;
/** @type {{ alice: string, bob: string }} */
const did = { alice: '', bob: '' };

/**
 * @param {Page} page
 * @returns {Promise<Version[]>}
 */
const versionsOf = (page) => ask(page, 'getVersions', project.sheet);

/**
 * @param {Page} page
 * @returns {Promise<{ did: string | null, name: string | null }>}
 */
const me = (page) => ask(page, 'getMe');

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ passkey: boolean }} options
 */
async function newBrowser(browser, { passkey }) {
	const context = await browser.newContext();
	contexts.push(context);
	const page = await context.newPage();
	if (passkey) {
		await recordCeremonies(page);
		await addVirtualAuthenticator(page);
	}
	return page;
}

/**
 * Answer the start card and wait for the project.
 *
 * @param {Page} page
 * @param {{ who: 'anonymous' | 'passkey-create' | 'passkey-use', name?: string,
 *   keep?: boolean, button: 'start-new' | 'start-open' }} choice
 */
async function answerStartCard(page, { who, name, keep, button }) {
	await page.getByTestId(`start-${who}`).check();
	if (name != null) await page.getByTestId('start-name').fill(name);
	if (keep != null) await page.getByTestId(keep ? 'start-keep' : 'start-memory').check();
	await page.getByTestId(button).click();
	await expect(page.getByTestId('project-words')).toBeVisible({ timeout: 60_000 });
	await page.waitForFunction(() => /** @type {any} */ (window).__padE2E != null);
}

test.beforeAll(async ({ browser }) => {
	[alice, bob, carol] = await Promise.all([
		newBrowser(browser, { passkey: true }),
		newBrowser(browser, { passkey: true }),
		newBrowser(browser, { passkey: false })
	]);
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('nothing asks for a passkey before somebody clicks', async () => {
	await alice.goto('/');
	await expect(alice.getByTestId('start')).toBeVisible();
	await alice.getByTestId('start-passkey-create').check();
	await expect(alice.getByTestId('start-name')).toBeVisible();
	// Choosing a passkey loads what it needs; it does not ask yet.
	await alice.waitForTimeout(1_500);
	expect(await takeCeremonies(alice)).toEqual([]);
});

test('creating a passkey asks three times, and the page says who writes', async () => {
	await answerStartCard(alice, { who: 'passkey-create', name: '  Alice  ', button: 'start-new' });

	const asked = await takeCeremonies(alice);
	// The passkey, the PRF output the signing key comes from, the identity signature.
	expect(asked.map(({ kind, prf }) => ({ kind, prf }))).toEqual([
		{ kind: 'create', prf: true },
		{ kind: 'get', prf: true },
		{ kind: 'get', prf: false }
	]);
	expect(asked.every(({ ok }) => ok)).toBe(true);

	const alicesSelf = await me(alice);
	expect(alicesSelf.did).toMatch(/^did:key:z/);
	expect(alicesSelf.name).toBe('Alice');
	did.alice = /** @type {string} */ (alicesSelf.did);

	await expect(alice.getByTestId('me').getByTestId('author')).toHaveAttribute(
		'data-did',
		did.alice
	);
	await expect(alice.getByTestId('me')).toContainText('“Alice”');
	await expect(alice.getByTestId('me')).toContainText(did.alice.slice(-8));

	await expect.poll(() => alice.evaluate(() => location.hash)).toContain('&sheet=');
	const hash = await alice.evaluate(() => location.hash);
	const { words, sheet } = Object.fromEntries(new URLSearchParams(hash.slice(1)));
	project = { hash, words, sheet };
});

test('two passkeys and a browser without one write together', async () => {
	await bob.goto(`/${project.hash}`);
	await answerStartCard(bob, {
		who: 'passkey-create',
		name: 'Bob',
		keep: true,
		button: 'start-open'
	});
	expect(await takeCeremonies(bob)).toHaveLength(3);
	did.bob = /** @type {string} */ ((await me(bob)).did);
	expect(did.bob).toMatch(/^did:key:z/);
	expect(did.bob).not.toBe(did.alice);

	await carol.goto(`/${project.hash}`);
	await answerStartCard(carol, { who: 'anonymous', button: 'start-open' });
	expect(await me(carol)).toEqual({ did: null, name: null });
	await expect(carol.getByTestId('me')).toContainText('anonymous');

	await connectedDirectly(alice, bob);
	await connectedDirectly(alice, carol);

	await ask(alice, 'settled');
	await type(alice, 'from Alice.');
	await ask(alice, 'settled');
	await expect.poll(() => textOf(bob, project.sheet)).toBe('from Alice.');
	await type(bob, ' Bob.');
	await ask(bob, 'settled');
	await expect.poll(() => textOf(carol, project.sheet)).toBe('from Alice. Bob.');
	await type(carol, ' Carol.');
	await ask(carol, 'settled');

	for (const page of [alice, bob, carol]) {
		await expect.poll(() => textOf(page, project.sheet)).toBe('from Alice. Bob. Carol.');
	}
	// Nobody refused anything: Carol checks passkey entries, the others hers.
	for (const page of [alice, bob, carol]) {
		expect((await ask(page, 'getProject')).refused).toBe(0);
	}
});

test('every browser tells who wrote each version: the checked DID, and the name as said', async () => {
	await expect.poll(async () => (await versionsOf(carol)).length).toBe(4);

	for (const page of [alice, bob, carol]) {
		const versions = await versionsOf(page);
		// Newest first: Carol, Bob, Alice, and the sheet's title, which Alice wrote.
		const authors = await Promise.all(
			versions.map(async (version) => ({
				name: version.name,
				did: (await ask(page, 'getAuthor', version.author)).did
			}))
		);
		expect(authors).toEqual([
			{ name: null, did: null },
			{ name: 'Bob', did: did.bob },
			{ name: 'Alice', did: did.alice },
			{ name: 'Alice', did: did.alice }
		]);
	}

	// And on screen, in the browser without a passkey.
	await carol.getByTestId('history-open').click();
	const shown = carol.getByTestId('history').getByTestId('author');
	await expect(shown).toHaveCount(4);
	await expect(shown.nth(0)).toHaveText(/anonymous/);
	await expect(shown.nth(1)).toHaveAttribute('data-did', did.bob);
	await expect(shown.nth(1)).toContainText('“Bob”');
	await expect(shown.nth(2)).toHaveAttribute('data-did', did.alice);
	await expect(shown.nth(2)).toHaveAttribute('title', new RegExp(did.alice));
	await carol.getByTestId('history-close').click();
});

test('a browser that kept nothing asks three times after a reload, and is the same author', async () => {
	await alice.reload();
	await expect(alice.getByTestId('start')).toBeVisible();
	expect(await takeCeremonies(alice)).toEqual([]);

	await answerStartCard(alice, { who: 'passkey-use', name: 'Alice', button: 'start-open' });
	const asked = await takeCeremonies(alice);
	// Two to find the passkey and its key, one for the identity signature.
	expect(asked.map(({ kind }) => kind)).toEqual(['get', 'get', 'get']);
	expect((await me(alice)).did).toBe(did.alice);

	// Nothing of the passkey was kept: no credential, no identity signature.
	const kept = await alice.evaluate(() => Object.keys(localStorage));
	expect(kept.filter((key) => /webauthn|credential/i.test(key))).toEqual([]);
});

test('a browser that kept the passkey asks once after a reload, and keeps no signing key', async () => {
	await bob.reload();
	await expect(bob.getByTestId('start')).toBeVisible();
	expect(await takeCeremonies(bob)).toEqual([]);

	await answerStartCard(bob, { who: 'passkey-use', button: 'start-open' });
	const asked = await takeCeremonies(bob);
	// The PRF output the signing key comes from. The rest was kept.
	expect(asked.map(({ kind, prf }) => ({ kind, prf }))).toEqual([{ kind: 'get', prf: true }]);
	expect(await me(bob)).toEqual({ did: did.bob, name: 'Bob' });

	// The signing key lives in memory: no keystore on this device.
	const databases = await bob.evaluate(async () =>
		(await indexedDB.databases()).map((database) => String(database.name))
	);
	expect(databases.filter((name) => /keystore/i.test(name))).toEqual([]);

	// And what this session writes is still Bob's.
	await expect.poll(() => textOf(bob, project.sheet)).toBe('from Alice. Bob. Carol.');
	await type(bob, ' Again.');
	await ask(bob, 'settled');
	await expect.poll(() => textOf(carol, project.sheet)).toBe('from Alice. Bob. Carol. Again.');
	const newest = (await versionsOf(carol))[0];
	expect(newest.name).toBe('Bob');
	expect((await ask(carol, 'getAuthor', newest.author)).did).toBe(did.bob);
});
