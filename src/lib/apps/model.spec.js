import { describe, expect, it } from 'vitest';
import { CONTACTS_URL, switchState } from './model.js';

/** @type {import('../contacts/contacts.js').Pairing} */
const PAIRING = {
	grantId: 'grant1',
	scopes: ['contacts:app:read'],
	since: Date.UTC(2026, 11, 30, 12),
	peerId: '12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie'
};

/** @param {Partial<import('../contacts/connection.svelte.js').Known>} [known] */
const shown = (known) =>
	switchState({
		lookup: 'done',
		pairing: null,
		sure: true,
		presence: 'unknown',
		about: null,
		ending: false,
		...known
	});

/** @param {Partial<import('../contacts/connection.svelte.js').Known>} [known] */
const contacts = (known) => shown({ pairing: PAIRING, ...known }).apps[0];

describe('what the app switch shows', () => {
	it('says nothing of the address book before it was looked up', () => {
		expect(shown({ lookup: 'before' })).toEqual({ network: 'on', apps: [] });
		expect(shown({ lookup: 'looking' })).toEqual({ network: 'starting', apps: [] });
		expect(shown({ lookup: 'failed' })).toEqual({ network: 'failed', apps: [] });
	});

	it('offers the address book to whoever has none connected', () => {
		const { network, apps } = shown();
		expect(network).toBe('on');
		expect(apps).toHaveLength(1);
		expect(apps[0]).toMatchObject({ id: 'contacts', state: 'possible', url: CONTACTS_URL });
		expect(apps[0]).not.toHaveProperty('note');
		expect(apps[0]).not.toHaveProperty('presence');
	});

	it('says so when nobody could tell whether there is a connection', () => {
		expect(shown({ sure: false }).apps[0]).toMatchObject({
			state: 'possible',
			note: expect.stringContaining('cannot tell')
		});
	});

	it('shows the connected address book under the same id, so that its thread closes', () => {
		const app = contacts({
			presence: 'here',
			about: { name: 'My contacts', url: 'https://contacts.example/' }
		});
		expect(app).toMatchObject({
			id: 'contacts',
			state: 'paired',
			presence: 'here',
			name: 'My contacts',
			url: 'https://contacts.example/',
			short: '…AvNT5jie'
		});
		expect(app.who).toContain(new Date(PAIRING.since).toLocaleDateString());
		expect(app).not.toHaveProperty('action');
		expect(app).not.toHaveProperty('fixed');
	});

	it('names it plainly while it said nothing of itself', () => {
		expect(contacts({ presence: 'looking' })).toMatchObject({
			name: 'Contacts',
			presence: 'looking',
			url: CONTACTS_URL
		});
		expect(contacts({ about: { name: null, url: null } })).toMatchObject({
			name: 'Contacts',
			url: CONTACTS_URL
		});
	});

	it('offers to connect again only where that helps', () => {
		expect(contacts({ presence: 'unknown' })).not.toHaveProperty('action');
		expect(contacts({ presence: 'away' })).toMatchObject({
			state: 'paired',
			action: 'Connect again',
			note: expect.stringContaining('only while it is open')
		});
		const ended = contacts({ presence: 'ended' });
		expect(ended).toMatchObject({ state: 'ended', action: 'Connect again' });
		expect(ended).not.toHaveProperty('presence');
	});

	it('takes no second click while it disconnects', () => {
		expect(contacts({ presence: 'away', ending: true })).toMatchObject({
			fixed: true,
			who: 'Disconnecting…'
		});
		expect(contacts({ presence: 'away', ending: true })).not.toHaveProperty('action');
	});
});
