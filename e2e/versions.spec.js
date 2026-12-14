// What this measures: versions read from the log, and a restore that travels.
//
// The path is a direct connection between two browsers, as in
// two-browsers.spec.js. The last test asks the relay's copy instead: a
// browser that was not there reads an old version from what the relay holds.
import { expect, test } from '@playwright/test';
import {
	ask,
	connectedDirectly,
	connectionsToOthers,
	openProject,
	relayHoldsWhatThisBrowserHas,
	startProject,
	textOf,
	type
} from './support/pad.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {{ hash: string, at: number, author: string, restores: string | null }} Version */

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
/** The versions after each of the three things Alice wrote, oldest first. */
/** @type {string[]} */
const wrote = [];

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Version[]>}
 */
const versionsOf = (page) => ask(page, 'getVersions', project.sheet);

/**
 * Open the versions, choose one and restore it, all through the page.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} hash
 */
async function restoreThroughThePage(page, hash) {
	await page.getByTestId('history-open').click();
	await page.locator(`[data-testid="version"][data-hash="${hash}"]`).click();
	await expect(page.getByTestId('version-text')).toBeVisible();
	await page.getByTestId('version-restore').click();
	// Restoring closes the versions and shows the sheet again.
	await expect(page.getByTestId('sheet-text')).toBeVisible();
	await ask(page, 'settled');
}

test.beforeAll(async ({ browser }) => {
	aliceContext = await browser.newContext();
	bobContext = await browser.newContext();
	alice = await aliceContext.newPage();
	bob = await bobContext.newPage();

	project = await startProject(alice);
	// The title is a version of its own, so wait for it before typing.
	await ask(alice, 'settled');
	for (const words of ['one', ' two', ' three']) {
		await type(alice, words);
		await ask(alice, 'settled');
		wrote.push((await versionsOf(alice))[0].hash);
	}

	await openProject(bob, project.hash);
	await connectedDirectly(alice, bob);
	await expect.poll(() => textOf(bob, project.sheet)).toBe('one two three');
});

test.afterAll(async () => {
	await aliceContext?.close();
	await bobContext?.close();
});

test('a browser that came later reads every version from the log', async () => {
	const [hers, his] = [await versionsOf(alice), await versionsOf(bob)];
	// The title, and the three things Alice wrote.
	expect(hers).toHaveLength(4);
	expect(his.map((version) => version.hash)).toEqual(hers.map((version) => version.hash));
	expect(hers.slice(0, 3).map((version) => version.hash)).toEqual([...wrote].reverse());

	expect(await ask(bob, 'getVersionText', project.sheet, wrote[0])).toBe('one');
	expect(await ask(bob, 'getVersionText', project.sheet, wrote[1])).toBe('one two');
	expect(await ask(bob, 'getVersionText', project.sheet, wrote[2])).toBe('one two three');
	// Before anything was typed the sheet was empty.
	expect(await ask(bob, 'getVersionText', project.sheet, hers[3].hash)).toBe('');
});

test('the page shows a version as it was, and the sheet stays as it is', async () => {
	await bob.getByTestId('history-open').click();
	await expect(bob.getByTestId('version')).toHaveCount(4);
	await bob.locator(`[data-testid="version"][data-hash="${wrote[0]}"]`).click();
	await expect(bob.getByTestId('version-text')).toHaveText('one');
	await bob.getByTestId('history-close').click();

	await expect(bob.getByTestId('sheet-text')).toBeVisible();
	expect(await textOf(bob, project.sheet)).toBe('one two three');
	expect(await versionsOf(bob)).toHaveLength(4);
});

test('restoring in one browser changes the other, and adds to the log without rewriting it', async () => {
	const before = await versionsOf(alice);

	await restoreThroughThePage(bob, wrote[0]);

	await expect.poll(() => textOf(bob, project.sheet)).toBe('one');
	await expect.poll(() => textOf(alice, project.sheet)).toBe('one');

	await expect.poll(async () => (await versionsOf(alice)).length).toBe(5);
	const [hers, his] = [await versionsOf(alice), await versionsOf(bob)];
	expect(his.map((version) => version.hash)).toEqual(hers.map((version) => version.hash));
	// The newest version says what it went back to, and what was there stays.
	expect(hers[0].restores).toBe(wrote[0]);
	expect(hers.slice(1)).toEqual(before);
	// The text before the restore is still a version, and reads as it did.
	expect(await ask(alice, 'getVersionText', project.sheet, wrote[2])).toBe('one two three');

	// And the page says so in the other browser.
	await alice.getByTestId('history-open').click();
	await expect(alice.getByTestId('version-restores')).toHaveCount(1);
	await expect(alice.getByTestId('version-restores')).toHaveAttribute('data-restores', wrote[0]);
	await alice.getByTestId('history-close').click();
});

test('a restore can be undone by restoring what was there before it', async () => {
	await restoreThroughThePage(alice, wrote[2]);

	await expect.poll(() => textOf(alice, project.sheet)).toBe('one two three');
	await expect.poll(() => textOf(bob, project.sheet)).toBe('one two three');
	await expect.poll(async () => (await versionsOf(bob)).length).toBe(6);
	expect((await versionsOf(bob))[0].restores).toBe(wrote[2]);
});

test('restoring while the other one types keeps what was typed', async () => {
	// Bob goes back to "one two" while Alice writes at the very start.
	await Promise.all([
		restoreThroughThePage(bob, wrote[1]),
		type(alice, '>> ', { at: 'start', delay: 20 })
	]);
	await ask(alice, 'settled');

	await expect.poll(() => textOf(alice, project.sheet)).toBe('>> one two');
	await expect.poll(() => textOf(bob, project.sheet)).toBe('>> one two');
	for (const page of [alice, bob]) expect((await ask(page, 'getProject')).refused).toBe(0);
});

test('a browser that was never there reads an old version from what the relay holds', async ({
	browser
}) => {
	// Everything but the title was written long after the relay first synced
	// this project, so its record of the project names an old entry. Ask it
	// for the newest ones instead, and let the authors go once it has them.
	await relayHoldsWhatThisBrowserHas(alice);
	const count = (await versionsOf(alice)).length;
	await aliceContext.close();
	await bobContext.close();

	const carolContext = await browser.newContext();
	const carol = await carolContext.newPage();
	await openProject(carol, project.hash);
	await expect.poll(() => textOf(carol, project.sheet), { timeout: 90_000 }).toBe('>> one two');
	// Nobody but the relay is there to have given it to her.
	expect(await connectionsToOthers(carol)).toEqual([]);

	await expect.poll(async () => (await versionsOf(carol)).length).toBe(count);
	expect(await ask(carol, 'getVersionText', project.sheet, wrote[0])).toBe('one');
	expect(await ask(carol, 'getVersionText', project.sheet, wrote[2])).toBe('one two three');
	await carolContext.close();
});
