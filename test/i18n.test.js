'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const pages = ['index.html', 'host.html', 'board.html'];

// Ordboka hentes rett fra i18n.js, så testen ikke kan komme i utakt med den.
const source = read('public/i18n.js');
const NO = new Function(`return ${source.match(/const NO = (\{[\s\S]*?\n {2}\});/)[1]}`)();
const missing = (keys) => [...new Set(keys)].filter((key) => !(key in NO));
const holes = (text) => (text.match(/\{\w+\}/g) || []).sort().join();

test('every text in the code has a Norwegian translation', () => {
  const keys = [];
  for (const file of fs.readdirSync(path.join(root, 'public')).filter((name) => name.endsWith('.js') && name !== 'i18n.js')) {
    for (const match of read(`public/${file}`).matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) keys.push(match[2].replace(/\\(.)/g, '$1'));
  }
  assert.ok(keys.length > 150, 'the texts are found');
  assert.deepEqual(missing(keys), []);
});

test('every fixed text in the HTML has a Norwegian translation', () => {
  const keys = [];
  const same = /^(ABCD|✊|✋|✌️|\d|[\d.]+ (s|min))$/;
  for (const page of pages) {
    const html = read(`public/${page}`).replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g, '');
    for (const match of html.matchAll(/>([^<]+)</g)) keys.push(match[1].trim());
    for (const match of html.replace(/<meta[^>]*>/g, '').matchAll(/(?:placeholder|aria-label|title)="([^"]+)"/g)) keys.push(match[1]);
  }
  assert.deepEqual(missing(keys.map((key) => key.replace(/&amp;/g, '&')).filter((key) => key && !same.test(key))), []);
});

test('every error message from the database has a Norwegian translation', () => {
  const keys = [...read('supabase/schema.sql').matchAll(/raise exception '((?:''|[^'])*)'/g)].map((match) => match[1].replace(/''/g, "'"));
  assert.ok(keys.length > 30);
  assert.deepEqual(missing(keys), []);
});

test('translations keep the same placeholders', () => {
  for (const [en, no] of Object.entries(NO)) assert.equal(holes(no), holes(en), en);
});

test('every icon that is used exists', () => {
  const icons = new Set([...read('public/icons.js').matchAll(/^ {4}'([\w-]+)': '</gm)].map((match) => match[1]));
  const used = [];
  for (const page of [...pages, 'manual.html']) used.push(...[...read(`public/${page}`).matchAll(/data-icon="([\w-]+)"/g)].map((match) => match[1]));
  for (const file of ['player', 'host', 'board', 'fx', 'arcade', 'stage']) used.push(...[...read(`public/${file}.js`).matchAll(/\bicon\('([\w-]+)'\)/g)].map((match) => match[1]));
  assert.deepEqual(used.filter((name) => !icons.has(name)), []);
});

test('the manual only shows pictures that exist', () => {
  for (const match of read('public/manual.html').matchAll(/src="(\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, 'public', match[1])), match[1]);
});

test('the pages load nothing from Google', () => {
  for (const page of pages) assert.doesNotMatch(read(`public/${page}`), /googleapis|gstatic/);
});
