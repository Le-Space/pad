import { describe, it, expect } from 'vitest';
import * as dagCbor from '@ipld/dag-cbor';
import { OWN_LOG_PREFIX, openSharedStore } from './shared-store.js';

/** Two passkeys' PRF outputs, made up. */
const ALICE = new Uint8Array(32).fill(7);
const BOB = new Uint8Array(32).fill(8);

const GRANT = { grantId: 'the-grant', secretHex: 'c0ffee'.repeat(10), scopes: ['read'] };

/**
 * One device's copy of the log. Like the real one it takes what dag-cbor can
 * write and nothing else, hands out copies, and tells its listeners of its own
 * entries too.
 */
function createLog() {
	/** @type {{ hash: string, bytes: Uint8Array }[]} */
	const held = [];
	/** @type {Set<() => void>} */
	const listeners = new Set();
	const state = { opened: 0, closed: 0, answers: true };
	let keys = /** @type {{ name: string, signingKey: Uint8Array } | null} */ (null);

	/** @param {{ hash: string, bytes: Uint8Array }[]} entries */
	const take = (entries) => {
		for (const entry of entries) {
			if (held.some(({ hash }) => hash === entry.hash)) continue;
			held.push(entry);
			for (const tell of listeners) tell();
		}
	};
	/** @param {any} value */
	const append = async (value) =>
		take([{ hash: crypto.randomUUID(), bytes: dagCbor.encode(value) }]);

	return {
		state,
		held,
		take,
		append,
		keys: () => keys,
		values: () => held.map(({ bytes }) => /** @type {any} */ (dagCbor.decode(bytes))),
		/** @type {import('./shared-store.js').OpenOwnLog} */
		open: async (given) => {
			keys = given;
			state.opened += 1;
			return {
				append,
				entries: async () =>
					held.map(({ hash, bytes }) => ({ hash, value: dagCbor.decode(bytes) })),
				onEntry: (listener) => void listeners.add(listener),
				heard: async () => state.answers,
				describe: async () => ({ address: given.name, writers: [], heads: [] }),
				close: async () => void (state.closed += 1)
			};
		}
	};
}

/** @typedef {ReturnType<typeof createLog>} Log */

/**
 * What a meeting of two devices, or of each with the relay, comes to.
 *
 * @param {Log} one
 * @param {Log} other
 */
function meet(one, other) {
	const before = [...one.held];
	one.take(other.held);
	other.take(before);
}

/**
 * @param {Uint8Array} prfOutput
 * @param {number} [time] what this device's clock says, until it is set
 */
async function device(prfOutput, time = 1_000) {
	const log = createLog();
	const clock = { time };
	const store = await openSharedStore(prfOutput, log.open, { now: () => clock.time });
	return { log, clock, store, grants: store.shelf('ucep/grants') };
}

