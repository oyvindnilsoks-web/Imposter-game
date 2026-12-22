// Run only against scripts/local-server.js with IMPOSTER_TEST_SQL=1.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const url = 'http://localhost:' + Number(process.env.PORT || 3000);
const grade = Number(process.argv[2] || 5);
const count = grade === 7 ? 26 : 8;

async function post(path, body) {
  const response = await fetch(url + path, { method: 'POST', body: JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw Error(text);
  return text && JSON.parse(text);
}
const rpc = (name, args) => post('/rest/v1/rpc/imposter_' + name, args);

async function run(browser) {
  const h = { p_host_secret: crypto.randomUUID() };
  const code = await rpc('create_game', h);
  h.p_code = code;
  const players = [];
  for (let i = 0; i < count; i++) {
    const secret = crypto.randomUUID();
    const { playerId } = await rpc('join_game', { p_code: code, p_secret: secret, p_name: 'Pupil ' + (i + 1) });
    players.push({ playerId, secret });
  }
  await rpc('set_grade', { ...h, p_grade: grade });
  await rpc('start_game', h);
  await rpc('set_impostors', { ...h, p_ids: [players[0].playerId] });
  const host = await browser.newPage({ reducedMotion: 'reduce' });
  const board = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });
  const errors = [];
  for (const page of [host, board]) {
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
  }
  await host.addInitScript(data => localStorage.setItem('imposter-host', JSON.stringify(data)), { code, secret: h.p_host_secret });
  await host.goto(url + '/host?lang=en');
  await board.goto(url + '/board?lang=en&code=' + code);
  const next = id => host.locator('#' + id + '-btn:visible');
  await next('night').click();
  await host.locator('#more-box summary').click();
  await host.locator('#night-end-btn').click();
  await board.locator('#task-message').waitFor();
  await post('/__sql', { sql: "update imposter_games set task_ends_at = now() - interval '1 second' where code = $1", params: [code] });
  await board.locator('.b-starter').waitFor();
  assert.equal((await board.locator('.b-starter').innerText()).includes('because'), grade === 7);
  const vote = (i, target) => rpc('cast_vote', { p_code: code, p_secret: players[i].secret, p_target: players[target].playerId });
  await vote(0, 3);
  await board.locator('.tag.ok').first().waitFor();
  assert.equal(await board.locator('.tag.ok').count(), 1);
  await board.screenshot({ path: 'vote-' + grade + '.png' });
  for (let i = 1; i < count; i++) await vote(i, i % 2 ? 2 : 3);
  await next('vote').waitFor();
  assert.equal(await host.locator('#night-btn').isVisible(), false);
  await host.screenshot({ path: 'tie-' + grade + '.png', fullPage: true });
  await next('vote').click();
  await board.getByText('Vote again!', { exact: true }).first().waitFor();
  for (let i = 0; i < count; i++) await vote(i, i === 2 ? 3 : 2);
  await next('night').waitFor();
  assert.deepEqual(errors, []);
  console.log('Round passed', grade, count);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try { await run(browser); } finally { await browser.close(); }
})();
