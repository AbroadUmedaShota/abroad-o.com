import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { parse, serialize } from 'parse5';
import { createSiteRouter } from '../web/routing.mjs';

const port = process.env.HP_PREVIEW_PORT ?? '4173';
const staging = process.env.HP_CHECK_STAGING === '1';
const origin = staging ? 'https://abroad-o-hp-web-staging.abroad-o.workers.dev' : `http://127.0.0.1:${port}`;
const password = staging ? JSON.parse(fs.readFileSync('.dev.vars.hp-staging.json')).HP_STAGING_PASSWORD : '';
if (staging) assert.ok(password, 'Missing Cloudflare staging password');
const browserAuth = staging ? { httpCredentials: { username: 'preview', password, origin } } : {};
const headers = staging ? { Authorization: 'Basic ' + Buffer.from('preview:' + password).toString('base64') } : {};
const [urlMatrix, screenshotFolder] = process.argv.slice(2);
const production = 'https://www.abroad-o.com';
const contactApi = 'https://abroad-o-contact-form.abroad-o.workers.dev';
const mockApi = '/__hp_preview/contact';
const manifest = JSON.parse(fs.readFileSync('.next-hp/release.json'));
const route = createSiteRouter(manifest);

function tag(parent, name) {
  const node = parent.childNodes.find((child) => child.tagName === name);
  assert.ok(node, `Expected <${name}>`);
  return node;
}

function siteContent(body) {
  const node = body.childNodes.find((item) => item.attrs?.some(({ name, value }) =>
    name === 'id' && value === 'hp-site-content'));
  assert.ok(node, 'Missing Next.js page content');
  return node;
}

function inspect(html) {
  const root = tag(parse(html), 'html');
  return { head: tag(root, 'head'), body: tag(root, 'body') };
}

for (const file of manifest.files) {
  const original = fs.readFileSync(path.join('_site', file));
  const release = fs.readFileSync(path.join('out', file));
  const preview = fs.readFileSync(path.join('out-preview', file));
  if (!manifest.pages.includes(file)) {
    assert.ok(release.equals(original) && preview.equals(original), `Changed asset ${file}`);
    continue;
  }
  const document = inspect(original.toString());
  const exported = inspect(release.toString());
  const local = inspect(preview.toString());
  assert.ok(serialize(exported.head).startsWith(serialize(document.head)), `Changed head ${file}`);
  assert.deepEqual(exported.body.attrs, document.body.attrs, `Changed body attributes ${file}`);
  const originalBody = serialize(document.body);
  assert.equal(serialize(siteContent(exported.body)), originalBody, `Changed body ${file}`);
  assert.equal(serialize(siteContent(local.body)), file === 'form.html'
    ? originalBody.replace(`data-contact-api="${contactApi}"`, `data-contact-api="${mockApi}"`)
    : originalBody, `Unexpected preview changes ${file}`);
  assert.ok(!serialize(local.head).includes('googletagmanager.com/gtag/js'));
  if (file === 'form.html') {
    assert.ok(serialize(local.head).includes(`${mockApi}/turnstile.js`));
    assert.ok(!preview.includes(contactApi));
    assert.ok(!release.includes(mockApi));
  }
}
console.log(`Source parity: ${manifest.pages.length} pages and ${manifest.files.length - manifest.pages.length} byte-identical assets.`);

