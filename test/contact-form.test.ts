/**
 * What a visitor reads when the contact form can't be sent, in a real browser.
 * Needs Chromium: `npx playwright install chromium`, or CHROMIUM_PATH.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { NOT_SENT } from '../src/utils/contact.ts';
import { HUMAN, startSite } from './site.ts';

let site: Awaited<ReturnType<typeof startSite>>;
let browser: Browser;
let page: Page;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  site = await startSite(async (call) => {
    const data = { title: 'Contact', layout: [{ _type: 'contact_form', _version: 1, _key: 'form' }] };
    const { item } = await call('POST', '/_emdash/api/content/pages', { slug: 'contact', data });
    await call('POST', `/_emdash/api/content/pages/${item.id}/publish`, {});
  });
  page = await browser.newPage();
  // Turnstile's widget, already solved
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.turnstile = {
        render: (box) => { box.innerHTML = '<input type="hidden" name="cf-turnstile-response" value="${HUMAN}">'; return 'widget'; },
        reset() {}, remove() {},
      }; onTurnstileLoad();`,
    }),
  );
});
after(async () => {
  await browser?.close();
  await site?.stop();
});

/** Fills in and sends the form; returns what the page then says. */
async function send(says = '#contact-form .banner') {
  await page.goto(`${site.origin}/contact/`);
  await page.check('[name="topic"][value="service"]');
  await page.fill('#name', 'Ana');
  await page.fill('#email', 'ana@example.org');
  await page.fill('#message', 'Hello there');
  await page.click('#contact-form button[type="submit"]');
  return (await page.locator(says).innerText({ timeout: 5000 })).trim();
}


test('a visitor is told when the message is sent', async () => {
  assert.match(await send('.sent'), /^Message sent\s+We will reply to ana@example\.org\.$/);
  assert.equal(await page.locator('#contact-form').count(), 0);
});

test('a visitor is told when the message could not be sent, and keeps what they wrote', async () => {
  await page.route('**/_actions/contact/', (route) => route.abort());
  assert.equal(await send(), NOT_SENT, 'no connection');
  assert.equal(await page.inputValue('#message'), 'Hello there');
  await page.unroute('**/_actions/contact/');

  // An error page from in front of the site, not an answer from the form's action
  await page.route('**/_actions/contact/', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }));
  assert.equal(await send(), NOT_SENT, 'an error page');
});
