import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitingForTheWriteSet } from './write-set.js';

const SETTLE = 1_000;

/**
 * The part of an EventEmitter the controller is used through. Kept here so the
 * spec needs no `events` polyfill: Vite would optimise it in the middle of a
 * cold run and reload another spec file.
 */
function emitter() {
	/** @type {Map<string, Set<Function>>} */
	const listeners = new Map();
	const of = (/** @type {string} */ name) => {
		if (!listeners.has(name)) listeners.set(name, new Set());
		return /** @type {Set<Function>} */ (listeners.get(name));
	};
	return {
		on: (/** @type {string} */ name, /** @type {Function} */ listener) => of(name).add(listener),
		removeListener: (/** @type {string} */ name, /** @type {Function} */ listener) =>
			of(name).delete(listener),
		emit: (/** @type {string} */ name, /** @type {unknown} */ value) =>
			[...of(name)].forEach((listener) => listener(value)),
		listenerCount: (/** @type {string} */ name) => of(name).size
	};
}

/**
 * A controller whose write set is whatever the test says, with OrbitDB's
 * `update` event on it.
 */
function fakeController() {
	const events = emitter();
	const writers = new Set(['creator']);
	let closed = false;
	// eslint-disable-next-line no-unused-vars -- OrbitDB passes its arguments; the fake needs none.
	const controller = async (/** @type {any} */ _args) => ({
		type: 'orbitdb',
		address: '/orbitdb/zdpuAccess',
		events,
		canAppend: async (/** @type {{ identity: string }} */ entry) => writers.has(entry.identity),
		grant: async (/** @type {string} */ _capability, /** @type {string} */ key) => {
			writers.add(key);
		},
		close: async () => {
			closed = true;
		}
	});
	controller.type = 'orbitdb';
	return {
		controller,
		events,
		/** The write set arrives from a peer. */
		arrive(/** @type {string} */ key) {
			writers.add(key);
			events.emit('update', { key });
		},
		isClosed: () => closed
	};
}

/**
 * Whether a promise is still open once every microtask queued so far has run:
 * no timer is involved, so nothing here moves the fake clock.
 *
 * @param {Promise<unknown>} promise
 */
async function isPending(promise) {
	let settled = false;
	promise.then(
		() => (settled = true),
		() => (settled = true)
	);
	for (let i = 0; i < 50; i += 1) await Promise.resolve();
	return !settled;
}

describe('waitingForTheWriteSet', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('keeps the type OrbitDB registers it under', () => {
		const { controller } = fakeController();
		expect(waitingForTheWriteSet(controller).type).toBe('orbitdb');
	});

	it('lets an allowed writer in at once', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});
		expect(await access.canAppend({ identity: 'creator' })).toBe(true);
	});

	it('holds a refusal until the write set arrives, then asks again', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});

		const answer = access.canAppend({ identity: 'bob' });
		expect(await isPending(answer)).toBe(true);

		fake.arrive('bob');
		expect(await answer).toBe(true);
	});

	it('refuses once the write set has arrived without the writer', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});

		const answer = access.canAppend({ identity: 'mallory' });
		fake.arrive('bob');
		expect(await answer).toBe(false);

		// The chance was spent: a refusal now is immediate.
		expect(await isPending(access.canAppend({ identity: 'mallory' }))).toBe(false);
	});

	it('waits no longer than the settle time when nothing arrives', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});

		const answer = access.canAppend({ identity: 'mallory' });
		expect(await isPending(answer)).toBe(true);
		await vi.advanceTimersByTimeAsync(SETTLE);
		expect(await answer).toBe(false);

		expect(await isPending(access.canAppend({ identity: 'mallory' }))).toBe(false);
	});

	it('shares one wait among every refused entry', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});

		const answers = [
			access.canAppend({ identity: 'bob' }),
			access.canAppend({ identity: 'carol' }),
			access.canAppend({ identity: 'mallory' })
		];
		await vi.advanceTimersByTimeAsync(SETTLE / 2);
		fake.arrive('bob');
		fake.arrive('carol');
		expect(await Promise.all(answers)).toEqual([true, true, false]);
	});

	it('lets a waiting refusal go when the controller closes', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});

		const answer = access.canAppend({ identity: 'mallory' });
		await access.close();
		expect(await answer).toBe(false);
		expect(fake.isClosed()).toBe(true);
		expect(fake.events.listenerCount('update')).toBe(0);
	});

	it('passes everything else of the controller through', async () => {
		const fake = fakeController();
		const access = await waitingForTheWriteSet(fake.controller, { settleMs: SETTLE })({});
		expect(access.address).toBe('/orbitdb/zdpuAccess');
		expect(access.events).toBe(fake.events);
		await access.grant('write', 'dave');
		expect(await access.canAppend({ identity: 'dave' })).toBe(true);
	});
});
