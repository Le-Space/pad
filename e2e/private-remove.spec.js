// What this measures: removing a member of a private project (milestone 4,
// step 3).
//
// Decided for milestone 4: removing a member moves the project. The creator's
// browser makes a new private project with a new key, lets the remaining
// members in without asking them again, and carries every sheet over as it
// stands. The project left behind keeps a hint of where it went, sealed for
// each remaining member only; the removed member learns that it was closed,
// not where it went. The old link shows the hint and a button, and the old
// project stays readable and is written no more. Carried text has no author
// colour. None of it costs a passkey prompt.
//
// Alice creates a project and lets Bob and Carol in; Bob writes. Alice
// removes Carol, and her page moves to the new project. Bob's page, still on
// the old one, says it moved and takes him there at a click; he writes and
// Alice reads him. Carol's page says the project was closed; the new project,
// opened by its address, stays locked for her. Bob comes back on a browser
// that kept nothing, by the old link, with Alice away, and finds his way.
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
/** The old project's link and database id, the new one's, the first sheet, the DIDs. */
const project = { hash: '', old: '', moved: '', sheet: '', bob: '', carol: '' };

const ALICE_WROTE = 'Sealed words from Alice.';
const BOB_WROTE = ' And from Bob.';
const BOB_MOVED = ' Bob, moved along.';

/** @param {import('@playwright/test').Browser} browser */
async function newBrowser(browser) {
	const context = await browser.newContext();
	contexts.push(context);
	const page = await context.newPage();
	await recordCeremonies(page);
	await addVirtualAuthenticator(page);
	return page;
}

/** @param {Page} page the database id its address bar names */
async function databaseOf(page) {
	return new URLSearchParams(new URL(page.url()).hash.slice(1)).get('db');
}

/**
 * @param {Page} page
 * @returns {Promise<Buffer[]>}
 */
async function rawValues(page) {
	/** @type {string[]} */
	const values = await ask(page, 'getRawValues');
	return values.map((value) => Buffer.from(value, 'base64'));
}

/**
 * Open the project's link, ask, and be let in by Alice.
 *
 * @param {Page} page
 * @param {string} name
 */
async function askAndBeLetIn(page, name) {
	await page.goto(`/${project.hash}`);
	await answerStartCard(page, { who: 'passkey-create', name, button: 'start-open' });
	const { did } = await ask(page, 'getMe');
	await page.getByTestId('ask-access').click();
	const request = alice.locator(`[data-testid="access-request"][data-did="${did}"]`);
	await expect(request).toHaveCount(1, { timeout: 90_000 });
	await request.getByTestId('access-let-in').click();
	await expect
		.poll(() => ask(page, 'getAccess'), { timeout: 90_000, intervals: [1_000] })
		.toBe('member');
	return /** @type {string} */ (did);
}

