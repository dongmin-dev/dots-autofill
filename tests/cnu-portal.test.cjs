// Run with Playwright and Chromium available: node --test tests/cnu-portal.test.cjs
// Set CHROMIUM_PATH to use an existing Chrome or Chromium executable.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const fillScript = readFileSync(join(__dirname, '..', 'fill.js'), 'utf8');
const origin = 'https://dcs-lcms.cnu.ac.kr';
const portalPage = `${origin}/login`;
const handler = '/js/page/login/login-cffc331d683e17c22fc6596d953b4499.js';
const transport = '/js/assets/h.comm-93b56815b1f3539bad3a0cfd7972cf16.js';
const username = 'synthetic-portal-user';
const password = 'synthetic-portal-password';
const portalMarkup = `<!doctype html>
  <script src="${handler}"></script>
  <script src="${transport}"></script>
  <form name="loginForm">
    <input type="hidden" name="univ_no" value="CNU">
    <div id="cnuAuthDiv">
      <input type="checkbox" name="cnu_auth" id="cnu_auth" data-src="login" data-act="cnuAuthCheck" checked>
    </div>
    <input type="text" name="user_id" data-src="login" data-act="enterLogin">
    <input type="password" name="user_password" data-src="login" data-act="enterLogin">
    <button type="button" data-src="login" data-act="clickLogin">Sign in</button>
  </form>`;

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    channel: 'chromium',
    headless: true,
  });
});
after(async () => browser?.close());

async function fixture(t, { url = portalPage, markup = portalMarkup, initialize } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const requests = [];
  await context.route('**/*', route => {
    const request = route.request();
    requests.push([request.method(), request.url()]);
    if (request.resourceType() === 'document' && request.method() === 'GET' && new URL(request.url()).pathname === new URL(url).pathname) {
      return route.fulfill({ contentType: 'text/html', body: markup });
    }
    if (request.resourceType() === 'script') {
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    }
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(credentials => {
    window.autofillRequests = 0;
    window.loginActions = 0;
    chrome.runtime = {
      async sendMessage() {
        window.autofillRequests += 1;
        return { data: credentials };
      },
    };
    document.addEventListener('submit', event => {
      event.preventDefault();
      window.loginActions += 1;
    });
    document.querySelector('[data-act="clickLogin"]')?.addEventListener('click', () => {
      window.loginActions += 1;
    });
  }, { username, password });
  if (initialize) {
    await page.evaluate(initialize);
  }
  await page.addScriptTag({ content: fillScript });
  return { page, requests };
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function values(page) {
  return page.evaluate(() => [...document.querySelectorAll('input[type="text"], input[type="password"]')].map(input => input.value));
}

test('fills the verified CNU Portal fields without submitting or navigating', async t => {
  const { page, requests } = await fixture(t);
  await settle(page);
  assert.deepEqual(await values(page), [username, password]);
  assert.deepEqual(await page.evaluate(() => [window.autofillRequests, window.loginActions]), [1, 0]);
  assert.equal(page.url(), portalPage);
  assert.equal(requests.filter(([method]) => method !== 'GET').length, 0);
});

test('waits for Portal mode and clears only autofilled values when switching to General', async t => {
  const { page } = await fixture(t, { markup: portalMarkup.replace(' checked>', '>') });
  await settle(page);
  assert.deepEqual(await values(page), ['', '']);
  assert.equal(await page.evaluate(() => window.autofillRequests), 0);

  const toggle = page.locator('#cnu_auth');
  await toggle.check();
  await settle(page);
  assert.deepEqual(await values(page), [username, password]);

  await page.locator('input[name="user_id"]').fill('manually-edited-fixture');
  await toggle.uncheck();
  await settle(page);
  assert.deepEqual(await values(page), ['manually-edited-fixture', '']);
  assert.equal(await page.evaluate(() => window.loginActions), 0);
});

test('rechecks the Portal form before filling the password', async t => {
  const { page } = await fixture(t, { initialize: () => {
    document.querySelector('input[name="user_id"]').addEventListener('input', () => {
      document.forms.namedItem('loginForm').action = 'https://different.example/collect';
    });
  } });
  await settle(page);
  assert.equal(await page.evaluate(() => window.autofillRequests), 1);
  assert.deepEqual(await values(page), ['', '']);
});

const rejectionCases = [
  ['different host', { url: 'https://other.example/login' }],
  ['insecure scheme', { url: 'http://dcs-lcms.cnu.ac.kr/login' }],
  ['different port', { url: `${origin}:8443/login` }],
  ['different path', { url: `${origin}/login/` }],
  ['redirect query', { url: `${portalPage}?redirectUrl=https://different.example/` }],
  ['URL fragment', { url: `${portalPage}#login` }],
  ['different campus', { markup: portalMarkup.replace('value="CNU"', 'value="OTHER"') }],
  ['hidden Portal switch', { markup: portalMarkup.replace('id="cnuAuthDiv"', 'id="cnuAuthDiv" hidden') }],
  ['unexpected username field', { markup: portalMarkup.replace('name="user_id"', 'name="other_id"') }],
  ['unexpected password field', { markup: portalMarkup.replace('name="user_password"', 'name="other_password"') }],
  ['duplicate password control', { markup: portalMarkup.replace('</form>', '<input hidden type="password" name="user_password"></form>') }],
  ['new-password form', { markup: portalMarkup.replace('name="user_password"', 'name="user_password" autocomplete="new-password"') }],
  ['cross-origin form action', { markup: portalMarkup.replace('name="loginForm"', 'name="loginForm" action="https://different.example/collect"') }],
  ['unexpected same-origin POST', { markup: portalMarkup.replace('name="loginForm"', 'name="loginForm" method="post" action="/other"') }],
  ['external base URL', { markup: portalMarkup.replace('<script', '<base href="https://different.example/"><script') }],
  ['native submit button', { markup: portalMarkup.replace('type="button"', 'type="submit"') }],
  ['submitter action override', { markup: portalMarkup.replace('type="button"', 'type="button" formaction="https://different.example/collect"') }],
  ['externally associated image submitter', { markup: portalMarkup.replace('name="loginForm"', 'name="loginForm" id="f"') + '<input type="image" form="f">' }],
  ['unverified login script', { markup: portalMarkup.replace(handler, '/js/page/login/login-updated.js') }],
  ['unverified transport script', { markup: portalMarkup.replace(transport, '/js/assets/h.comm-updated.js') }],
  ['second login script', { markup: portalMarkup + '<script src="/js/page/login/login-updated.js"></script>' }],
];

for (const [name, options] of rejectionCases) {
  test(`rejects CNU compatibility for ${name}`, async t => {
    const { page } = await fixture(t, options);
    await settle(page);
    assert.equal(await page.evaluate(() => window.autofillRequests), 0);
    assert((await values(page)).every(value => value === ''));
  });
}

test('preserves generic same-origin POST autofill', async t => {
  const { page } = await fixture(t, {
    url: 'https://generic.example/sign-in',
    markup: '<form method="post" action="/session"><input type="text"><input type="password"></form>',
  });
  await settle(page);
  assert.deepEqual(await values(page), [username, password]);
});

test('continues rejecting generic cross-origin form actions', async t => {
  const { page } = await fixture(t, {
    url: 'https://generic.example/sign-in',
    markup: '<form method="post" action="https://different.example/session"><input type="text"><input type="password"></form>',
  });
  await settle(page);
  assert.equal(await page.evaluate(() => window.autofillRequests), 0);
  assert.deepEqual(await values(page), ['', '']);
});
