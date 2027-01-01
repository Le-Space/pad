// What this measures: pad's connection to its person's address book
// (src/lib/contacts/), through the hook, as nothing on the page shows it yet.
//
// The address book is a peer in the test's process, reachable only through the
// relay's circuit, as another browser's tab without a direct connection is. It
// offers sign-in, so a pairing is opened by the passkey's DID and a secret and
// not by pad's peer ID, which is new on every load.
//
// Alice pairs once. Then she comes back on a browser that kept nothing, which
// stands for another device (a virtual authenticator cannot be moved to
// another page): the pairing is there, from the relay, sealed.
//
// How often her passkey is asked is counted: twice for the pairing, not at all
// to see whether the address book is there, once to read from it.
import { expect, test } from '@playwright/test';
import { openAddressBook } from './support/address-book.mjs';
import { answerStartCard, ask, connectionsToOthers, relayHasEntry } from './support/pad.mjs';
import { everythingStored } from './support/stored.mjs';
import {
	addVirtualAuthenticator,
	forgetThisDevice,
	recordCeremonies,
	takeCeremonies
} from './support/webauthn.mjs';

test.describe.configure({ mode: 'serial' });

/** @type {import('@playwright/test').BrowserContext} */
let context;
/** @type {import('@playwright/test').Page} */
let alice;
/** @type {Awaited<ReturnType<typeof openAddressBook>>} */
let book;
/** Alice's peer ID when she paired. */
let pairedAs = '';

test.beforeAll(async ({ browser }) => {
	book = await openAddressBook();
	context = await browser.newContext();
	alice = await context.newPage();
	await recordCeremonies(alice);
	await addVirtualAuthenticator(alice);
});

test.afterAll(async () => {
	await context?.close();
	await book?.close();
});

/** The prompts since the last call, and that every one was answered. */
async function prompts() {
	const asked = await takeCeremonies(alice);
	expect(asked.every(({ kind, prf, ok }) => kind === 'get' && !prf && ok)).toBe(true);
	return asked.length;
}

test('she pairs by an invitation, once the digits on both screens agree', async () => {
	await alice.goto('/');
	await answerStartCard(alice, {
		who: 'passkey-create',
		name: 'Alice',
		keep: true,
		kind: 'open',
		button: 'start-new'
	});
	await takeCeremonies(alice);
	expect(await ask(alice, 'getSharedLog')).toBeNull();
	pairedAs = await ask(alice, 'getPeerId');

	const pairing = ask(alice, 'pairContacts', await book.invite());
	// Not unhandled when an expectation below fails first.
	pairing.catch(() => {});
	await expect.poll(() => ask(alice, 'getContactsCode')).toMatch(/^\d{6}$/);
	expect(book.pending).toHaveLength(1);
	expect(book.pending[0]).toMatchObject({ label: 'pad', peerId: pairedAs });
	const code = /** @type {string} */ (await ask(alice, 'getContactsCode'));
	expect(book.pending[0].sas).toBe(code);
	await book.approve(code);

	expect(await pairing).toMatchObject({ peerId: book.peerId, scopes: ['contacts:app:read'] });
	expect(await prompts()).toBe(2);
	expect(await book.grants()).toHaveLength(1);
	expect((await ask(alice, 'getContactsApps')).apps).toHaveLength(1);
	expect(await prompts()).toBe(0);
});

test('nothing of the pairing lies open on the device', async () => {
	const stored = await everythingStored(alice);
	const [secret, ...others] = await book.secrets();
	expect(secret).toMatch(/^[0-9a-f]{64}$/);
	expect(others).toEqual([]);
	for (const word of [secret, book.peerId, 'contacts:app:read', 'ucep/grants']) {
		expect(stored).not.toContain(word);
		expect(stored).not.toContain(Buffer.from(word).toString('hex'));
	}
});

test('on a browser that kept nothing the pairing holds, under another peer ID', async () => {
	/** @type {{ address: string, heads: string[] }} */
	const log = await ask(alice, 'getSharedLog');
	await expect
		.poll(
			async () =>
				(await Promise.all(log.heads.map((h) => relayHasEntry(log.address, h)))).every(Boolean),
			{
				timeout: 120_000,
				intervals: [1_000]
			}
		)
		.toBe(true);

	await forgetThisDevice(alice);
	await alice.goto('/');
	await answerStartCard(alice, { who: 'passkey-use', kind: 'open', button: 'start-new' });
	await takeCeremonies(alice);
	expect(await ask(alice, 'getPeerId')).not.toBe(pairedAs);

	await expect
		.poll(() => ask(alice, 'getPairing'), { timeout: 60_000 })
		.toMatchObject({ pairing: { peerId: book.peerId }, sure: true });
	expect(await ask(alice, 'visitContacts')).toEqual({
		name: 'Contacts (test)',
		url: 'https://contacts.example/'
	});
	expect(await prompts()).toBe(0);

	expect(await ask(alice, 'getContactsApps')).toMatchObject({
		apps: [{ name: 'Erika Mustermann', label: 'Invoices', extensions: ['invoice'] }],
		more: false
	});
	expect(await prompts()).toBe(1);
	expect(await book.grants()).toHaveLength(1);
	expect(book.pending).toHaveLength(1);
	// The path measured: the relay's circuit, and no other peer. How many
	// connections that took says nothing: the library dials again where a direct
	// one might come of it.
	const others = await connectionsToOthers(alice);
	expect(others.length).toBeGreaterThan(0);
	for (const { remotePeer, limited } of others)
		expect({ remotePeer, limited }).toEqual({ remotePeer: book.peerId, limited: true });
});

test('she disconnects, and the address book knows', async () => {
	expect(await ask(alice, 'disconnectContacts')).toEqual({ toldThem: true });
	expect(await book.grants()).toEqual([]);
	expect(await ask(alice, 'getPairing')).toMatchObject({ pairing: null });
	expect(await prompts()).toBe(0);
});
