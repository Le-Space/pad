/**
 * One variant, one session length: write it, replay it, hand it to a second
 * device. The same code runs in Node (LevelDB on disk) and in a browser
 * (IndexedDB); the caller supplies the blockstore and somewhere to put it.
 *
 *   A  every save appends the whole text      -> the last writer wins
 *   B  every save appends a Yjs update        -> the state is the union of all
 *                                                updates, a version is a replay
 */
import { createLibp2p } from 'libp2p';
import { createHeliaLight } from 'helia';
import { withLibp2p } from '@helia/libp2p';
import * as dagCbor from '@ipld/dag-cbor';
import { gossipsub } from '@libp2p/gossipsub';
import { identify } from '@libp2p/identify';
import { createOrbitDB, IPFSAccessController } from '@orbitdb/core';
import * as Y from 'yjs';
import { SHEET, applySplice, stats, writingSession } from './session.mjs';

const utf8 = new TextEncoder();

/** @param {any} blockstore */
async function startNode(blockstore) {
	const libp2p = await createLibp2p({
		services: { identify: identify(), pubsub: gossipsub({ allowPublishToZeroTopicPeers: true }) }
	});
	// As the app builds it, minus bitswap: nothing here leaves the process.
	const ipfs = await /** @type {any} */ (
		withLibp2p(createHeliaLight({ blockstore, codecs: [dagCbor] }), libp2p)
	).start();
	return ipfs;
}

/** @param {any} orbitdb @param {string} nameOrAddress */
const openLog = (orbitdb, nameOrAddress) =>
	orbitdb.open(nameOrAddress, {
		type: 'events',
		sync: false,
		AccessController: IPFSAccessController({ write: ['*'] })
	});

/**
 * @param {'A' | 'B'} variant
 * @param {number} saves
 * @param {{ dir: string, blockstore: any }} place `dir` is a folder in Node
 *   and a name prefix for IndexedDB in a browser
 */
export async function run(variant, saves, { dir, blockstore }) {
	const ipfs = await startNode(blockstore);
	const session = writingSession(saves);
	const openOrbit = (/** @type {string} */ id) =>
		createOrbitDB({ ipfs, id, directory: `${dir}/${id}` });

	// ---- write -------------------------------------------------------------
	let orbitdb = await openOrbit('alice');
	let db = await openLog(orbitdb, `measure-${variant}-${saves}`);
	const address = db.address;

	const doc = new Y.Doc();
	const ytext = doc.getText('text');
	/** @type {Uint8Array[]} */
	let pending = [];
	doc.on('update', (/** @type {Uint8Array} */ update) => pending.push(update));

	let text = '';
	const payloadBytes = [];
	/** @type {string[]} */
	const hashes = [];
	const writeStart = performance.now();
	for (const splice of session) {
		text = applySplice(text, splice);
		if (variant === 'A') {
			payloadBytes.push(utf8.encode(text).length);
			hashes.push(await db.add({ sheet: SHEET, at: Date.now(), text }));
		} else {
			doc.transact(() => {
				if (splice.del) ytext.delete(splice.at, splice.del);
				if (splice.ins) ytext.insert(splice.at, splice.ins);
			});
			const update = Y.mergeUpdates(pending);
			pending = [];
			payloadBytes.push(update.length);
			hashes.push(await db.add({ sheet: SHEET, at: Date.now(), update }));
		}
	}
	const writeMs = performance.now() - writeStart;
	if (variant === 'B' && ytext.toString() !== text)
		throw new Error('Yjs and the plain text differ');

	const entryBytes = [];
	for (const hash of hashes) entryBytes.push((await db.log.storage.get(hash)).length);

	// What of an entry is OrbitDB's own frame: the back-references alone.
	const last = await db.log.get(hashes[hashes.length - 1]);
	const refsBytes = dagCbor.encode({ next: last.next, refs: last.refs }).length;

	await db.close();
	await orbitdb.stop();

	// ---- replay, cold: a new OrbitDB on the same storage ----------------------
	orbitdb = await openOrbit('alice');
	const openStart = performance.now();
	db = await openLog(orbitdb, address);
	const openMs = performance.now() - openStart;

	const readStart = performance.now();
	const entries = await db.log.values(); // oldest first
	const readMs = performance.now() - readStart;

	const applyStart = performance.now();
	let replayed = '';
	if (variant === 'A') {
		replayed = entries[entries.length - 1].payload.value.text;
	} else {
		const fresh = new Y.Doc();
		for (const entry of entries) Y.applyUpdate(fresh, entry.payload.value.update);
		replayed = fresh.getText('text').toString();
	}
	const applyMs = performance.now() - applyStart;
	if (replayed !== text) throw new Error(`replay of ${variant} gives another text`);

	// ---- one version, by its entry: everything that entry had seen -----------
	const middle = hashes[Math.floor(hashes.length / 2)];
	const versionStart = performance.now();
	let versionLength = 0;
	if (variant === 'A') {
		versionLength = (await db.log.get(middle)).payload.value.text.length;
	} else {
		const past = [];
		for await (const entry of db.log.iterator({ lte: middle })) past.push(entry);
		const at = new Y.Doc();
		for (const entry of past.reverse()) Y.applyUpdate(at, entry.payload.value.update);
		versionLength = at.getText('text').toString().length;
	}
	const versionMs = performance.now() - versionStart;

	// ---- a second device: joins the log and has to verify every entry --------
	const bob = await openOrbit('bob');
	const bobDb = await openLog(bob, address);
	const joinStart = performance.now();
	for (const head of await db.log.heads()) await bobDb.log.joinEntry(head);
	const joinMs = performance.now() - joinStart;
	const joined = (await bobDb.log.values()).length;
	if (joined !== saves) throw new Error(`the second device holds ${joined} of ${saves} entries`);

	await bobDb.close();
	await bob.stop();
	await db.close();
	await orbitdb.stop();
	await ipfs.stop();

	const entry = stats(entryBytes);
	const payload = stats(payloadBytes);
	return {
		variant,
		saves,
		textBytes: utf8.encode(text).length,
		entryBytes: entry,
		payloadBytes: payload,
		overheadPerEntry: Math.round((entry.total - payload.total) / saves),
		refsBytes,
		writeMsPerSave: +(writeMs / saves).toFixed(2),
		openMs: Math.round(openMs),
		readMs: Math.round(readMs),
		applyMs: +applyMs.toFixed(1),
		versionMs: Math.round(versionMs),
		versionLength,
		joinMs: Math.round(joinMs)
	};
}

