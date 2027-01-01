import { afterEach, describe, it, expect } from 'vitest';
import { canonicalDidKey } from '@le-space/ucep';
import { createLog, meet } from '../own/shared-log.spec-helpers.js';
import { openSharedStore } from '../own/shared-store.js';
import { SCOPES, openContacts } from './contacts.js';
import { app, fakeAddressBook, fakePasskey, node } from './fake-address-book.spec-helpers.js';
import { passkeyProof } from './passkey-proof.js';
import { ContactsProblem } from './problem.js';

/** A passkey's PRF output, made up. */
const PRF = new Uint8Array(32).fill(7);

/** @type {any[]} */
const nodes = [];
afterEach(async () => {
	await Promise.all(nodes.splice(0).map((one) => one.stop()));
});

/** @param {any} [before] */
async function newNode(before) {
	const one = await node(before);
	nodes.push(one);
	return one;
}

/** @param {Partial<Parameters<typeof fakeAddressBook>[0]>} [options] */
const addressBook = async (options) => fakeAddressBook({ libp2p: await newNode(), ...options });

/**
 * pad on one device, from one load to the next: a new node each time, the
 * same passkey, and the shared store's log if one is given.
 *
 * @param {{ passkey?: Awaited<ReturnType<typeof fakePasskey>>, log?: ReturnType<typeof createLog> }} [device]
 */
async function pad({ passkey, log = createLog() } = {}) {
	const key = passkey ?? (await fakePasskey());
	/** What the passkey was asked for, in order. @type {string[]} */
	const prompts = [];
	const libp2p = await newNode();
	const contacts = openContacts({
		libp2p,
		shared: await openSharedStore(PRF, log.open),
		did: key.did,
		sign: passkeyProof(key, {
			get: key.get,
			before: async (purpose) => void prompts.push(purpose)
		}),
		arriveMs: 50
	});
	return { contacts, prompts, log, passkey: key, libp2p };
}

/**
 * @param {Awaited<ReturnType<typeof pad>>} pad
 * @param {Awaited<ReturnType<typeof addressBook>>} book
 * @param {{ afresh?: boolean }} [options]
 */
async function pair({ contacts }, book, options) {
	return contacts.pair(await book.invite(), { onCode: book.approve, ...options });
}

/** @param {Promise<unknown>} promise */
const kindOf = (promise) =>
	promise.then(
		() => 'no problem',
		(error) => error.kind ?? error
	);

