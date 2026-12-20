import { describe, expect, it } from 'vitest';
import { makeMoved, openMoved, readMoved } from './moved.js';
import { ownAgreementKey } from './sealing.js';

const FROM = '/orbitdb/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
const OTHER = '/orbitdb/zdpuAvHy8zGK2ZjswigB4SZKhjx4US9Ed1VwbisaFd2tRyDmp';
const TO = '/orbitdb/zdpuB1Lr6VfrgSHrKpVB8yQLXX5GAzxCK8P2nwdQqLB4uRqZu';
const ALICE = 'did:key:zDnaeAliceAliceAliceAliceAliceAliceAliceAlice';
const BOB = 'did:key:zDnaeBobBobBobBobBobBobBobBobBobBobBobBobBob';
const CAROL = 'did:key:zDnaeCarolCarolCarolCarolCarolCarolCarolCarol';

/** Alice and Bob move along; Carol was removed. */
async function people() {
	return {
		alice: { did: ALICE, agreementKey: await ownAgreementKey(new Uint8Array(32).fill(1)) },
		bob: { did: BOB, agreementKey: await ownAgreementKey(new Uint8Array(32).fill(2)) },
		carol: { did: CAROL, agreementKey: await ownAgreementKey(new Uint8Array(32).fill(3)) }
	};
}

describe('the hint a project leaves when it moves', () => {
	it('tells each member who moved along where to, and the removed member nothing', async () => {
		const { alice, bob, carol } = await people();
		const value = await makeMoved(
			TO,
			[alice, bob].map(({ did, agreementKey }) => ({ did, publicKey: agreementKey.publicKey })),
			{ address: FROM, at: 1765700000000 }
		);
		const moved = readMoved(value);
		expect(moved?.at).toBe(1765700000000);
		expect(moved?.to.map((recipient) => recipient.did)).toEqual([ALICE, BOB]);
		if (!moved) return;

		expect(await openMoved(moved, alice, { address: FROM })).toBe(TO.split('/').pop());
		expect(await openMoved(moved, bob, { address: FROM })).toBe(TO.split('/').pop());
		expect(await openMoved(moved, carol, { address: FROM })).toBeNull();
		expect(await openMoved(moved, { did: null, agreementKey: null }, { address: FROM })).toBeNull();
		// The new address stands nowhere in the clear.
		expect(JSON.stringify(value)).not.toContain(String(TO.split('/').pop()));
	});

	it('does not open as the hint of another project, nor for a member it names under another DID', async () => {
		const { alice, bob } = await people();
		const value = await makeMoved(TO, [{ did: BOB, publicKey: bob.agreementKey.publicKey }], {
			address: FROM
		});
		const moved = /** @type {NonNullable<ReturnType<typeof readMoved>>} */ (readMoved(value));
		await expect(openMoved(moved, bob, { address: OTHER })).rejects.toThrow();
		// Alice's key under Bob's name: the envelope was sealed to Bob's key.
		await expect(
			openMoved(moved, { did: BOB, agreementKey: alice.agreementKey }, { address: FROM })
		).rejects.toThrow();
	});

	it('is told from anything else, and refused when its parts are wrong', async () => {
		const { bob } = await people();
		const value = await makeMoved(TO, [{ did: BOB, publicKey: bob.agreementKey.publicKey }], {
			address: FROM
		});
		expect(readMoved(null)).toBeNull();
		expect(readMoved({ v: 1, sealed: {} })).toBeNull();
		expect(readMoved({ ...value, v: 2 })).toBeNull();
		expect(readMoved({ v: 1, moved: { ...value.moved, to: [] } })).toBeNull();
		expect(readMoved({ v: 1, moved: { ...value.moved, at: 'yesterday' } })).toBeNull();
		expect(
			readMoved({ v: 1, moved: { ...value.moved, to: [{ ...value.moved.to[0], did: 'bob' }] } })
		).toBeNull();
		expect(
			readMoved({
				v: 1,
				moved: { ...value.moved, to: [{ ...value.moved.to[0], envelope: { v: 1 } }] }
			})
		).toBeNull();
	});

	it('cannot be made without anyone to read it, or to somewhere that is no project', async () => {
		const { bob } = await people();
		const recipient = { did: BOB, publicKey: bob.agreementKey.publicKey };
		await expect(makeMoved(TO, [], { address: FROM })).rejects.toThrow(RangeError);
		await expect(makeMoved('/orbitdb/nowhere', [recipient], { address: FROM })).rejects.toThrow(
			TypeError
		);
		await expect(
			makeMoved(TO, [{ did: BOB, publicKey: new Uint8Array(32) }], { address: FROM })
		).rejects.toThrow(TypeError);
	});
});
