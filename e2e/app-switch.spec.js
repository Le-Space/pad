// What this measures: the app switch where the way is not straight.
//
// Who has no key to keep a connection under sees no switch. The words between
// the passkey prompts are on here, as in a real browser: stopping there
// connects nothing, and the same invitation still works. An address book that
// was closed is told from one that is there, and disconnecting then says that
// it was not told. The page's Content-Security-Policy refuses nothing of it.
//
// contacts.spec.js has the straight way, and what is stored of it.
import { expect, test } from '@playwright/test';
import { openAddressBook } from './support/address-book.mjs';
import { contactsRow, digitsOn, noteRefused, openApps, pasteInvitation } from './support/apps.mjs';
import { startProject } from './support/pad.mjs';
import { addVirtualAuthenticator } from './support/webauthn.mjs';

/** @typedef {import('@playwright/test').Page} Page */

test('without a passkey that gives a key there is no switch', async ({ browser }) => {
	const context = await browser.newContext();
	try {
		const page = await context.newPage();
		await startProject(page);
		await expect(page.getByTestId('me')).toBeVisible();
		await expect(page.getByTestId('apps')).toHaveCount(0);
	} finally {
		await context.close();
	}
});

test('what she stops connects nothing, and a closed address book is told so', async ({
	browser
}) => {
	const context = await browser.newContext();
	/** @type {Awaited<ReturnType<typeof openAddressBook>> | null} */
	let book = await openAddressBook();
	try {
		const page = await context.newPage();
		const refused = await noteRefused(page);
		await addVirtualAuthenticator(page);
		// The words between two prompts, off in a test build unless a page asks (AGENTS.md).
		await page.addInitScript(() => {
			/** @type {any} */ (window).__padPasskeySteps = true;
		});
		await page.goto('/');
		await page.getByTestId('start-passkey-create').click();
		await page.getByTestId('start-new').click();
		await goOn(page, 'Now the key for your data');
		await goOn(page, 'Now confirm your identity');
		// A private one, as nothing else was chosen.
		await expect(page.getByTestId('project-private')).toBeVisible({ timeout: 60_000 });
		const step = page.locator('passkey-step-dialog');
		const shown = step.locator('dialog[open]');

		const invitation = await book.invite();
		await pasteInvitation(page, invitation);
		await expect(shown.locator('[part=count]')).toHaveText('Passkey prompt 1 of 2');
		await expect(shown.locator('[part=title]')).toHaveText('Confirm that this page is yours');
		await step.locator('[part=cancel]').click();
		const problem = page.getByTestId('contacts-problem');
		await expect(problem).toHaveAttribute('data-kind', 'passkey');
		expect(book.pending).toEqual([]);

		// The text is still there, and good for another try.
		await page.getByTestId('contacts-connect').click();
		await expect(problem).toHaveCount(0);
		await goOn(page, 'Confirm that this page is yours');
		await goOn(page, 'Confirm this connection');
		const digits = await digitsOn(page);
		await page.getByTestId('contacts-stop').click();
		await expect(page.getByTestId('contacts-code')).toHaveCount(0);
		await expect(problem).toHaveCount(0);
		// Typed over there all the same: nobody fetches what that allows.
		await book.approve(digits);

		// That invitation is used up; the statement of the day is there already.
		await page.getByTestId('contacts-invitation').fill(await book.invite());
		await page.getByTestId('contacts-connect').click();
		await goOn(page, 'Confirm this connection');
		const again = await digitsOn(page);
		expect(await book.grants()).toEqual([]);
		await book.approve(again);
		await expect(page.getByTestId('contacts-outcome')).toHaveAttribute('data-outcome', 'connected');
		await expect(page.getByTestId('apps-docked')).toHaveAttribute('data-presence', 'here');
		await page.getByTestId('contacts-dismiss').click();
		await expect(page.getByTestId('contacts-outcome')).toHaveCount(0);

		await book.close();
		book = null;
		await openApps(page);
		await expect(contactsRow(page)).toHaveAttribute('data-presence', 'away', { timeout: 90_000 });
		await contactsRow(page).click();
		await expect(page.getByTestId('apps-connect')).toHaveText('Connect again');
		await page.getByTestId('apps-disconnect').click();
		await expect(page.getByTestId('contacts-outcome')).toHaveAttribute(
			'data-outcome',
			'disconnected-here',
			{ timeout: 60_000 }
		);
		await expect(page.getByTestId('apps-docked')).toHaveCount(0);
		await expect(page.getByTestId('apps-detail')).toHaveAttribute('data-state', 'possible');

		expect(refused).toEqual([]);
	} finally {
		await context.close();
		await book?.close();
	}
});

/**
 * Answer the dialog that announces a prompt. "Continue" ignores a click in its
 * first 400 ms, so click until it went.
 *
 * @param {Page} page
 * @param {string} title
 */
async function goOn(page, title) {
	const step = page.locator('passkey-step-dialog');
	const announced = step.locator('dialog[open] [part=title]', { hasText: title });
	await expect(announced).toBeVisible();
	await expect(async () => {
		if (await announced.isVisible())
			await step.locator('[part=continue]').click({ timeout: 1_000 });
		await expect(announced).toBeHidden({ timeout: 500 });
	}).toPass({ timeout: 10_000 });
}
