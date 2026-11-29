import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parse, serialize } from 'parse5';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
const preview = !process.argv.includes('--release');
const destination = preview ? 'out-preview' : 'out';
const contactApi = 'https://abroad-o-contact-form.abroad-o.workers.dev';
const placeholder = 'app/site-content.generated.json';
const analytics = /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?|^\/js\/analytics\.js(?:\?|$)/;
const source = '_site';
const nextExport = 'out-next';

function child(node, tag) {
  const match = node.childNodes.find((item) => item.tagName === tag);
  assert.ok(match, `Missing <${tag}>`);
  return match;
}

function attr(node, name) {
  return node.attrs?.find((item) => item.name === name)?.value;
}

function remove(parent, predicate) {
  parent.childNodes = parent.childNodes.filter((node) => !predicate(node));
}

function htmlEscape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function attributes(node) {
  return node.attrs.map(({ name, value }) => ` ${name}="${htmlEscape(value)}"`).join('');
}

function shell(file) {
  const html = child(parse(fs.readFileSync(file, 'utf8')), 'html');
  return { html, head: child(html, 'head'), body: child(html, 'body') };
}

function prepareDocument(file) {
  const { html, head, body } = shell(path.join(source, file));
  if (preview) {
    remove(head, (node) => node.tagName === 'script' && analytics.test(attr(node, 'src') ?? ''));
    remove(head, (node) => node.tagName === 'meta' && attr(node, 'name') === 'robots');
  }
  const bodyMarkup = serialize(body);
  if (file === 'form.html') assert.ok(bodyMarkup.includes(`data-contact-api="${contactApi}"`));
  return {
    htmlAttrs: attributes(html),
    bodyAttrs: attributes(body),
    head: serialize(head) + (preview && file === 'form.html'
      ? '<script src="/__hp_preview/contact/turnstile.js"></script>'
      : ''),
    body: preview && file === 'form.html'
      ? bodyMarkup.replace(`data-contact-api="${contactApi}"`, 'data-contact-api="/__hp_preview/contact"')
      : bodyMarkup,
  };
}

function gatherFiles() {
  return fs.readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(source, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.split('/').some((segment) => segment.startsWith('.')))
    .sort();
}

function renderExport(file, document) {
  const { head, body } = shell(path.join(nextExport, file));
  remove(head, (node) => node.tagName === 'meta' &&
    (attr(node, 'charset') !== undefined || attr(node, 'name') === 'viewport'));
  return `<!DOCTYPE html><html${document.htmlAttrs}><head>${document.head}${serialize(head)}<link rel="stylesheet" href="/_next/hp-site.css"></head><body${document.bodyAttrs}>${serialize(body)}</body></html>\n`;
}

function nextInlineHashes(file) {
  const { body } = shell(file);
  return body.childNodes.filter((node) => node.tagName === 'script' && !attr(node, 'src'))
    .map((node) => node.childNodes.map((text) => text.value).join(''))
    .map((script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`);
}

function readSiteHeaders() {
  return Object.fromEntries(Array.from(fs.readFileSync('.htaccess', 'utf8')
    .matchAll(/^Header always set ([\w-]+) "([^"]+)"\r?$/gm), ([, name, value]) => [name, value]));
}

function build() {
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
  execFileSync(process.execPath, ['scripts/build-site.mjs'], { stdio: 'inherit' });
  const files = gatherFiles();
  const pages = files.filter((file) => file.endsWith('.html') && !file.startsWith('pdfjs/'));
  const documents = Object.fromEntries(pages.map((file) => [file, prepareDocument(file)]));
  fs.writeFileSync(placeholder, JSON.stringify(Object.fromEntries(
    pages.map((file) => [file === 'index.html' ? '/' : `/${file.slice(0, -5)}`, documents[file].body]),
  )));
  fs.rmSync(nextExport, { recursive: true, force: true });
  execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], { env, stdio: 'inherit' });

  // Keep the original ordered head, body attributes, assets and URL contract.
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  fs.cpSync(`${nextExport}/_next`, `${destination}/_next`, { recursive: true });
  fs.copyFileSync(`${nextExport}/404.html`, `${destination}/404.html`);
  fs.writeFileSync(`${destination}/_next/hp-site.css`, '#hp-site-content { display: contents; }\n');
  for (const file of files) {
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (documents[file]) fs.writeFileSync(target, renderExport(file, documents[file]));
    else fs.copyFileSync(path.join(source, file), target);
  }

  const headers = readSiteHeaders();
  // Workers Static Assets can omit Content-Length inside the Worker.
  const pdfSizes = Object.fromEntries(files
    .filter((file) => /^pdfjs\/(?:1c|2c|4c)_abroad\.pdf$/.test(file))
    .map((file) => [`/${file}`, fs.statSync(path.join(destination, file)).size]));
  const csp = 'Content-Security-Policy-Report-Only';
  const hashes = preview ? {} : Object.fromEntries([...pages, '404.html'].map((file) => {
    const inline = nextInlineHashes(path.join(destination, file));
    return [file, inline.length ? headers[csp].replace('script-src ', `script-src ${inline.join(' ')} `) : headers[csp]];
  }));
  fs.mkdirSync('.next-hp', { recursive: true });
  fs.writeFileSync(`.next-hp/${preview ? 'preview' : 'release'}.json`, JSON.stringify({ files, pages, headers, hashes, pdfSizes }));
  console.log(`Exported ${pages.length} App Router pages and ${files.length - pages.length} original assets to ${destination}`);
}

build();
