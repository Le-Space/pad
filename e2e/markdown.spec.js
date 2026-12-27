// What this measures: a sheet is Markdown, shown formatted or as it stands.
// Two browsers over a direct connection look at one sheet in two views; what
// one formats or ticks reaches the other as text, and looking writes nothing.
import { expect, test } from '@playwright/test';
import {
	answerStartCard,
	ask,
	connectedDirectly,
	openProject,
	startProject,
	textOf,
	type
} from './support/pad.mjs';

test.describe.configure({ mode: 'serial' });

/** @typedef {import('@playwright/test').Page} Page */

/** @type {import('@playwright/test').BrowserContext[]} */
const contexts = [];
/** @type {Page} */
let alice;
/** @type {Page} */
let bob;
/** @type {string} */
let sheet;
/** @type {string} */
let hash;

/**
 * A line of the sheet, as it reads on screen.
 *
 * @param {Page} page
 * @param {number} index
 */
const line = (page, index) => page.locator('.cm-content .cm-line').nth(index);

test.beforeAll(async ({ browser }) => {
	for (let i = 0; i < 2; i += 1) contexts.push(await browser.newContext());
	alice = await contexts[0].newPage();
	bob = await contexts[1].newPage();
	({ hash, sheet } = await startProject(alice));
	await openProject(bob, hash);
	await connectedDirectly(alice, bob);
	// First contact is not measured here. Its slow case is known: up to 30 s
	// after the direct connection opens (AGENTS.md, "The patch is not optional").
	await expect.poll(() => textOf(bob, sheet), { timeout: 60_000 }).toBe('');
});

test.afterAll(async () => {
	await Promise.all(contexts.map((context) => context.close()));
});

test('the toolbar writes Markdown, and both browsers show it formatted', async () => {
	await type(alice, 'Shopping');
	await alice.getByTestId('format-heading').selectOption('1');
	await expect.poll(() => textOf(alice, sheet)).toBe('# Shopping');

	await alice.keyboard.press('ControlOrMeta+End');
	await alice.keyboard.press('Enter');
	await alice.getByTestId('format-task').click();
	await expect(alice.getByTestId('format-task')).toHaveAttribute('aria-pressed', 'true');
	await alice.keyboard.type('Bread');
	// Enter goes on with the list, and on an empty item ends it.
	await alice.keyboard.press('Enter');
	await alice.keyboard.type('Milk');
	await alice.keyboard.press('Enter');
	await alice.keyboard.press('Enter');
	await expect(alice.getByTestId('format-task')).toHaveAttribute('aria-pressed', 'false');
	await alice.keyboard.type('before ');
	await alice.getByTestId('format-bold').click();
	await alice.keyboard.type('noon');
	await ask(alice, 'settled');

	const text = '# Shopping\n- [ ] Bread\n- [ ] Milk\nbefore **noon**';
	for (const page of [alice, bob]) await expect.poll(() => textOf(page, sheet)).toBe(text);

	// Alice's cursor is on the last line: there she sees the signs, Bob none.
	await expect(line(alice, 0)).toHaveText('Shopping');
	await expect(line(alice, 3)).toHaveText('before **noon**');
	await expect(line(bob, 0)).toHaveText('Shopping');
	await expect(line(bob, 0)).toHaveClass(/md-h1/);
	await expect(line(bob, 3)).toHaveText('before noon');
	await expect(bob.locator('.cm-content .md-strong')).toHaveText('noon');
	await expect(bob.getByRole('checkbox', { name: 'Bread' })).not.toBeChecked();
});

test('the keys format too, and undo takes it back', async () => {
	await alice.keyboard.press('ControlOrMeta+End');
	await alice.keyboard.press('Enter');
	await alice.keyboard.type('soon');
	await alice.keyboard.press('Shift+Home');
	// Yjs takes what follows within half a second into the same step.
	await alice.waitForTimeout(600);
	await alice.keyboard.press('ControlOrMeta+i');
	await expect.poll(() => textOf(alice, sheet)).toMatch(/\n\*soon\*$/u);
	await expect(alice.getByTestId('format-italic')).toHaveAttribute('aria-pressed', 'true');
	await alice.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => textOf(alice, sheet)).toMatch(/\nsoon$/u);
	await ask(alice, 'settled');
	await expect(line(bob, 4)).toHaveText('soon');
});

test('a box ticked in one browser is ticked in the other', async () => {
	await bob.getByRole('checkbox', { name: 'Milk' }).click();
	await expect(bob.getByRole('checkbox', { name: 'Milk' })).toBeChecked();
	await ask(bob, 'settled');
	await expect.poll(() => textOf(alice, sheet)).toContain('- [ ] Bread\n- [x] Milk\n');
	await expect(alice.getByRole('checkbox', { name: 'Milk' })).toBeChecked();
	await expect(alice.getByRole('checkbox', { name: 'Bread' })).not.toBeChecked();
});

test('each reader chooses a view, and looking writes nothing', async () => {
	await ask(alice, 'settled');
	const text = await textOf(alice, sheet);
	const heads = await ask(alice, 'getHeads');

	await bob.getByTestId('view-markdown').click();
	await expect(bob.getByTestId('view-markdown')).toHaveAttribute('aria-pressed', 'true');
	await expect(line(bob, 0)).toHaveText('# Shopping');
	await expect(line(bob, 2)).toHaveText('- [x] Milk');
	await expect(bob.locator('.cm-content input')).toHaveCount(0);
	// Alice's view is hers.
	await expect(line(alice, 0)).toHaveText('Shopping');

	await bob.getByTestId('view-live').click();
	await expect(line(bob, 0)).toHaveText('Shopping');
	expect(await textOf(bob, sheet)).toBe(text);
	expect(await ask(bob, 'getHeads')).toEqual(heads);
	expect(await ask(alice, 'getHeads')).toEqual(heads);
});

test('a link shows its words, and its arrow opens the address in a page of its own', async () => {
	await type(alice, '\nSee [the list](https://example.org/list)');
	await ask(alice, 'settled');
	await expect(line(bob, 5)).toHaveText(/^See the list↗/u);
	const arrow = bob.getByRole('link', { name: 'Open https://example.org/list' });
	await contexts[1].route('https://example.org/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<title>There</title>' })
	);
	const [opened] = await Promise.all([contexts[1].waitForEvent('page'), arrow.click()]);
	await expect(opened).toHaveURL('https://example.org/list');
	// It learns neither who opened it nor from where.
	expect(await opened.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
	await opened.close();
});

test('the view is remembered when the browser may keep things', async ({ browser }) => {
	const context = await browser.newContext();
	contexts.push(context);
	const carol = await context.newPage();
	await carol.goto(`/${hash}`);
	await answerStartCard(carol, { who: 'anonymous', keep: true, button: 'start-open' });
	await carol.getByTestId('view-markdown').click();
	await expect(line(carol, 0)).toHaveText('# Shopping');

	await carol.reload();
	await answerStartCard(carol, { who: 'anonymous', button: 'start-open' });
	await expect(line(carol, 0)).toHaveText('# Shopping');
	await expect(carol.getByTestId('view-markdown')).toHaveAttribute('aria-pressed', 'true');
});