describe('the connection to the address book', () => {
	it('pairs once its person compared the digits, and asks the passkey twice', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		expect(await here.contacts.pairing()).toEqual({ pairing: null, sure: true });

		const pairing = await pair(here, book);
		expect(pairing).toMatchObject({ scopes: [...SCOPES], peerId: book.peerId });
		expect(await here.contacts.pairing()).toEqual({ pairing, sure: true });
		expect(here.prompts).toEqual(['day', 'pairing']);
		expect(book.pending).toHaveLength(1);
		expect(book.pending[0]).toMatchObject({
			label: 'pad',
			did: canonicalDidKey(here.passkey.did),
			scopes: [...SCOPES]
		});
	});

	it('is there after a reload under a new peer ID, and asks the passkey only for the apps', async () => {
		const [before, book] = await Promise.all([pad(), addressBook()]);
		const pairing = await pair(before, book);
		await before.libp2p.stop();

		const after = await pad(before);
		expect(after.libp2p.peerId.toString()).not.toBe(before.libp2p.peerId.toString());
		expect((await after.contacts.pairing()).pairing).toEqual(pairing);
		expect(await after.contacts.visit()).toEqual({
			name: 'Contacts (test)',
			url: 'https://contacts.example/'
		});
		expect(after.prompts).toEqual([]);

		expect(await after.contacts.asksPasskey()).toBe(true);
		const { apps, more } = await after.contacts.apps();
		expect(apps.map(({ name, label }) => [name, label])).toEqual([
			['Contact 1', 'Invoices 1'],
			['Contact 2', 'Invoices 2']
		]);
		expect(more).toBe(false);
		expect(await after.contacts.asksPasskey()).toBe(false);
		await after.contacts.apps();
		expect(after.prompts).toEqual(['day']);
		expect(await book.provider.grants()).toHaveLength(1);
	});

	it('holds on another device of the passkey, once that has heard of it', async () => {
		const [laptop, book] = await Promise.all([pad(), addressBook()]);
		const phone = await pad({ passkey: laptop.passkey });
		phone.log.state.answers = false;
		const pairing = await pair(laptop, book);
		// Nobody has answered the phone yet: no pairing, and no certainty.
		expect(await phone.contacts.pairing()).toEqual({ pairing: null, sure: false });

		meet(laptop.log, phone.log);
		expect(await phone.contacts.pairing()).toEqual({ pairing, sure: true });
		expect((await phone.contacts.apps()).apps).toHaveLength(2);
		expect(phone.prompts).toEqual(['day']);
	});

	it('keeps the secret of the pairing out of the log', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const { grantId } = await pair(here, book);
		const text = here.log.held.map(({ bytes }) => new TextDecoder('latin1').decode(bytes)).join();
		expect(here.log.held.length).toBeGreaterThan(0);
		for (const word of [grantId, 'secretHex', book.peerId, here.passkey.did])
			expect(text).not.toContain(word);
	});

	it('says that the address book is closed, and finds it when it is open again', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		await pair(here, book);
		await book.close();
		const later = await pad(here);
		expect(await kindOf(later.contacts.visit())).toBe('away');
		expect(await kindOf(later.contacts.apps())).toBe('away');
		// The pairing is still there, and nobody was asked to sign for nothing.
		expect((await later.contacts.pairing()).pairing).not.toBeNull();
		expect(later.prompts).toEqual([]);

		await fakeAddressBook({ libp2p: await newNode(book.libp2p), store: book.store });
		expect(await later.contacts.visit()).toMatchObject({ name: 'Contacts (test)' });
	});

	it('finds the address book again at another address, without a new pairing', async () => {
		const [here, book, other] = await Promise.all([pad(), addressBook(), addressBook()]);
		const pairing = await pair(here, book);
		await book.close();
		const moved = await addressBook({ store: book.store });
		expect(moved.peerId).not.toBe(book.peerId);

		// Only the one that proves the pairing, and only a link to an address book.
		expect(await kindOf(here.contacts.findAgain(other.link()))).toBe('unproved');
		for (const text of ['', 'https://example.org/', moved.link().replace('contacts', 'invoice')])
			expect(await kindOf(here.contacts.findAgain(text))).toBe('no-link');
		expect((await here.contacts.pairing()).pairing).toEqual(pairing);

		const found = await here.contacts.findAgain(moved.link());
		expect(found).toEqual({ ...pairing, peerId: moved.peerId });
		expect((await here.contacts.apps()).apps).toHaveLength(2);
		expect(moved.pending).toEqual([]);
		expect(here.prompts).toEqual(['day', 'pairing']);
	});

	it('says when the pairing was ended at the address book', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const { grantId } = await pair(here, book);
		await book.provider.revoke(grantId);
		const later = await pad(here);
		expect(await kindOf(later.contacts.visit())).toBe('unproved');
		expect(later.prompts).toEqual([]);
	});

	it('disconnects at the address book and on every device', async () => {
		const [laptop, book] = await Promise.all([pad(), addressBook()]);
		const phone = await pad({ passkey: laptop.passkey });
		await pair(laptop, book);
		meet(laptop.log, phone.log);
		expect((await phone.contacts.pairing()).pairing).not.toBeNull();

		expect(await phone.contacts.disconnect()).toEqual({ toldThem: true, expired: false });
		// The secret alone ends nothing: the passkey is asked.
		expect(phone.prompts).toEqual(['day']);
		expect(await book.provider.grants()).toEqual([]);
		meet(laptop.log, phone.log);
		expect((await laptop.contacts.pairing()).pairing).toBeNull();
		expect(await kindOf(laptop.contacts.apps())).toBe('not-paired');
	});

	it('disconnects here also while the address book is closed, and says it was not told', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		await pair(here, book);
		await book.close();
		expect(await here.contacts.disconnect()).toEqual({ toldThem: false, expired: false });
		expect((await here.contacts.pairing()).pairing).toBeNull();
	});

	it('disconnects here when the connection has expired, and says that this was why', async () => {
		const [here, book] = await Promise.all([pad(), addressBook({ grantLifetimeMs: 60_000 })]);
		await pair(here, book);
		book.clock.ahead = 61_000;
		expect(await here.contacts.disconnect()).toEqual({ toldThem: false, expired: true });
		expect((await here.contacts.pairing()).pairing).toBeNull();
		expect(await book.provider.grants()).toHaveLength(1);
	});

	it('ends nothing when the passkey prompt for it is stopped', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		await pair(here, book);
		// The next load: this page has not signed in to the address book yet.
		const later = await pad(here);
		here.passkey.refuses = true;
		expect(await kindOf(later.contacts.disconnect())).toBe('passkey');
		expect((await later.contacts.pairing()).pairing).not.toBeNull();
		expect(await book.provider.grants()).toHaveLength(1);

		here.passkey.refuses = false;
		expect(await later.contacts.disconnect()).toEqual({ toldThem: true, expired: false });
		expect(await book.provider.grants()).toEqual([]);
	});

	it('replaces the pairing when it pairs with the same address book again', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const first = await pair(here, book);
		const second = await pair(here, book);
		expect(second.grantId).not.toBe(first.grantId);
		expect(book.pending[1].replaces).toBe(first.grantId);
		expect((await book.provider.grants()).map(({ grantId }) => grantId)).toEqual([second.grantId]);
		expect((await here.contacts.pairing()).pairing).toEqual(second);
	});

	it('pairs afresh where the address book has forgotten the old pairing', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const first = await pair(here, book);
		await book.provider.revoke(first.grantId);
		expect(await kindOf(pair(here, book))).toBe('gone');
		// Still the old one: nothing was replaced behind anybody's back.
		expect((await here.contacts.pairing()).pairing).toEqual(first);

		const second = await pair(here, book, { afresh: true });
		expect((await here.contacts.pairing()).pairing).toEqual(second);
		expect((await here.contacts.apps()).apps).toHaveLength(2);
	});

	it('ends the pairing with one address book when it pairs with another', async () => {
		const [here, one, other] = await Promise.all([pad(), addressBook(), addressBook()]);
		await pair(here, one);
		const pairing = await pair(here, other);
		expect(await one.provider.grants()).toEqual([]);
		expect((await here.contacts.pairing()).pairing).toEqual(pairing);
		expect(pairing.peerId).toBe(other.peerId);
	});

	it('refuses an address book without sign-in before anybody is asked to sign', async () => {
		const [here, book] = await Promise.all([pad(), addressBook({ signIn: false })]);
		expect(await kindOf(pair(here, book))).toBe('too-old');
		expect(here.prompts).toEqual([]);
		expect(book.pending).toEqual([]);
		expect(here.log.held).toEqual([]);
	});

	it('keeps nothing when the person at the address book says no', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const pairing = here.contacts.pair(await book.invite(), { onCode: () => book.deny() });
		expect(await kindOf(pairing)).toBe('denied');
		expect((await here.contacts.pairing()).pairing).toBeNull();
	});

	it('connects nothing once the person here stopped, whatever is typed over there', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		const first = await pair(here, book);
		const stopping = new AbortController();
		/** @type {string} */ let digits = '';
		const pairing = here.contacts.pair(await book.invite(), {
			onCode: (code) => {
				digits = code;
				stopping.abort(new ContactsProblem('stopped'));
			},
			signal: stopping.signal
		});
		expect(await kindOf(pairing)).toBe('stopped');
		await book.approve(digits);
		// It would ask once a second.
		await new Promise((resolve) => setTimeout(resolve, 1500));
		expect((await book.provider.grants()).map(({ grantId }) => grantId)).toEqual([first.grantId]);
		expect((await here.contacts.pairing()).pairing).toEqual(first);
		expect(await here.contacts.visit()).toMatchObject({ name: 'Contacts (test)' });
	});

	it('asks the address book for nothing when the passkey prompt is stopped', async () => {
		const [here, book] = await Promise.all([pad(), addressBook()]);
		here.passkey.refuses = true;
		expect(await kindOf(pair(here, book))).toBe('passkey');
		expect(book.pending).toEqual([]);
		here.passkey.refuses = false;
		await pair(here, book);
		here.passkey.refuses = true;
		const later = await pad(here);
		expect(await kindOf(later.contacts.apps())).toBe('passkey');
	});

	it('takes an invitation of an address book, and no other text', async () => {
		const [here, book, invoices] = await Promise.all([
			pad(),
			addressBook(),
			addressBook({ id: 'invoice' })
		]);
		const invitation = await book.invite();
		const over = invitation.replace(/exp=\d+/, 'exp=1000');
		expect(over).not.toBe(invitation);
		const onCode = book.approve;
		for (const [text, kind] of [
			['', 'no-invitation'],
			['https://example.org/', 'no-invitation'],
			[await invoices.invite(), 'no-invitation'],
			[over, 'expired']
		])
			expect(await kindOf(here.contacts.pair(text, { onCode }))).toBe(kind);
		expect(here.prompts).toEqual([]);
		await here.contacts.pair(`  ${invitation}\n`, { onCode });
		expect(await kindOf(here.contacts.pair(invitation, { onCode, afresh: true }))).toBe('used');
	});

	it('reads on until it has every app, and says when there are more than it reads', async () => {
		const many = Array.from({ length: 45 }, (_, n) => app(n));
		const [here, book] = await Promise.all([pad(), addressBook({ apps: many })]);
		await pair(here, book);
		const all = await here.contacts.apps();
		expect(all.apps.map(({ ref }) => ref)).toEqual(many.map(({ ref }) => ref));
		expect(all.more).toBe(false);
		expect(book.calls.map(({ args }) => args.after)).toEqual([undefined, 'at-20', 'at-40']);

		many.push(...Array.from({ length: 80 }, (_, n) => app(45 + n)));
		const some = await here.contacts.apps();
		expect(some.apps).toHaveLength(100);
		expect(some.more).toBe(true);
	});

	it('refuses an answer that breaks the rules, and shows no address that is not https', async () => {
		const [here, book] = await Promise.all([
			pad(),
			addressBook({
				apps: /** @type {any} */ ({ length: 1, slice: () => 'many' }),
				manifest: { name: 'Con\u202etacts', publicUrl: 'http://contacts.example/' }
			})
		]);
		await pair(here, book);
		expect(await kindOf(here.contacts.apps())).toBe('answer');
		expect(await here.contacts.visit()).toEqual({ name: 'Contacts', url: null });
	});

	it('asks nothing of a stranger that offers an address book too', async () => {
		const [here, stranger] = await Promise.all([pad(), addressBook()]);
		/** @type {string[]} */
		const asked = [];
		await here.contacts.pairing();
		const connection = await here.libp2p.dial(stranger.libp2p.getMultiaddrs());
		const open = connection.newStream.bind(connection);
		connection.newStream = (/** @type {any} */ protocols, /** @type {any} */ options) => {
			asked.push(String(protocols));
			return open(protocols, options);
		};
		await expect
			.poll(async () => (await here.libp2p.peerStore.get(connection.remotePeer)).protocols)
			.toContain('/uc/extension/contacts/0.5.0');
		await here.contacts.pairing();
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(asked.filter((protocol) => protocol.includes('/uc/'))).toEqual([]);
	});
});
