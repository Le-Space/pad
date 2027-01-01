// What this measures: each author's text in the colour of their passkey, and
// what a forger can and cannot do to it.
//
// Alice and Bob write with passkeys, Carol without. Then Bob writes, under his
// own valid signature, text that claims Alice's client ID: from then on that
// client ID is nobody's, in every browser (decided for milestone 3).
import { expect, test } from '@playwright/test';
import { answerStartCard, ask, connectedDirectly, textOf, type } from './support/pad.mjs';
import { addVirtualAuthenticator } from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {{ from: number, to: number, did: string }} ColourRange */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;
/** @type {Page} */
let bob;
/** @type {Page} */
let carol;
/** @type {string} */
let sheet;
/** @type {{ alice: string, bob: string }} */
const did = { alice: '', bob: '' };
/** Alice's client ID on the sheet, until Bob writes under it. */
let takenClient = 0;

const HERS = 'Alice wrote this. ';
const HIS = 'Bob wrote this. ';
const THEIRS = 'Carol wrote this.';

/**
 * @param {Page} page
 * @returns {Promise<ColourRange[]>}
 */
const coloursOf = (page) => ask(page, 'getColours', sheet);

/**
 * The text of the marks for one author, as the page shows it.
 *
 * @param {Page} page
 * @param {string} author
 */
async function markedFor(page, author) {
	const marks = page.locator(`.cm-content .author-mark[data-author="${author}"]`);
	return (await marks.allTextContents()).join('');
}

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
	const hash = await alice.evaluate(() => location.hash);
	sheet = /** @type {string} */ (new URLSearchParams(hash.slice(1)).get('sheet'));

	await bob.goto(`/${hash}`);
	await answerStartCard(bob, { who: 'passkey-create', name: 'Bob', button: 'start-open' });
	await carol.goto(`/${hash}`);
	await answerStartCard(carol, { who: 'anonymous', button: 'start-open' });

	did.alice = (await ask(alice, 'getMe')).did;
	did.bob = (await ask(bob, 'getMe')).did;

	await connectedDirectly(alice, bob);
	await connectedDirectly(alice, carol);
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test("each author's text has their passkey's colour, in every browser", async () => {
	await ask(alice, 'settled');
	await type(alice, HERS);
	await ask(alice, 'settled');
	await expect.poll(() => textOf(bob, sheet)).toBe(HERS);
	await type(bob, HIS);
	await ask(bob, 'settled');
	await expect.poll(() => textOf(carol, sheet)).toBe(HERS + HIS);
	await type(carol, THEIRS);
	await ask(carol, 'settled');

	const expected = [
		{ from: 0, to: HERS.length, did: did.alice },
		{ from: HERS.length, to: HERS.length + HIS.length, did: did.bob }
	];
	for (const page of [alice, bob, carol]) {
		await expect.poll(() => textOf(page, sheet)).toBe(HERS + HIS + THEIRS);
		// Carol's text has no colour: she wrote without a passkey.
		await expect.poll(() => coloursOf(page)).toEqual(expected);
	}

	// And on screen, with the name and the DID in the tooltip.
	await expect.poll(() => markedFor(carol, did.alice)).toBe(HERS);
	await expect.poll(() => markedFor(carol, did.bob)).toBe(HIS);
	const hers = carol.locator(`.cm-content .author-mark[data-author="${did.alice}"]`).first();
	await expect(hers).toHaveAttribute('title', new RegExp(`“Alice” ${did.alice.slice(-8)}`));
});

test('the switch takes the colours away and brings them back', async () => {
	await expect(carol.getByTestId('colours-toggle')).toHaveAttribute('aria-pressed', 'true');
	await carol.getByTestId('colours-toggle').click();
	await expect(carol.getByTestId('colours-toggle')).toHaveText('Colours off');
	await expect(carol.locator('.cm-content .author-mark')).toHaveCount(0);

	await carol.getByTestId('colours-toggle').click();
	await expect(carol.getByTestId('colours-toggle')).toHaveText('Colours on');
	await expect.poll(() => markedFor(carol, did.alice)).toBe(HERS);
});

test("text that claims somebody else's client ID takes their colour away, and gets none", async () => {
	const hers = /** @type {number} */ (await ask(alice, 'getClientId', sheet));
	takenClient = hers;
	// Bob signs it with his own passkey; nothing stops him from writing it.
	await ask(bob, 'forgeUnder', sheet, hers, ' FORGED');

	for (const page of [alice, bob, carol]) {
		await expect.poll(() => textOf(page, sheet)).toBe(`${HERS + HIS + THEIRS} FORGED`);
		await expect.poll(() => ask(page, 'getOwner', sheet, hers)).toBeNull();
		// Bob keeps the colour of what he wrote under his own client ID. Alice's
		// text and the forged text have none, also in Alice's own browser.
		await expect
			.poll(() => coloursOf(page))
			.toEqual([{ from: HERS.length, to: HERS.length + HIS.length, did: did.bob }]);
	}
	await expect.poll(() => markedFor(carol, did.alice)).toBe('');
	await expect.poll(() => markedFor(alice, did.alice)).toBe('');
});

test('the author whose client ID was taken writes on under a new one, in their colour again', async () => {
	// Yjs moved Alice's sheet to a new client ID when the forged text arrived.
	expect(await ask(alice, 'getClientId', sheet)).not.toBe(takenClient);

	await type(alice, ' Again.');
	await ask(alice, 'settled');
	const text = `${HERS + HIS + THEIRS} FORGED Again.`;
	const end = text.length;
	for (const page of [alice, bob, carol]) {
		await expect.poll(() => textOf(page, sheet)).toBe(text);
		await expect
			.poll(() => coloursOf(page))
			.toEqual([
				{ from: HERS.length, to: HERS.length + HIS.length, did: did.bob },
				{ from: end - ' Again.'.length, to: end, did: did.alice }
			]);
	}
});
