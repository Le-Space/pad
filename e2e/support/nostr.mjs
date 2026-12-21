/**
 * A stand-in for a Nostr extension: a NIP-07 signer in software, in the test's
 * own process, put into the page as `window.nostr` before anything of the page
 * loads. The app finds it and uses it as it would Alby's.
 */
import { createSoftwareSigner } from '@le-space/orbitdb-identity-provider-nostr/testing';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * @param {Page} page
 * @param {{ signer?: ReturnType<typeof createSoftwareSigner>, refuse?: boolean }} [options]
 *   `refuse`: say no to every request, as an extension does when somebody
 *   rejects it
 * @returns {Promise<{ getPublicKey: number, signEvent: number }>} how often the
 *   page asked, counted as it asks
 */
export async function withNostrExtension(
	page,
	{ signer = createSoftwareSigner(), refuse = false } = {}
) {
	const asked = { getPublicKey: 0, signEvent: 0 };
	await page.exposeFunction('__testNostrGetPublicKey', () => {
		asked.getPublicKey += 1;
		if (refuse) throw new Error('User rejected');
		return signer.getPublicKey();
	});
	await page.exposeFunction('__testNostrSignEvent', (/** @type {any} */ template) => {
		asked.signEvent += 1;
		if (refuse) throw new Error('User rejected');
		return signer.signEvent(template);
	});
	await page.addInitScript(() => {
		const page = /** @type {any} */ (window);
		page.nostr = {
			getPublicKey: () => page.__testNostrGetPublicKey(),
			signEvent: (/** @type {any} */ template) => page.__testNostrSignEvent(template)
		};
	});
	return asked;
}
