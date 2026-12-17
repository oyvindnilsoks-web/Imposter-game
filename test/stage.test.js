'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

test('the scene on the board never uses the list of impostors', () => {
  const code = read('stage.js').replace(/\/\/.*$/gm, '');
  assert.ok(!/impostorIds|isImpostor|is_impostor|mates|myRole|mission/.test(code), 'stage.js must not touch anything that reveals who the impostors are');
});

test('only the board loads the scene, not the phones or the teacher page', () => {
  assert.match(read('board.html'), /stage\.js/);
  assert.doesNotMatch(read('index.html'), /stage\.js|phaser/i);
  assert.doesNotMatch(read('host.html'), /stage\.js|phaser/i);
});
