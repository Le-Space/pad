import { expect, test } from '@playwright/test';
import { ask, connectedDirectly, openProject, startProject, textOf, type } from './support/pad.mjs';

/**
 * Two browsers, one project.
 *
 * The path measured here is the direct one: every test starts only after the
 * two browsers hold an unlimited connection to each other. Over that, a new
 * entry travels on gossipsub and older ones by OrbitDB's heads exchange. What
 * a relay alone delivers is `fresh-device.spec.js`.
 */
test.describe.configure({ mode: 'serial' });

/** @type {import('@playwright/test').BrowserContext} */
let aliceContext;
/** @type {import('@playwright/test').BrowserContext} */
let bobContext;
/** @type {import('@playwright/test').Page} */
let alice;
/** @type {import('@playwright/test').Page} */
let bob;
/** @type {{ hash: string, words: string, sheet: string }} */
let project;

test.beforeAll(async ({ browser }) => {
	aliceContext = await browser.newContext();
	bobContext = await browser.newContext();
	alice = await aliceContext.newPage();
	bob = await bobContext.newPage();
});

test.afterAll(async () => {
	await aliceContext?.close();
	await bobContext?.close();
});

test('a second browser opens the link and both write on one sheet', async () => {
	project = await startProject(alice);
	await type(alice, 'Alice was here.');

	await openProject(bob, project.hash);
	await connectedDirectly(alice, bob);

	// What was written before Bob came.
	await expect.poll(() => textOf(bob, project.sheet)).toBe('Alice was here.');
	await expect(bob.getByTestId('sheet-text')).toContainText('Alice was here.');

	// And back.
	await type(bob, ' Bob too.');
	await expect.poll(() => textOf(alice, project.sheet)).toBe('Alice was here. Bob too.');
	await expect(alice.getByTestId('sheet-text')).toContainText('Alice was here. Bob too.');

	// Both opened the same database: the three words were enough.
	const [a, b] = await Promise.all([ask(alice, 'getProject'), ask(bob, 'getProject')]);
	expect(b.address).toBe(a.address);
	expect(a.refused + b.refused).toBe(0);
});

test('typing at the same moment loses nothing', async () => {
	const before = await textOf(alice, project.sheet);
	const fromAlice = 'First the agenda, then the minutes, then the open questions. ';
	const fromBob = ' And at the very end a list of who brings what to the meeting.';

	// At the same time, at the two ends of the same sheet, key by key.
	await Promise.all([
		type(alice, fromAlice, { at: 'start', delay: 25 }),
		type(bob, fromBob, { at: 'end', delay: 25 })
	]);

	const expected = fromAlice + before + fromBob;
	await expect.poll(() => textOf(alice, project.sheet)).toBe(expected);
	await expect.poll(() => textOf(bob, project.sheet)).toBe(expected);
});

test('typing at the same moment in the same place keeps both, the same on both sides', async () => {
	const before = /** @type {string} */ (await textOf(alice, project.sheet));
	const fromAlice = '[alice writes this run of text]';
	const fromBob = '[bob writes that run of text]';

	await Promise.all([
		type(alice, fromAlice, { at: 'end', delay: 25 }),
		type(bob, fromBob, { at: 'end', delay: 25 })
	]);

	await expect
		.poll(async () => (await textOf(alice, project.sheet))?.length)
		.toBe(before.length + fromAlice.length + fromBob.length);
	await Promise.all([ask(alice, 'settled'), ask(bob, 'settled')]);
	await expect
		.poll(async () => (await textOf(bob, project.sheet)) === (await textOf(alice, project.sheet)))
		.toBe(true);

	// Nothing of either is missing. Where the two met, a stretch of one may
	// sit inside the other's: that is what typing into the same spot at once
	// means. What matters is that both browsers show the same.
	const text = /** @type {string} */ (await textOf(alice, project.sheet));
	expect(text.startsWith(before)).toBe(true);
	const tail = text.slice(before.length);
	expect([...tail].sort().join('')).toBe([...(fromAlice + fromBob)].sort().join(''));
});

test('a sheet added and named in one browser appears in the other', async () => {
	await alice.getByTestId('add-sheet').click();
	await expect(alice.getByTestId('sheet-tab')).toHaveCount(2);
	await type(alice, 'This is the second sheet.');

	await expect(bob.getByTestId('sheet-tab')).toHaveCount(2);
	await bob.getByTestId('sheet-tab').nth(1).click();
	await expect(bob.getByTestId('sheet-text')).toContainText('This is the second sheet.');

	// The link in Bob's address bar now names that sheet.
	const second = await bob.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('sheet'));
	expect(second).not.toBe(project.sheet);
	await expect
		.poll(() => textOf(alice, /** @type {string} */ (second)))
		.toBe('This is the second sheet.');

	// A title set by Bob reaches Alice.
	await bob.getByTestId('rename-sheet').click();
	await bob.getByTestId('sheet-title-input').fill('Minutes');
	await bob.getByTestId('sheet-title-input').press('Enter');
	await expect(alice.getByTestId('sheet-tab').nth(1)).toHaveText('Minutes');

	// The first sheet is still what it was.
	await bob.getByTestId('sheet-tab').nth(0).click();
	await expect(bob.getByTestId('sheet-text')).toContainText('Alice was here.');
});