if (staging) {
  for (const url of ['/', '/form.html', '/js/contact-form.js', mockApi + '/config']) {
    const response = await fetch(origin + url, { redirect: 'manual' });
    assert.equal(response.status, 401, url);
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    await response.body?.cancel();
  }
  const response = await fetch(origin + '/form.html', { headers });
  assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(response.headers.get('content-security-policy'), /form-action 'none'/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const html = await response.text();
  assert.ok(html.includes(`data-contact-api="${mockApi}"`));
  assert.ok(!html.includes(contactApi));
  console.log('Staging access, cache policy, CSP, search exclusion and mock target verified.');
}

if (urlMatrix) {
  const rows = fs.readFileSync(urlMatrix, 'utf8').trim().split(/\r?\n/)
    .map((line) => line.match(/^HP,(GET|HEAD),([^,]+),(\d+),([^,]*),([^,]*),([^,]*),/)).filter(Boolean);
  assert.ok(rows.length > 0, 'No HP URLs in matrix');
  let previewUrls = 0;
  for (const [, method, value, code, location, canonical, type] of rows) {
    const url = new URL(value);
    const response = url.origin !== production
      ? await route(new Request(url, { method }), () => assert.fail('Redirect accessed a static asset'))
      : await fetch(origin + url.pathname + url.search, { method, headers, redirect: 'manual' });
    if (url.origin === production) previewUrls += 1;
    assert.equal(response.status, Number(code), value);
    if (location) assert.equal(new URL(response.headers.get('location'),
      url.origin === production ? production : url.origin).href, location, value);
    if (code === '200') {
      const actualType = response.headers.get('content-type').split(';')[0];
      const scriptMimeTypes = ['text/javascript', 'application/javascript'];
      if (scriptMimeTypes.includes(type)) assert.ok(scriptMimeTypes.includes(actualType), value);
      else assert.equal(actualType, type, value);
      if (canonical) assert.ok((await response.text()).includes(`rel="canonical" href="${canonical}"`), value);
      else if (response.body) await response.body.cancel();
    } else if (response.body) await response.body.cancel();
  }
  console.log(`URL parity: ${rows.length} matrix rows (${previewUrls} on the preview, ${rows.length - previewUrls} host/scheme rules offline).`);
}

const repairedPages = { about: '/about.html', aggregate: '/aggregate.html', edit: '/edit.html',
  largeformat: '/largeformat.html', microfilm: '/microfilm.html',
  servicePack: '/service-pack.html', legacyLargeformat: '/slick/largeformat.html' };
const pages = { home: '/', service: '/service.html', news: '/news.html',
  article: '/news/news_260616.html', form: '/form.html', thanks: '/thank.html', ...repairedPages };
const sizes = [320, 375, 768, 1024, 1440];
const escapedPosts = [];
const pageErrors = [];
const patternWarnings = [];
const overflows = [];

async function protect(page) {
  page.on('pageerror', (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  page.on('console', (message) => {
    if (/Pattern attribute value.*Invalid regular expression/i.test(message.text())) {
      patternWarnings.push(page.url());
    }
  });
  await page.route('**/*', (network) => {
    const request = network.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      if (request.method() !== 'POST') return network.continue();
      if (url.pathname === mockApi + '/submit') {
        const referrer = request.headers()['referer'];
        if (staging && referrer && new URL(referrer).searchParams.get('preview') === 'network') {
          return network.abort('timedout');
        }
        return network.continue();
      }
    }
    if (request.method() !== 'GET' || url.origin === contactApi || url.hostname === 'challenges.cloudflare.com') {
      escapedPosts.push(url.origin + url.pathname);
    }
    return network.fulfill({ status: 204, body: '' });
  });
}

async function layout(page, name, url, width) {
  const response = await page.goto(origin + url);
  assert.equal(response.status(), 200, url);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.title(), url);
  const measure = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    innerWidth,
    dpr: devicePixelRatio,
    visualScale: visualViewport.scale,
    broken: [...document.images].filter((image) => image.getAttribute('loading') !== 'lazy' &&
      image.complete && image.naturalWidth === 0).map((image) => image.currentSrc),
  }));
  const allowedOverflow = Object.hasOwn(repairedPages, name) ? 0 : 1;
  if (measure.content > measure.viewport + allowedOverflow) overflows.push({ width, name, ...measure });
  assert.deepEqual(measure.broken, [], `${name} at ${width}`);
  if (screenshotFolder && (width === 375 || width === 1440 || width === 'zoom200')) {
    await page.screenshot({ path: path.join(screenshotFolder, `${name}-${width}.png`), animations: 'disabled' });
    if (name === 'home') {
      const certification = page.locator('section').filter({ has: page.locator('.certification-panel') });
      await page.locator('.certification-panel').scrollIntoViewIfNeeded();
      await page.locator('.certification-panel img').evaluateAll((images) =>
        Promise.all(images.map((image) => {
          image.loading = 'eager';
          return image.decode();
        })));
      await expect(certification).toContainText('10862401(07)');
      await certification.screenshot({ path: path.join(screenshotFolder, `certifications-${width}.png`), animations: 'disabled' });
    }
  }
  return measure;
}

