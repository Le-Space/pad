// What this measures: letting members into a private project (milestone 4,
// step 2), by request and approval.
//
// Decided for milestone 4: whoever has the link asks; the creator alone lets
// them in, with one click; and a request travels live only, over gossipsub,
// while both have the project open -- nothing of it is kept at the relay.
// What the creator answers is kept: a write permission in the access
// controller and the project key, sealed to the newcomer's passkey, in the
// log. So a member gets in again later without the creator.
//
// Alice creates a project. Bob opens her link while she is away, and asks:
// his request waits on his page. Alice comes back, sees it with the code
// Bob's page shows, and lets him in. Bob reads and writes. Carol asks too and
// is dismissed. Bob comes back on a browser that kept nothing, with Alice away.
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
/** The project's link and its first sheet; Bob's and Carol's DIDs. */
const project = { hash: '', sheet: '', bob: '', carol: '' };

/** What a page needs in a test to copy a link, and to look at what it copied. */
const CLIPBOARD = ['clipboard-read', 'clipboard-write'];

const ALICE_WROTE = 'Sealed words from Alice.';
const BOB_WROTE = ' And from Bob.';
const BOB_AGAIN = ' Bob, back.';

/** @param {import('@playwright/test').Browser} browser */
async function newBrowser(browser) {
	const context = await browser.newContext({ permissions: CLIPBOARD });
	contexts.push(context);
	const page = await context.newPage();
	await recordCeremonies(page);
	await addVirtualAuthenticator(page);
	return page;
}

/**
 * The page's project log, as the relay holds it: every value, raw.
 *
 * @param {Page} page
 * @returns {Promise<Buffer[]>}
 */
async function rawValues(page) {
	/** @type {string[]} */
	const values = await ask(page, 'getRawValues');
	return values.map((value) => Buffer.from(value, 'base64'));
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

test('Alice starts a private project and writes in it', async () => {
	await alice.goto('/');
	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		keep: true,
		kind: 'private',
		button: 'start-new'
	});
	expect(await takeCeremonies(alice)).toHaveLength(3);
	project.hash = new URL(alice.url()).hash;
	project.sheet = /** @type {string} */ (new URLSearchParams(project.hash.slice(1)).get('sheet'));
	expect(await ask(alice, 'isCreator')).toBe(true);

	await alice.getByTestId('sheet-text').click();
	await alice.keyboard.insertText(ALICE_WROTE);
	await ask(alice, 'settled');
	await relayHoldsWhatThisBrowserHas(alice);
});

test('the link is copied, and the page says what it takes besides', async () => {
	await expect(alice.getByTestId('invite')).toHaveCount(0);
	// A browser that refuses: said, and the same link is in the address bar.
	await alice.context().clearPermissions();
	await alice.getByTestId('copy-link').click();
	await expect(alice.getByTestId('copy-failed')).toContainText('address bar');
	await expect(alice.getByTestId('copy-link')).toHaveText('Copy link');
	await expect(alice.getByTestId('invite')).toBeVisible();

	await alice.context().grantPermissions(CLIPBOARD);
	await alice.getByTestId('copy-link').click();
	await expect(alice.getByTestId('copy-link')).toHaveText('Copied');
	await expect(alice.getByTestId('copy-failed')).toHaveCount(0);
	expect(await alice.evaluate(() => navigator.clipboard.readText())).toBe(alice.url());
	await expect(alice.getByTestId('invite')).toContainText('The link alone opens nothing');
	await expect(alice.getByTestId('invite')).toContainText('You click “Let in”');
	await alice.getByTestId('invite-close').click();
	await expect(alice.getByTestId('invite')).toHaveCount(0);
	await expect(alice).toHaveTitle('pad');
});

test('Bob asks while Alice is away: his request waits on his page, at no prompt', async () => {
	await alice.goto('/robots.txt');

	await bob.goto(`/${project.hash}`);
	await expect(bob.getByTestId('start-private-link')).toContainText('ask its creator');
	await answerStartCard(bob, { who: 'passkey-create', name: 'Bob', button: 'start-open' });
	expect(await takeCeremonies(bob)).toHaveLength(3);
	project.bob = (await ask(bob, 'getMe')).did;

	await expect(bob.getByTestId('locked')).toBeVisible();
	expect(await ask(bob, 'isCreator')).toBe(false);
	const code = /** @type {string} */ (await bob.getByTestId('access-code').textContent());
	expect(code.replaceAll(' ', '')).toBe(project.bob.slice(-16));

	await bob.getByTestId('ask-access').click();
	await expect(bob.getByTestId('asked')).toHaveAttribute('data-creator-here', 'false');
	// Asking signs with the key the passkey already gave this session.
	expect(await takeCeremonies(bob)).toEqual([]);
	expect(await ask(bob, 'getAccess')).toBe('locked');
});

