/**
 * The app switch in the header, and the box where an invitation is pasted.
 */
import { expect } from '@playwright/test';

/** @typedef {import('@playwright/test').Page} Page */

/** The address book in the open panel's list. @param {Page} page */
export const contactsRow = (page) =>
	page.getByTestId('apps-row').and(page.locator('[data-app="contacts"]'));

/** Open the panel: the click that looks the connection up. @param {Page} page */
export async function openApps(page) {
	await page.getByTestId('apps-switch').click();
	await expect(page.getByTestId('apps-panel')).toBeVisible();
}

/**
 * From the closed switch to the box, with the invitation in it and sent.
 *
 * @param {Page} page
 * @param {string} invitation
 */
export async function pasteInvitation(page, invitation) {
	await openApps(page);
	await contactsRow(page).click();
	await page.getByTestId('apps-connect').click();
	// The panel made way for the box, and the keyboard is where it is needed.
	await expect(page.getByTestId('apps-panel')).toBeHidden();
	await expect(page.getByTestId('contacts-invitation')).toBeFocused();
	await page.getByTestId('contacts-invitation').fill(invitation);
	await page.getByTestId('contacts-connect').click();
}

/** The six digits on the page, without their gap. @param {Page} page */
export async function digitsOn(page) {
	await expect(page.getByTestId('contacts-code')).toHaveText(/^\d{3}\s\d{3}$/);
	return (await page.getByTestId('contacts-code').innerText()).replace(/\s/g, '');
}

/**
 * What the browser refuses under the page's Content-Security-Policy, from the
 * first script on.
 *
 * @param {Page} page
 */
export async function noteRefused(page) {
	/** @type {string[]} */
	const refused = [];
	await page.exposeFunction('noteViolation', (/** @type {string} */ v) => refused.push(v));
	await page.addInitScript(() => {
		document.addEventListener('securitypolicyviolation', (event) =>
			/** @type {any} */ (window).noteViolation(`${event.effectiveDirective} ${event.blockedURI}`)
		);
	});
	return refused;
}
