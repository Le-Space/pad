/**
 * What the specs do to a pad, and what they ask it.
 *
 * Reading goes through `window.__padE2E`, which exists only in a build made
 * for the tests and only once a project is open: the app installs it late, so
 * every reader waits for it first.
 */
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * Start a new project in this page.
 *
 * @param {Page} page
 * @param {{ who?: 'anonymous' | 'nostr', name?: string }} [options] who writes:
 *   nobody, or the page's Nostr extension under the name given
 * @returns {Promise<{ hash: string, words: string, sheet: string }>} its link and its first sheet
 */
export async function startProject(page, { who = 'anonymous', name } = {}) {
	await page.goto('/');
	await page.getByTestId(`start-${who}`).click();
	if (name != null) await page.getByTestId('start-name').fill(name);
	// Without a passkey an open project is the only one there is, and still
	// nobody gets one without choosing it.
	await page.getByTestId('start-kind-open').check();
	await page.getByTestId('start-new').click();
	await opened(page);
	// The address names the first sheet as soon as it exists.
	await expect.poll(() => page.evaluate(() => location.hash)).toContain('&sheet=');
	const hash = await page.evaluate(() => location.hash);
	const { words, sheet } = Object.fromEntries(new URLSearchParams(hash.slice(1)));
	return { hash, words, sheet };
}

/**
 * Open a project by its link in this page.
 *
 * @param {Page} page
 * @param {string} hash `#pad=…`, with or without a sheet
 * @param {{ who?: 'anonymous' | 'nostr' }} [options]
 */
export async function openProject(page, hash, { who = 'anonymous' } = {}) {
	await page.goto(`/${hash}`);
	await page.getByTestId(`start-${who}`).click();
	await page.getByTestId('start-open').click();
	await opened(page);
}

/**
 * Answer the start card, with or without a passkey, and wait for the project.
 *
 * A new project is private with a passkey, and without one `kind` has to say
 * 'open', as a person has to.
 *
 * @param {Page} page on the start card already
 * @param {{ who: 'anonymous' | 'passkey-create' | 'passkey-use' | 'nostr', name?: string,
 *   keep?: boolean, kind?: 'open' | 'private', button: 'start-new' | 'start-open' }} choice
 */
export async function answerStartCard(page, { who, name, keep, kind, button }) {
	// The first step: who writes. The rest is on the second. A spec that is
	// there already (it chose before, or a start failed) goes back first.
	const change = page.getByTestId('start-change-who');
	if (await change.isVisible()) await change.click();
	await page.getByTestId(`start-${who}`).click();
	if (name != null) await page.getByTestId('start-name').fill(name);
	// After who writes: that answer sets the choice anew.
	if (kind != null) await page.getByTestId(`start-kind-${kind}`).check();
	if (keep != null) await page.getByTestId(keep ? 'start-keep' : 'start-memory').check();
	await page.getByTestId(button).click();
	await opened(page);
}

/** @param {Page} page */
async function opened(page) {
	await expect(
		page.getByTestId('project-words').or(page.getByTestId('project-private'))
	).toBeVisible({ timeout: 60_000 });
	await page.waitForFunction(() => /** @type {any} */ (window).__padE2E != null);
}

/**
 * @template T
 * @param {Page} page
 * @param {string} method a method of the test hook
 * @param {unknown[]} args
 * @returns {Promise<T>}
 */
export function ask(page, method, ...args) {
	return page.evaluate(
		([name, rest]) => /** @type {any} */ (window).__padE2E[name](...rest),
		/** @type {[string, unknown[]]} */ ([method, args])
	);
}

/**
 * @param {Page} page
 * @param {string} sheet
 * @returns {Promise<string | null>} the sheet's text, or null if this browser has no such sheet
 */
export const textOf = (page, sheet) => ask(page, 'getText', sheet);

/**
 * Type into the sheet on screen, at its start or at its end.
 *
 * @param {Page} page
 * @param {string} text
 * @param {{ at?: 'start' | 'end', delay?: number }} [options]
 */
export async function type(page, text, { at = 'end', delay = 0 } = {}) {
	await page.getByTestId('sheet-text').click();
	await page.keyboard.press(at === 'start' ? 'ControlOrMeta+Home' : 'ControlOrMeta+End');
	await page.keyboard.type(text, { delay });
}

/**
 * Wait until two browsers are connected directly, in both directions.
 *
 * Direct is the connection's limits, not its address: a relayed connection is
 * limited, and OrbitDB's heads exchange and bitswap do not run on one.
 *
 * @param {Page} a
 * @param {Page} b
 */
export async function connectedDirectly(a, b) {
	const [idA, idB] = await Promise.all([ask(a, 'getPeerId'), ask(b, 'getPeerId')]);
	await expect
		.poll(async () => (await directTo(a, idB)) && (await directTo(b, idA)), { timeout: 90_000 })
		.toBe(true);
}

/**
 * @param {Page} page
 * @param {string} peer
 */
async function directTo(page, peer) {
	/** @type {{ remotePeer: string, limited: boolean }[]} */
	const connections = await ask(page, 'getConnections');
	return connections.some((c) => c.remotePeer === peer && c.limited === false);
}

/**
 * The connections of a page that are not to a relay.
 *
 * @param {Page} page
 */
export async function connectionsToOthers(page) {
	/** @type {string[]} */
	const relays = await ask(page, 'getRelayPeerIds');
	/** @type {{ remotePeer: string, limited: boolean, remoteAddr: string }[]} */
	const connections = await ask(page, 'getConnections');
	return connections.filter((c) => !relays.includes(c.remotePeer));
}

/** Where the relay this suite started answers over HTTP. */
export function relayHttpOrigin() {
	const info = JSON.parse(readFileSync(new URL('../relay-info.json', import.meta.url), 'utf8'));
	return /** @type {string} */ (info.httpOrigin);
}

/**
 * What the relay says about a database, or null while it does not know it.
 *
 * An operator's endpoint, asked by the test only. The app never calls it.
 *
 * @param {string} address
 */
export async function relayRecord(address) {
	const response = await fetch(
		`${relayHttpOrigin()}/pinning/databases?address=${encodeURIComponent(address)}`
	);
	if (!response.ok) return null;
	const payload = await response.json();
	return payload?.databases?.[0] ?? null;
}

/**
 * Whether the relay holds one entry of a database.
 *
 * The relay's record of a database (`relayRecord`) is taken when it first
 * syncs it and says nothing about what was written afterwards. This asks about
 * one entry, now. An operator's endpoint as well: the app never calls it.
 *
 * @param {string} address
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
export async function relayHasEntry(address, hash) {
	const response = await fetch(`${relayHttpOrigin()}/pinning/has-entry`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ dbAddress: address, entryHash: hash })
	});
	if (!response.ok) return false;
	return (await response.json()).hasEntry === true;
}

/**
 * Wait until the relay holds everything a browser has written and read: its
 * newest entries, and so, since the relay fetches what they rest on, the rest.
 *
 * Closing the authors before that would test an empty or a stale project.
 *
 * @param {Page} page
 */
export async function relayHoldsWhatThisBrowserHas(page) {
	const { address } = await ask(page, 'getProject');
	/** @type {string[]} */
	const heads = await ask(page, 'getHeads');
	expect(heads.length).toBeGreaterThan(0);
	await expect
		.poll(
			async () =>
				(await Promise.all(heads.map((hash) => relayHasEntry(address, hash)))).every(Boolean),
			{ timeout: 120_000, intervals: [1_000] }
		)
		.toBe(true);
}