if (screenshotFolder) fs.mkdirSync(screenshotFolder, { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of sizes) {
    const context = await browser.newContext({ ...browserAuth, viewport: { width, height: width < 768 ? 812 : 900 },
      isMobile: width < 768, hasTouch: width < 768 });
    const page = await context.newPage();
    await protect(page);
    for (const [name, url] of Object.entries(pages)) await layout(page, name, url, width);
    await context.close();
    console.log(`Rendered ${Object.keys(pages).length} pages at ${width}px.`);
  }

  const page = await browser.newPage({ ...browserAuth, viewport: { width: 375, height: 812 } });
  await protect(page);
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === origin + mockApi + '/submit') posts.push(request.postDataJSON());
  });
  const fields = { enterprise: '株式会社ローカル検証', name: '検証担当', email: 'local@example.invalid',
    phone: ' +81 (3) 0000-0000 ', inquiry_details: 'ローカルの模擬データ' };
  const feedback = page.locator('#form-feedback');
  const confirmation = page.locator('#turnstile-container input[type=checkbox]');
  const submit = page.locator('.btn-submit');

  async function fillForm(scenario) {
    await page.goto(`${origin}/form.html?preview=${scenario}`);
    await confirmation.waitFor();
    assert.equal(await submit.isDisabled(), true);
    await confirmation.check();
    await page.locator('#contactForm').evaluate((form) => form.requestSubmit());
    assert.equal(await page.locator('#enterprise').evaluate((field) => field === document.activeElement), true);
    for (const [id, value] of Object.entries(fields)) await page.locator(`#${id}`).fill(value);
    await page.locator('#consent').check();
  }

  for (const scenario of ['200', '202', '503', 'network']) {
    const before = posts.length;
    await fillForm(scenario);
    if (scenario === '200') {
      const phone = page.locator('#phone');
      await phone.fill('03-ABCD-0000');
      await page.locator('#contactForm').evaluate((form) => form.requestSubmit());
      await expect(phone).toBeFocused();
      await expect(phone).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#phone-error')).toBeVisible();
      assert.equal(posts.length, before);
      await phone.fill(fields.phone);
    }
    await page.locator('#contactForm').evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    if (scenario === '200') {
      await page.waitForURL(origin + '/thank.html');
    } else if (scenario === '202') {
      await expect(feedback).toContainText('配信状況を確認中');
      assert.equal(await submit.isDisabled(), true);
      assert.equal(await page.locator('#inquiry_details').inputValue(), fields.inquiry_details);
    } else {
      await expect(feedback).toContainText('入力内容は保持されています');
      assert.equal(await page.locator('#inquiry_details').inputValue(), fields.inquiry_details);
      await confirmation.check();
      await submit.click();
      await expect(feedback).toContainText('入力内容は保持されています');
      assert.equal(posts[before].submissionId, posts[before + 1].submissionId);
    }
    assert.equal(posts.length - before, ['503', 'network'].includes(scenario) ? 2 : 1, scenario);
  }
  await page.goto(origin + '/form?service=speed-ad');
  assert.match(await page.locator('#inquiry_details').inputValue(), /SPEED AD/);
  console.log('Form mock: phone validation without warnings, successful navigation, 202, 503, network error, duplicate click, input and retry ID retention.');
} finally {
  await browser.close();
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'abroad-hp-next-zoom-'));
try {
  const preferences = path.join(profile, 'Default', 'Preferences');
  fs.mkdirSync(path.dirname(preferences), { recursive: true });
  fs.writeFileSync(preferences, JSON.stringify({ partition: { default_zoom_level: { x: Math.log(2) / Math.log(1.2) } } }));
  const context = await chromium.launchPersistentContext(profile, { ...browserAuth, channel: 'chromium', headless: true,
    viewport: null, args: ['--window-size=1440,900', '--no-first-run'] });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await protect(page);
    for (const [name, url] of Object.entries(pages)) {
      const zoom = await layout(page, name, url, 'zoom200');
      assert.ok(Math.abs(zoom.dpr - 2) < 0.1 && zoom.visualScale === 1 && zoom.innerWidth <= 730,
        `Native 200% zoom did not apply: ${JSON.stringify(zoom)}`);
    }
  } finally {
    await context.close();
  }
  console.log(`Rendered ${Object.keys(pages).length} pages at native 200% zoom.`);
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}

assert.deepEqual(escapedPosts, [], 'A form request escaped the preview mock');
assert.deepEqual(patternWarnings, [], 'Invalid pattern attribute warnings');
assert.deepEqual(pageErrors, [], 'Uncaught browser errors');
assert.deepEqual(overflows, [], 'Horizontal overflow');
