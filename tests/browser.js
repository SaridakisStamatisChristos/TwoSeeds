/**
 * Plays the real page: node tests/browser.js [chromium|firefox|webkit]
 * Set CHROME to use a Chrome that is already installed.
 */
import assert from 'node:assert/strict';
import * as playwright from 'playwright';
import { serve } from '../serve.js';
import { GOLDEN } from './golden.js';

const name = process.argv[2] ?? 'chromium';
const server = await serve(0);
const home = `http://localhost:${server.address().port}/`;
const browser = await playwright[name].launch(name === 'chromium'
  ? { executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] }
  : name === 'firefox' ? { headless: !process.env.DISPLAY, firefoxUserPrefs: { 'webgl.force-enabled': true } } : {}); // test machines have no graphics card
const problems = [];

async function open(options, address = home) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.goto(address);
  return page;
}
const year = (page) => page.locator('#when').textContent().then((t) => Number(t.match(/\d+/)?.[0]));
const check = async (label, work) => { await work(); console.log(`ok  ${label}`); };

try {
  const page = await open({ viewport: { width: 1280, height: 800 } }, `${home}#a=${encodeURIComponent('Αθήνα')}&b=Sparta&map=7`);
  await check('a challenge link starts that war', async () => {
    assert.equal(await page.inputValue('#seed-a'), 'Αθήνα');
    assert.equal(await page.inputValue('#map-number'), '7');
    await page.waitForFunction(() => /Year [1-9]/.test(document.querySelector('#when').textContent), null, { timeout: 60000 });
  });
  await check('the map is drawn', async () => {
    assert.ok(await page.isHidden('#map-message'), `${await page.textContent('#map-message')} ${problems.join(' ')}`);
  });
  await check('this browser computes exactly the same war', async () => {
    const got = await page.evaluate(async ({ seeds, days }) => {
      const { War } = await import(new URL('src/engine/war.js', location.href.split('#')[0]).href);
      const war = new War({ seeds });
      for (let i = 0; i < days; i++) war.step();
      return war.fingerprint();
    }, GOLDEN);
    assert.equal(got, GOLDEN.fingerprint);
  });
  await check('pause stops the war', async () => {
    await page.click('#play');
    await page.waitForTimeout(300);
    const before = await year(page);
    await page.waitForTimeout(900);
    assert.equal(await year(page), before);
  });
  await check('a log line replays its moment, then back to live', async () => {
    const live = await year(page);
    await page.locator('#entries button').last().click();
    assert.match(await page.textContent('#when'), /Looking back at year 0/);
    await page.click('#play');
    assert.equal(await year(page), live);
  });
  await check('a tile opens its brain, and the ancestor can be compared', async () => {
    const box = await page.locator('#map').boundingBox();
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.5);
    await page.waitForSelector('#network line');
    assert.match(await page.textContent('#brain-order'), /^It (stays|attacks|sends)/);
    const now = await page.innerHTML('#network');
    await page.click('[data-brain=change]');
    assert.notEqual(await page.innerHTML('#network'), now);
  });
  await check('the rules and the running code can be read', async () => {
    await page.click('#tab-rules');
    assert.ok(await page.isVisible('#page-rules'));
    await page.click('#tab-code');
    await page.waitForFunction(() => document.querySelector('#code').textContent.includes('export function think'));
    await page.click('#close');
  });
  await check('names are shown as text, never as page code', async () => {
    await page.fill('#seed-a', '<img src=x onerror=1>');
    await page.click('#setup .main');
    await page.waitForFunction(() => document.querySelector('#entries').textContent.includes('<img'));
    assert.equal(await page.locator('#entries img').count(), 0);
  });
  await check('a whole war can be fought to the end', async () => {
    await page.fill('#seed-a', 'Rome'); await page.fill('#seed-b', 'Carthage'); await page.fill('#map-number', '1');
    await page.click('#setup .main');
    await page.click('[data-speed=fast]');
    await page.waitForSelector('#result:not([hidden])', { timeout: 180000 });
    assert.match(await page.textContent('#result-text'), /Rome wins in year \d+/);
    await page.click('[data-detail=numbers]');
    assert.ok(await page.locator('#rows tr').count() > 10);
  });
  await check('phone screens fit without sideways scrolling', async () => {
    for (const [width, height] of [[360, 640], [390, 844], [844, 390]]) {
      const phone = await open({ viewport: { width, height }, hasTouch: true });
      await phone.waitForFunction(() => document.querySelectorAll('#entries li').length >= 2);
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`);
      await phone.context().close();
    }
  });
  assert.deepEqual(problems, []);
  console.log(`\nAll page checks passed in ${name}.`);
} finally {
  await browser.close();
  server.close();
}
