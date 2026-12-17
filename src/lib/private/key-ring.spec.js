import { describe, expect, it } from 'vitest';
import { createKeyRing } from './key-ring.js';
import { makeGrant, newProjectKey, ownAgreementKey, seal } from './sealing.js';
import { makeEntry } from '../project/entry.js';
import { HANDLED, WAITING } from '../project/codec.js';

const ADDRESS = '/orbitdb/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
const ALICE = 'did:key:zDnaeAliceAliceAliceAliceAliceAliceAliceAlice';
const BOB = 'did:key:zDnaeBobBobBobBobBobBobBobBobBobBobBobBobBob';

const entry = (/** @type {number} */ n) =>
	makeEntry('k3x9p2mwq1', new Uint8Array([n]), 1765700000000 + n);

/** A project of Alice's: its key, her grant, and two entries sealed with it. */
async function aliceProject() {
	const agreement = await ownAgreementKey(new Uint8Array(32).fill(1));
	const { raw, key } = await newProjectKey();
	const grant = await makeGrant(raw, {
		address: ADDRESS,
		epoch: 0,
		to: ALICE,
		publicKey: agreement.publicKey
	});
	const sealed = [
		await seal(entry(1), key, { address: ADDRESS, epoch: 0 }),
		await seal(entry(2), key, { address: ADDRESS, epoch: 0 })
	];
	return { agreement, key, grant, sealed };
}

describe('a private project’s keys in one browser', () => {
	it('hold its entries back until the member’s grant arrives, then open them', async () => {
		const { agreement, grant, sealed } = await aliceProject();
		const ring = createKeyRing({ address: ADDRESS, did: ALICE, agreementKey: agreement });
		let told = 0;
		ring.onKey(() => (told += 1));

		expect(ring.member).toBe(false);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		expect(await ring.decode(grant)).toBe(HANDLED);
		expect(ring.member).toBe(true);
		expect(ring.epoch).toBe(0);
		expect(told).toBe(1);
		expect(await ring.decode(sealed[0])).toEqual(entry(1));
		expect(await ring.decode(sealed[1])).toEqual(entry(2));
	});

	it('read past a grant made for somebody else, and stay locked', async () => {
		const { agreement, grant, sealed } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const ring = createKeyRing({ address: ADDRESS, did: BOB, agreementKey: bob });

		expect(await ring.decode(grant)).toBe(HANDLED);
		expect(ring.member).toBe(false);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		void agreement;
	});

	it('stay locked for a reader without a passkey, and write nothing', async () => {
		const { grant, sealed } = await aliceProject();
		const ring = createKeyRing({ address: ADDRESS, did: null, agreementKey: null });

		expect(await ring.decode(grant)).toBe(HANDLED);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		await expect(ring.encode(entry(3))).rejects.toThrow(/no key/);
	});

	it('seal what a member writes so that another browser of theirs opens it', async () => {
		const { agreement, grant } = await aliceProject();
		const here = createKeyRing({ address: ADDRESS, did: ALICE, agreementKey: agreement });
		const there = createKeyRing({ address: ADDRESS, did: ALICE, agreementKey: agreement });
		await here.decode(grant);
		await there.decode(grant);

		const written = await here.encode(entry(7));
		expect(written).toHaveProperty('sealed');
		expect(await there.decode(written)).toEqual(entry(7));
	});

	it('refuse a sealed entry that does not open, and pass anything else to the entry reader', async () => {
		const { agreement, grant } = await aliceProject();
		const ring = createKeyRing({ address: ADDRESS, did: ALICE, agreementKey: agreement });
		await ring.decode(grant);
		const { key: stranger } = await newProjectKey();

		expect(
			await ring.decode(await seal(entry(1), stranger, { address: ADDRESS, epoch: 0 }))
		).toBeNull();
		expect(await ring.decode({ v: 1, anything: true })).toBeNull();
	});
});