describe('the store all devices of a passkey share', () => {
	it('has on one device what was put in on another', async () => {
		const [laptop, phone] = await Promise.all([device(ALICE), device(ALICE)]);
		await laptop.grants.set('address book', { ...GRANT, label: undefined });
		expect(await phone.grants.get('address book')).toBeUndefined();

		meet(laptop.log, phone.log);
		expect(await phone.grants.get('address book')).toEqual(GRANT);
		expect(await phone.grants.values()).toEqual([GRANT]);
		expect(await phone.store.shelf('another shelf').values()).toEqual([]);
	});

	it('opens the log when it is used, and not before', async () => {
		const { log, store, grants } = await device(ALICE);
		store.shelf('a shelf');
		expect(await store.describe()).toBeNull();
		expect(log.state.opened).toBe(0);
		await Promise.all([grants.values(), grants.get('one')]);
		expect(log.state.opened).toBe(1);
	});

	it('closes no log it never opened, and opens none once closed', async () => {
		const unused = await device(ALICE);
		await unused.store.close();
		expect(unused.log.state).toMatchObject({ opened: 0, closed: 0 });
		await expect(unused.grants.values()).rejects.toThrow('This session is over.');

		const used = await device(ALICE);
		await used.grants.values();
		await used.store.close();
		expect(used.log.state).toMatchObject({ opened: 1, closed: 1 });
	});

	it('finds its log by the passkey alone, and another passkey finds another', async () => {
		const devices = await Promise.all([device(ALICE), device(ALICE), device(BOB)]);
		await Promise.all(devices.map(({ grants }) => grants.values()));
		const [laptop, phone, bobs] = devices.map(({ log }) => log.keys());
		expect(laptop?.name).toMatch(new RegExp(`^${OWN_LOG_PREFIX}[\\w-]{43}$`));
		expect(phone).toEqual(laptop);
		expect(bobs?.name).not.toBe(laptop?.name);
		expect(bobs?.signingKey).not.toEqual(laptop?.signingKey);
	});

	it('shows the log neither a value, a name nor a shelf, nor which entry is a deletion', async () => {
		const { log, grants } = await device(ALICE);
		await grants.set('sign-in|peer|contacts', GRANT);
		await grants.delete('sign-in|peer|contacts');
		const values = log.values();
		expect(values).toHaveLength(2);
		for (const value of values)
			expect(Object.keys(value).sort()).toEqual(['ct', 'id', 'iv', 'shelf', 'v']);
		const text = log.held.map(({ bytes }) => new TextDecoder('latin1').decode(bytes)).join('\n');
		for (const word of [GRANT.secretHex, GRANT.grantId, 'ucep', 'sign-in', 'contacts', 'gone'])
			expect(text).not.toContain(word);
	});

	it('shows another passkey nothing, even with the log in hand', async () => {
		const [alices, bobs] = await Promise.all([device(ALICE), device(BOB)]);
		await alices.grants.set('one', GRANT);
		meet(alices.log, bobs.log);
		expect(await bobs.grants.values()).toEqual([]);
	});

	it('takes what was written later, also from a device that had not heard of the others', async () => {
		const [laptop, phone] = await Promise.all([device(ALICE), device(ALICE, 9_000)]);
		// Several entries here: in the order of the log they would all come after
		// the phone's first and only one.
		for (const step of [1, 2, 3]) await laptop.grants.set('one', { step });
		await phone.grants.set('one', 'paired anew');
		meet(laptop.log, phone.log);
		expect(await laptop.grants.get('one')).toBe('paired anew');
		expect(await phone.grants.get('one')).toBe('paired anew');
	});

	it('lets a device whose clock is behind replace what it has seen', async () => {
		const [laptop, phone] = await Promise.all([device(ALICE, 9_000), device(ALICE, 1_000)]);
		await laptop.grants.set('one', 'old');
		meet(laptop.log, phone.log);
		await phone.grants.set('one', 'new');
		meet(laptop.log, phone.log);
		expect(await laptop.grants.get('one')).toBe('new');
	});

	it('comes to the same on every device when two wrote at the same moment', async () => {
		const [laptop, phone] = await Promise.all([device(ALICE), device(ALICE)]);
		await Promise.all([laptop.grants.set('one', 'laptop'), phone.grants.set('one', 'phone')]);
		meet(laptop.log, phone.log);
		expect(await laptop.grants.get('one')).toBe(await phone.grants.get('one'));
	});

	it('deletes on every device, and an older value that comes later does not bring it back', async () => {
		const [laptop, phone, tablet] = await Promise.all([1, 2, 3].map(() => device(ALICE)));
		await laptop.grants.set('one', GRANT);
		meet(laptop.log, phone.log);
		await phone.grants.delete('one');
		// The tablet hears of the deletion first, and of the value only then.
		tablet.log.take([phone.log.held[1]]);
		expect(await tablet.grants.values()).toEqual([]);
		tablet.log.take([phone.log.held[0]]);
		expect(await tablet.grants.values()).toEqual([]);

		meet(laptop.log, phone.log);
		expect(await laptop.grants.get('one')).toBeUndefined();
		await laptop.grants.set('one', 'again');
		meet(laptop.log, tablet.log);
		expect(await tablet.grants.get('one')).toBe('again');
	});

	it('writes no entry that says nothing new', async () => {
		const { log, grants } = await device(ALICE);
		await grants.delete('never there');
		await grants.set('one', GRANT);
		await grants.set('one', { ...GRANT });
		expect(log.held).toHaveLength(1);
		await grants.delete('one');
		await grants.delete('one');
		expect(log.held).toHaveLength(2);
	});

	it('skips what is no record of its own, and one that was put under another name', async () => {
		const { log, grants } = await device(ALICE);
		await grants.set('good', 1);
		await grants.set('other', 2);
		const [good, other] = log.values();
		await log.append('a word');
		await log.append(null);
		await log.append({ ...good, v: 2 });
		await log.append({ ...good, ct: 'text' });
		await log.append({ ...good, id: other.id });
		await log.append({ ...good, ct: good.ct.map((/** @type {number} */ byte) => byte ^ 1) });
		expect(await grants.values()).toEqual([1, 2]);
	});

	it('says when something came from another device, and not when it was written here', async () => {
		const [laptop, phone] = await Promise.all([device(ALICE), device(ALICE)]);
		let told = 0;
		const stop = phone.store.onChange(() => (told += 1));
		await phone.grants.set('mine', 1);
		await phone.grants.get('mine');
		expect(told).toBe(0);

		await laptop.grants.set('one', GRANT);
		meet(laptop.log, phone.log);
		await expect.poll(() => told).toBe(1);
		stop();
		await laptop.grants.set('two', GRANT);
		meet(laptop.log, phone.log);
		expect(await phone.grants.values()).toHaveLength(3);
		expect(told).toBe(1);
	});

	it('tells an empty shelf from one nobody has answered for yet', async () => {
		const { log, store } = await device(ALICE);
		log.state.answers = false;
		expect(await store.arrived({ timeoutMs: 1 })).toBe(false);
		log.state.answers = true;
		expect(await store.arrived()).toBe(true);
	});

	it('tries again after a log that did not open', async () => {
		const log = createLog();
		let refuse = true;
		const store = await openSharedStore(ALICE, async (keys) => {
			if (refuse) throw new Error('no node yet');
			return log.open(keys);
		});
		await expect(store.shelf('grants').get('one')).rejects.toThrow('no node yet');
		refuse = false;
		await store.shelf('grants').set('one', 1);
		expect(await store.shelf('grants').get('one')).toBe(1);
	});

	it('keeps a value as it was when it was handed over', async () => {
		const { grants } = await device(ALICE);
		const value = { scopes: ['read'] };
		const written = grants.set('one', value);
		value.scopes.push('write');
		await written;
		expect(await grants.get('one')).toEqual({ scopes: ['read'] });
		await expect(grants.set('two', () => {})).rejects.toThrow();
	});
});