/** Two people at once: what each variant keeps. */
export function concurrentEdit() {
	const base = 'Agenda\n1. Budget\n2. Dates\n';
	// A: both saved a whole text made from the same base; the log orders the
	// two saves and the later one is the sheet.
	const alice = base.replace('Budget', 'Budget (Alice: 3 offers are in)');
	const bob = base + '3. Venue (Bob: room 4 is free)\n';
	const lastWriterWins = bob; // or alice — one of the two, never both
	const lostInA = alice.length - base.length;

	// B: the same two edits as Yjs updates, applied in either order.
	const origin = new Y.Doc();
	origin.getText('text').insert(0, base);
	const start = Y.encodeStateAsUpdate(origin);
	const a = new Y.Doc();
	const b = new Y.Doc();
	Y.applyUpdate(a, start);
	Y.applyUpdate(b, start);
	const sv = Y.encodeStateVector(origin);
	a.getText('text').insert(base.indexOf('Budget') + 6, ' (Alice: 3 offers are in)');
	b.getText('text').insert(base.length, '3. Venue (Bob: room 4 is free)\n');
	const ua = Y.encodeStateAsUpdate(a, sv);
	const ub = Y.encodeStateAsUpdate(b, sv);
	const one = new Y.Doc();
	const other = new Y.Doc();
	for (const u of [start, ua, ub]) Y.applyUpdate(one, u);
	for (const u of [start, ub, ua]) Y.applyUpdate(other, u);
	const merged = one.getText('text').toString();
	return {
		A: { kept: lastWriterWins, charactersLost: lostInA },
		B: {
			kept: merged,
			sameInEitherOrder: merged === other.getText('text').toString(),
			charactersLost: alice.length + bob.length - base.length - merged.length
		}
	};
}

/** @param {any[]} results @param {ReturnType<typeof concurrentEdit>} concurrent @param {string} where */
export function report(results, concurrent, where) {
	const kb = (/** @type {number} */ n) => (n / 1024).toFixed(1) + ' KiB';
	const lines = [
		where,
		'',
		'var  saves  text      per version (median/max)   log total   frame  write/save  read log  apply   1 version  2nd device'
	];
	for (const r of results) {
		lines.push(
			[
				` ${r.variant} `,
				String(r.saves).padStart(6),
				kb(r.textBytes).padStart(9),
				`${r.entryBytes.median} B / ${r.entryBytes.max} B`.padStart(25),
				kb(r.entryBytes.total).padStart(11),
				`${r.overheadPerEntry} B`.padStart(7),
				`${r.writeMsPerSave} ms`.padStart(11),
				`${r.readMs} ms`.padStart(9),
				`${r.applyMs} ms`.padStart(8),
				`${r.versionMs} ms`.padStart(10),
				`${r.joinMs} ms`.padStart(11)
			].join(' ')
		);
	}
	lines.push(
		'',
		`frame = what an entry weighs beyond its payload (signature, keys, clock; ${results[0]?.refsBytes} B of it are back-references)`,
		'',
		'Two people edit the same sheet at once:',
		`  A keeps one save; the other one's ${concurrent.A.charactersLost} characters are off the sheet.`,
		`  B keeps both (${concurrent.B.charactersLost} characters lost), the same text in either order: ${concurrent.B.sameInEitherOrder}`
	);
	return lines.join('\n');
}
