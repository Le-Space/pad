// What this measures: the word between two passkey prompts.
//
// Every other spec runs without it (see AGENTS.md, "Passkeys"). In a real
// browser it is on: each prompt after the first is announced by the
// provider's <passkey-step-dialog>, and starts only from its "Continue".
import { expect, test } from '@playwright/test';
import { addVirtualAuthenticator, recordCeremonies, takeCeremonies } from './support/webauthn.mjs';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * A page with a passkey authenticator and the dialog switched on.
 *
 * @param {import('@playwright/test').Browser} browser
 */
async function pageWithSteps(browser) {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.addInitScript(() => {
		/** @type {any} */ (window).__padPasskeySteps = true;
	});
	await recordCeremonies(page);
	await addVirtualAuthenticator(page);
	return { context, page };
}

/** @param {Page} page */
const dialog = (page) => page.locator('passkey-step-dialog');

/** @param {Page} page */
const ceremoniesSoFar = (page) =>
	page.evaluate(() => /** @type {any} */ (window).__webauthnCeremonies.length);

/**
 * Answer the announcement of prompt `n` of `of`.
 *
 * @param {Page} page
 * @param {number} n
 * @param {number} of
 * @param {'continue' | 'cancel'} answer
 */
async function answerPrompt(page, n, of, answer) {
	// The open dialog only: a closed one still shows the last prompt it named.
	await expect(dialog(page).locator('dialog[open] [part=count]')).toHaveText(
		`Passkey prompt ${n} of ${of}`
	);
	if (answer === 'cancel') {
		await dialog(page).locator('[part=cancel]').click();
		return;
	}
	// "Continue" ignores a click in its first 400 ms, so that a double click
	// cannot answer a prompt nobody has read. Click until the prompt ran.
	const before = await ceremoniesSoFar(page);
	await expect(async () => {
		if ((await ceremoniesSoFar(page)) > before) return;
		await dialog(page).locator('[part=continue]').click({ timeout: 1_000 });
		expect(await ceremoniesSoFar(page)).toBeGreaterThan(before);
	}).toPass({ timeout: 10_000 });
}

test('creating a passkey announces the second and the third prompt', async ({ browser }) => {
	const { context, page } = await pageWithSteps(browser);
	try {
		await page.goto('/');
		await page.getByTestId('start-passkey-create').click();
		await page.getByTestId('start-new').click();

		await answerPrompt(page, 2, 3, 'continue');
		await answerPrompt(page, 3, 3, 'continue');

		await expect(page.getByTestId('project-private')).toBeVisible({ timeout: 60_000 });
		await expect(page.getByTestId('me').getByTestId('author')).toHaveAttribute(
			'data-did',
			/^did:key:z/
		);
		expect((await takeCeremonies(page)).map(({ kind }) => kind)).toEqual(['create', 'get', 'get']);
	} finally {
		await context.close();
	}
});

test('stopping between two prompts asks nothing more, and a second try starts clean', async ({
	browser
}) => {
	const { context, page } = await pageWithSteps(browser);
	try {
		await page.goto('/');
		await page.getByTestId('start-passkey-create').click();
		await page.getByTestId('start-new').click();

		await answerPrompt(page, 2, 3, 'cancel');
		await expect(page.getByTestId('start-error')).toHaveText(
			'Stopped before the passkey was asked. Nothing was written.'
		);
		await expect(page.getByTestId('start')).toBeVisible();
		// The passkey was made, and then nothing more was asked.
		expect((await takeCeremonies(page)).map(({ kind }) => kind)).toEqual(['create']);

		// The passkey is on the authenticator, and this browser kept nothing
		// of it: finding it again takes three prompts.
		await page.getByTestId('start-change-who').click();
		await page.getByTestId('start-passkey-use').click();
		await page.getByTestId('start-new').click();
		await answerPrompt(page, 2, 3, 'continue');
		await answerPrompt(page, 3, 3, 'continue');

		await expect(page.getByTestId('project-private')).toBeVisible({ timeout: 60_000 });
		expect((await takeCeremonies(page)).map(({ kind }) => kind)).toEqual(['get', 'get', 'get']);
	} finally {
		await context.close();
	}
});