test('Alice comes back and sees the request, with the code Bob’s page shows', async () => {
	await alice.goto(`/${project.hash}`);
	await answerStartCard(alice, { who: 'passkey-use', button: 'start-open' });
	expect(await takeCeremonies(alice)).toHaveLength(1);
	await expect.poll(() => textOf(alice, project.sheet), { timeout: 60_000 }).toBe(ALICE_WROTE);

	const request = alice.getByTestId('access-request');
	await expect(request).toHaveCount(1, { timeout: 90_000 });
	await expect(request).toHaveAttribute('data-did', project.bob);
	await expect(request.getByTestId('access-request-name')).toHaveText('Bob');
	await expect(request.getByTestId('access-request-code')).toHaveText(
		/** @type {string} */ (await bob.getByTestId('access-code').textContent())
	);
	await expect(bob.getByTestId('asked')).toHaveAttribute('data-creator-here', 'true', {
		timeout: 30_000
	});
	expect(await ask(alice, 'mayWrite', project.bob)).toBe(false);

	// Seen from another tab, and without his name.
	await expect(alice).toHaveTitle('(1) request to be let in · pad');
	// A link copied now does not put its explanation in front of the request.
	await alice.getByTestId('copy-link').click();
	await expect(alice.getByTestId('copy-link')).toHaveText('Copied');
	await expect(alice.getByTestId('invite')).toHaveCount(0);
	await expect(bob).toHaveTitle('pad');
});

test('Alice lets Bob in: he reads what she wrote, writes, and she reads him', async () => {
	await alice.getByTestId('access-let-in').click();
	// Off the list at once; the permission and the grant follow.
	await expect(alice.getByTestId('access-requests')).toHaveCount(0);
	await expect(alice).toHaveTitle('pad');
	await expect(alice.getByTestId('invite')).toHaveCount(0);
	await expect.poll(() => ask(alice, 'mayWrite', project.bob), { timeout: 30_000 }).toBe(true);
	// Letting in takes the key's bytes from Alice's own grant: no prompt.
	expect(await takeCeremonies(alice)).toEqual([]);

	await expect
		.poll(() => ask(bob, 'getAccess'), { timeout: 90_000, intervals: [1_000] })
		.toBe('member');
	await expect(bob.getByTestId('locked')).toHaveCount(0);
	await expect.poll(() => textOf(bob, project.sheet), { timeout: 60_000 }).toBe(ALICE_WROTE);
	expect(await ask(bob, 'getWaiting')).toBe(0);

	await type(bob, BOB_WROTE);
	await ask(bob, 'settled');
	await expect
		.poll(() => textOf(alice, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);
	// The relay took Bob's entries in: it, too, sees his permission.
	await relayHoldsWhatThisBrowserHas(bob);
	for (const value of await rawValues(bob)) {
		expect(value.includes(BOB_WROTE.trim())).toBe(false);
		expect(value.includes(ALICE_WROTE)).toBe(false);
	}
	// Two grants now, both from Alice: hers and Bob's.
	expect((await rawValues(bob)).filter((value) => value.includes('grant'))).toHaveLength(2);
	expect(await takeCeremonies(bob)).toEqual([]);

	// Bob may send the link on, and cannot let anybody in himself.
	await bob.getByTestId('copy-link').click();
	await expect(bob.getByTestId('invite')).toContainText('Only the person who started this project');
	await bob.getByTestId('invite-close').click();
});

test('Carol asks too and Alice dismisses her; Bob, a member, lets nobody in', async () => {
	await carol.goto(`/${project.hash}`);
	await answerStartCard(carol, { who: 'passkey-create', name: 'Carol', button: 'start-open' });
	project.carol = (await ask(carol, 'getMe')).did;
	await carol.getByTestId('ask-access').click();

	const request = alice.getByTestId('access-request');
	await expect(request).toHaveCount(1, { timeout: 90_000 });
	await expect(request).toHaveAttribute('data-did', project.carol);
	// Bob's page hears no requests: only the creator's session listens.
	expect(await ask(bob, 'isCreator')).toBe(false);
	expect(await ask(bob, 'getRequests')).toEqual([]);
	await expect(bob.getByTestId('access-requests')).toHaveCount(0);

	await request.getByTestId('access-dismiss').click();
	await expect(alice.getByTestId('access-requests')).toHaveCount(0);
	// Carol's page keeps asking; Alice's passes over her.
	await carol.waitForTimeout(12_000);
	expect(await ask(alice, 'getRequests')).toEqual([]);
	expect(await ask(carol, 'getAccess')).toBe('locked');
	expect(await ask(alice, 'mayWrite', project.carol)).toBe(false);
	expect(await ask(carol, 'getSheets')).toEqual([]);
});

test('Bob comes back on a browser that kept nothing, with Alice away, and is still a member', async () => {
	await alice.goto('/robots.txt');
	await forgetThisDevice(bob);
	await bob.goto(`/${project.hash}`);
	await answerStartCard(bob, { who: 'passkey-use', keep: false, button: 'start-open' });
	expect(await takeCeremonies(bob)).toHaveLength(3);

	await expect
		.poll(() => ask(bob, 'getAccess'), { timeout: 120_000, intervals: [1_000] })
		.toBe('member');
	await expect
		.poll(() => textOf(bob, project.sheet), { timeout: 60_000 })
		.toBe(ALICE_WROTE + BOB_WROTE);

	await type(bob, BOB_AGAIN);
	await ask(bob, 'settled');
	await relayHoldsWhatThisBrowserHas(bob);
});

test('without a passkey that has PRF, the locked page says how to ask', async () => {
	await forgetThisDevice(carol);
	await carol.goto(`/${project.hash}`);
	await answerStartCard(carol, { who: 'anonymous', button: 'start-open' });

	await expect(carol.getByTestId('locked')).toBeVisible();
	await expect(carol.getByTestId('cannot-ask')).toContainText('PRF');
	await expect(carol.getByTestId('ask-access')).toHaveCount(0);
});