test.beforeAll(async ({ browser }) => {
	[alice, bob, carol] = await Promise.all([
		newBrowser(browser),
		newBrowser(browser),
		newBrowser(browser)
	]);
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('Alice starts a private project and lets Bob and Carol in; Bob writes', async () => {
	await alice.goto('/');
	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		keep: true,
		kind: 'private',
		button: 'start-new'
	});
	project.hash = new URL(alice.url()).hash;
	project.old = /** @type {string} */ (await databaseOf(alice));
	project.sheet = /** @type {string} */ (new URLSearchParams(project.hash.slice(1)).get('sheet'));
	await alice.getByTestId('sheet-text').click();
	await alice.keyboard.insertText(ALICE_WROTE);
	await ask(alice, 'settled');

	project.bob = await askAndBeLetIn(bob, 'Bob');
	project.carol = await askAndBeLetIn(carol, 'Carol');

	await expect.poll(() => textOf(bob, project.sheet), { timeout: 60_000 }).toBe(ALICE_WROTE);
	await type(bob, BOB_WROTE);
	await ask(bob, 'settled');
	await expect
		.poll(() => textOf(alice, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);
	await expect
		.poll(() => textOf(carol, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);
	await relayHoldsWhatThisBrowserHas(alice);
	await takeCeremonies(alice);
	await takeCeremonies(bob);
	await takeCeremonies(carol);
});

test('Alice removes Carol: her page moves to a new project with every sheet, at no prompt', async () => {
	await alice.getByTestId('members-open').click();
	await expect(alice.getByTestId('member')).toHaveCount(2);
	const carolsRow = alice.locator(`[data-testid="member"][data-did="${project.carol}"]`);
	await expect(carolsRow.getByTestId('member-name')).toHaveText('Carol');
	await carolsRow.getByTestId('member-remove').click();
	await expect(carolsRow.getByTestId('remove-explained')).toContainText('new key');
	await carolsRow.getByTestId('remove-confirm').click();

	await expect.poll(() => databaseOf(alice), { timeout: 60_000 }).not.toBe(project.old);
	project.moved = /** @type {string} */ (await databaseOf(alice));
	expect(project.moved).toMatch(/^zdpu/);
	expect(await ask(alice, 'isCreator')).toBe(true);
	expect(await ask(alice, 'getMoved')).toBeNull();
	await expect
		.poll(() => textOf(alice, project.sheet), { timeout: 30_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);
	expect(await takeCeremonies(alice)).toEqual([]);

	// Bob came along, Carol did not.
	await alice.getByTestId('members-open').click();
	await expect(alice.getByTestId('member')).toHaveCount(1);
	await expect(alice.getByTestId('member')).toHaveAttribute('data-did', project.bob);
	expect(await ask(alice, 'mayWrite', project.bob)).toBe(true);
	expect(await ask(alice, 'mayWrite', project.carol)).toBe(false);

	// The sheet says where it came from, and its text is nobody's colour.
	/** @type {{ carried: string | null }[]} */
	const versions = await ask(alice, 'getVersions', project.sheet);
	expect(versions.length).toBeGreaterThan(0);
	expect(versions.every((version) => version.carried === project.old)).toBe(true);
	expect(await ask(alice, 'getColours', project.sheet)).toEqual([]);

	await relayHoldsWhatThisBrowserHas(alice);
	for (const value of await rawValues(alice)) {
		expect(value.includes(ALICE_WROTE)).toBe(false);
		expect(value.includes(BOB_WROTE.trim())).toBe(false);
	}
});

test('Bob’s page, still on the old project, says it moved and takes him there at a click', async () => {
	const moved = bob.getByTestId('moved');
	await expect(moved).toHaveAttribute('data-follows', 'true', { timeout: 90_000 });
	// Read, and written no more.
	await expect(bob.getByTestId('sheet-text')).toHaveAttribute('contenteditable', 'false');
	// What is only read is not formatted either, but looked at in both views.
	await expect(bob.getByTestId('format-bold')).toHaveCount(0);
	await expect(bob.getByTestId('view-markdown')).toBeVisible();
	await expect(bob.getByTestId('add-sheet')).toHaveCount(0);

	await bob.getByTestId('moved-follow').click();
	await expect.poll(() => databaseOf(bob), { timeout: 30_000 }).toBe(project.moved);
	await expect
		.poll(() => ask(bob, 'getAccess'), { timeout: 90_000, intervals: [1_000] })
		.toBe('member');
	await expect
		.poll(() => textOf(bob, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);
	expect(await takeCeremonies(bob)).toEqual([]);

	await type(bob, BOB_MOVED);
	await ask(bob, 'settled');
	await expect
		.poll(() => textOf(alice, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE + BOB_MOVED);
	await relayHoldsWhatThisBrowserHas(bob);
});

test('Carol’s page says the project was closed, and the new one stays locked for her', async () => {
	await expect(carol.getByTestId('moved')).toHaveAttribute('data-follows', 'false', {
		timeout: 90_000
	});
	await expect(carol.getByTestId('moved-closed')).toBeVisible();
	await expect(carol.getByTestId('moved-follow')).toHaveCount(0);
	expect(await ask(carol, 'getMoved')).toEqual({ to: null });
	// What she could read, she still reads.
	expect(await textOf(carol, project.sheet)).toBe(ALICE_WROTE + BOB_WROTE);
	// The hint is in the old project at the relay too: Bob finds it there later.
	await relayHoldsWhatThisBrowserHas(carol);

	await carol.goto('/robots.txt');
	await carol.goto(`/#db=${project.moved}`);
	await answerStartCard(carol, { who: 'passkey-use', button: 'start-open' });
	await expect(carol.getByTestId('locked')).toBeVisible();
	await carol.waitForTimeout(10_000);
	expect(await ask(carol, 'getAccess')).toBe('locked');
	expect(await ask(carol, 'getSheets')).toEqual([]);
});

test('Bob comes back on a browser that kept nothing, by the old link, with Alice away', async () => {
	await alice.goto('/robots.txt');
	await forgetThisDevice(bob);
	await bob.goto(`/${project.hash}`);
	await answerStartCard(bob, { who: 'passkey-use', keep: false, button: 'start-open' });
	await takeCeremonies(bob);

	await expect(bob.getByTestId('moved')).toHaveAttribute('data-follows', 'true', {
		timeout: 120_000
	});
	await bob.getByTestId('moved-follow').click();
	// In the new project before asking anything: Bob is a member of the old
	// one too, and its session answers until the new one has taken over.
	await expect.poll(() => databaseOf(bob), { timeout: 60_000 }).toBe(project.moved);
	// A browser that kept nothing gets the new project from the relay alone.
	await expect
		.poll(() => ask(bob, 'getAccess'), { timeout: 120_000, intervals: [1_000] })
		.toBe('member');
	await expect
		.poll(() => textOf(bob, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE + BOB_MOVED);
	expect(await takeCeremonies(bob)).toEqual([]);
});
