// What this measures: the start card's Nostr choice. It is offered only to a
// page with a Nostr extension and only for open projects, and the extension is
// asked nothing until somebody clicks the button that starts. An extension
// that says no leaves the card with its reason, and pad then starts without
// it: the node the failed start began is gone.
import { expect, test } from '@playwright/test';
import { withNostrExtension } from './support/nostr.mjs';
import { answerStartCard, ask } from './support/pad.mjs';

/** A private project's link; nothing opens it here. */
const PRIVATE = '#db=zdpuAqHVSBmQADSzHDJK9n5vtM257vbdZQ7F3ZHvcrrzGyd3p';

test('without an extension the first step offers passkeys and no identity, and nothing about Nostr', async ({
	page
}) => {
	await page.goto('/');
	await expect(page.getByTestId('start-who')).toBeVisible();
	await expect(page.getByTestId('start-passkey-use')).toBeVisible();
	await expect(page.getByTestId('start-passkey-create')).toBeVisible();
	await expect(page.getByTestId('start-anonymous')).toBeVisible();
	// The card looks for an extension for two seconds.
	await page.waitForTimeout(2_500);
	await expect(page.getByTestId('start-nostr')).toHaveCount(0);
	// Nothing starts from the first step.
	await expect(page.getByTestId('start-new')).toHaveCount(0);

	await expect(page.getByTestId('start-anonymous-note')).toHaveText(
		'For open projects, which are public.'
	);

	await page.getByTestId('start-anonymous').click();
	await expect(page.getByTestId('start-who-chosen')).toHaveAttribute('data-who', 'none');
	await expect(page.getByTestId('start-kind-private')).toBeDisabled();
	await page.getByTestId('start-change-who').click();
	await expect(page.getByTestId('start-who')).toBeVisible();
});

test('with an extension: offered for open projects, and asked nothing before the start', async ({
	page
}) => {
	const asked = await withNostrExtension(page);
	await page.goto('/');
	await expect(page.getByTestId('start-nostr')).toBeEnabled();
	await expect(page.getByTestId('start-nostr-note')).toHaveText(
		'Nostr extension found · open projects'
	);

	await page.getByTestId('start-nostr').click();
	const chosen = page.getByTestId('start-who-chosen');
	await expect(chosen).toHaveAttribute('data-who', 'nostr');
	// It names the app its statement is for, and a name may travel beside the key.
	await expect(chosen).toContainText(new URL(page.url()).host);
	await expect(page.getByTestId('start-name')).toBeVisible();
	await expect(chosen).toContainText('what is checked is your Nostr key.');
	await expect(chosen).not.toContainText('A passkey made here');
	await expect(page.getByTestId('start-kind-private')).toBeDisabled();
	await expect(page.getByTestId('start-kind-open')).not.toBeChecked();
	await page.waitForTimeout(1_500);
	expect(asked).toEqual({ getPublicKey: 0, signEvent: 0 });
});

test('a private link: the Nostr key is shown, and cannot open it', async ({ page }) => {
	await withNostrExtension(page);
	await page.goto(`/${PRIVATE}`);
	await expect(page.getByTestId('start-private-link')).toBeVisible();
	await expect(page.getByTestId('start-nostr')).toBeDisabled();
	await expect(page.getByTestId('start-nostr-note')).toContainText(
		'A private project needs a passkey'
	);
	await expect(page.getByTestId('start-anonymous-note')).toHaveText(
		'It cannot read this project, or ask to be let in.'
	);
});

test('an extension that says no: its reason on the card, and pad then starts without it', async ({
	page
}) => {
	const asked = await withNostrExtension(page, { refuse: true });
	await page.goto('/');
	await page.getByTestId('start-nostr').click();
	// Nothing is asked of the extension before somebody chose a public project.
	await page.getByTestId('start-new').click();
	await expect(page.getByTestId('start-error')).toContainText('Choose “Open”');
	expect(asked).toEqual({ getPublicKey: 0, signEvent: 0 });

	await page.getByTestId('start-kind-open').check();
	await page.getByTestId('start-new').click();
	await expect(page.getByTestId('start-error')).toContainText('refused getPublicKey');
	await expect(page.getByTestId('start')).toBeVisible();
	expect(asked).toEqual({ getPublicKey: 1, signEvent: 0 });

	await answerStartCard(page, { who: 'anonymous', kind: 'open', button: 'start-new' });
	expect((await ask(page, 'getMe')).did).toBeNull();
});
