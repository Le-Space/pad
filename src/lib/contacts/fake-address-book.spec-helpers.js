/**
 * For the unit tests: an address book that offers sign-in, a passkey, and
 * libp2p nodes that meet in this page. All data made up.
 *
 * The address book is a provider of the same library, as strict as the
 * specification (extensions/contacts.md): pairing by invitation only after its
 * person compared the code, a bound DID, and `apps` refusing every argument it
 * does not list.
 */
import { UcepError, createProvider, encodeProviderLink, memoryStore } from '@le-space/ucep';
import { WebAuthnDIDProvider } from '@le-space/orbitdb-identity-provider-webauthn-did';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { memory } from '@libp2p/memory';
import { createLibp2p } from 'libp2p';

const PEER = '12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie';

/** @param {number} n */
export const app = (n) => ({
	ref: `card${n}`,
	name: `Contact ${n}`,
	link: `web+ucep:peer?v=1&peer=${PEER}&ext=invoice`,
	label: `Invoices ${n}`
});

/**
 * A node with a peer ID of its own, new each time, as pad's is on every load.
 *
 * @param {any} [before] a node that was stopped: the same key at the same address
 */
export function node(before) {
	const address = before?.testAddress ?? `/memory/${crypto.randomUUID()}`;
	return createLibp2p({
		...(before ? { privateKey: before.components.privateKey } : {}),
		addresses: { listen: [address] },
		transports: [memory()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: { identify: identify(), identifyPush: identifyPush() }
	}).then((/** @type {any} */ made) => Object.assign(made, { testAddress: address }));
}

/**
 * @param {{
 *   libp2p: any,
 *   signIn?: boolean,
 *   id?: string,
 *   apps?: any[],
 *   manifest?: Record<string, unknown>,
 *   store?: { grants: any, invitations: any },
 *   grantLifetimeMs?: number
 * }} init `id`: another extension than an address book's; `store`: of the same address
 *   book, open before or on another device; `grantLifetimeMs`: how long a pairing lasts,
 *   for good without it
 */
export async function fakeAddressBook({
	libp2p,
	signIn = true,
	id = 'contacts',
	apps = [app(1), app(2)],
	manifest = { publicUrl: 'https://contacts.example/' },
	store = { grants: memoryStore(), invitations: memoryStore() },
	grantLifetimeMs
}) {
	const clock = { ahead: 0 };
	/** What was asked, by command. @type {{ command: string, args: any }[]} */
	const calls = [];
	const scope = `${id}:app:read`;
	const provider = createProvider({
		libp2p,
		signIn,
		confirmInvitations: true,
		requireDid: true,
		store,
		...(grantLifetimeMs ? { grantLifetimeMs } : {}),
		now: () => Date.now() + clock.ahead,
		manifest: {
			id,
			name: 'Contacts (test)',
			version: '0.5.0',
			scopes: [{ name: scope, description: 'See which apps your contacts show you' }],
			...manifest
		},
		commands: {
			help: {
				handler: () => {
					calls.push({ command: 'help', args: {} });
					return { commands: [] };
				}
			},
			apps: {
				scope,
				handler: ({ argsJson }) => {
					const args = /** @type {any} */ (argsJson ?? {});
					calls.push({ command: 'apps', args });
					return answerApps(apps, args);
				}
			}
		}
	});
	await provider.start();

	/** @type {any[]} */
	const pending = [];
	provider.events.addEventListener('pairing:pending', (/** @type {any} */ event) =>
		pending.push(event.detail)
	);

	return {
		libp2p,
		provider,
		store,
		/** What its clock is ahead, in milliseconds. */
		clock,
		calls,
		/** The link it shows of itself. */
		link: () =>
			encodeProviderLink({
				peerId: libp2p.peerId.toString(),
				addrs: libp2p.getMultiaddrs().map(String),
				extensionIds: [id]
			}),
		/** The pairings its person was shown. */
		pending,
		peerId: libp2p.peerId.toString(),
		invite: async () => (await provider.createInvitation({ scopes: [scope] })).uri,
		/** Its person compares the digits they are told and says yes. @param {string} code */
		approve: async (code) => {
			const last = pending.at(-1);
			await provider.approve(last.id, { code });
		},
		deny: () => provider.deny(pending.at(-1).id),
		/** The tab is closed. */
		close: async () => {
			await provider.stop();
			await libp2p.stop();
		}
	};
}

/**
 * @param {any[]} all
 * @param {Record<string, unknown>} args
 */
function answerApps(all, args) {
	const refuse = (/** @type {string} */ field) => {
		throw new UcepError('INVALID_ARGUMENTS', field, { data: { field } });
	};
	for (const name of Object.keys(args)) {
		if (!['ext', 'limit', 'after'].includes(name)) refuse(`/${name}`);
	}
	const limit = /** @type {number} */ (args.limit ?? 20);
	if (!Number.isInteger(limit) || limit < 1 || limit > 20) refuse('/limit');
	const from = args.after === undefined ? 0 : Number(/^at-(\d+)$/.exec(String(args.after))?.[1]);
	if (!Number.isInteger(from)) refuse('/after');
	const rest = all.length > from + limit;
	return { apps: all.slice(from, from + limit), ...(rest ? { next: `at-${from + limit}` } : {}) };
}

/**
 * A passkey, as `navigator.credentials.get` answers for it. It verifies its
 * user only when it is asked to, and signs only for the page's own key.
 */
export async function fakePasskey() {
	const keys = /** @type {CryptoKeyPair} */ (
		await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
			'sign',
			'verify'
		])
	);
	const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
	const rawCredentialId = crypto.getRandomValues(new Uint8Array(16));
	// As the provider spells it, which is not how an address book shows it.
	const did = await WebAuthnDIDProvider.createDID(
		/** @type {any} */ ({
			publicKey: { algorithm: -7, x: raw.slice(1, 33), y: raw.slice(33, 65), keyType: 2, curve: 1 }
		})
	);
	const passkey = {
		did,
		rawCredentialId,
		/** Whether its person stops the next prompts. */
		refuses: false,
		/** @param {any} options */
		get: async ({ publicKey }) => {
			if (passkey.refuses) throw new DOMException('stopped', 'NotAllowedError');
			const [{ id }] = publicKey.allowCredentials;
			if (String(id) !== String(rawCredentialId)) throw new Error('another passkey');
			const verified = publicKey.userVerification === 'required';
			const host = await sha256(new TextEncoder().encode(location.hostname));
			const authenticatorData = Uint8Array.of(...host, verified ? 0x05 : 0x01, 0, 0, 0, 0);
			const clientDataJSON = new TextEncoder().encode(
				JSON.stringify({
					type: 'webauthn.get',
					challenge: base64url(publicKey.challenge),
					origin: location.origin
				})
			);
			const signed = Uint8Array.of(...authenticatorData, ...(await sha256(clientDataJSON)));
			const signature = await crypto.subtle.sign(
				{ name: 'ECDSA', hash: 'SHA-256' },
				keys.privateKey,
				signed
			);
			// ArrayBuffers, as WebAuthn gives them.
			return {
				response: {
					signature: der(new Uint8Array(signature)).buffer,
					authenticatorData: authenticatorData.buffer,
					clientDataJSON: clientDataJSON.buffer
				}
			};
		}
	};
	return passkey;
}

/** @param {Uint8Array<ArrayBuffer>} bytes */
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

/** @param {Uint8Array} bytes */
const base64url = (bytes) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');

/** r ‖ s as ASN.1 DER, which is how an authenticator writes a signature. @param {Uint8Array} raw */
function der(raw) {
	const integer = (/** @type {Uint8Array} */ value) => {
		let start = 0;
		while (start < value.length - 1 && value[start] === 0) start += 1;
		const digits = value.slice(start);
		const positive = digits[0] & 0x80 ? [0, ...digits] : [...digits];
		return [0x02, positive.length, ...positive];
	};
	const body = [...integer(raw.slice(0, 32)), ...integer(raw.slice(32))];
	return Uint8Array.of(0x30, body.length, ...body);
}
