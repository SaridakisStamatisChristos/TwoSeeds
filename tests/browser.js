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

const text = (page, id) => page.textContent(id);
const waitYear = (page, least) => page.waitForFunction((n) => Number(document.querySelector('#when').textContent.match(/\d+/)?.[0]) >= n, least, { timeout: 120000 });
const newWar = async (page, seeds, { lead = false, map = 1, years = 300 } = {}) => {
  await page.click('#new-war');
  await page.click('#tab-war');
  while (await page.locator('.side-row').count() > seeds.length) await page.locator('.side-row button').last().click();
  while (await page.locator('.side-row').count() < seeds.length) await page.click('#add-side');
  for (const [i, seed] of seeds.entries()) await page.fill(`#seed-${i}`, seed);
  await page.check(`input[value=${lead ? 'lead' : 'watch'}]`);
  await page.check(`input[name=years][value='${years}']`);
  await page.fill('#map-number', String(map));
  await page.click('#page-war .main');
};

try {
  const page = await open({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }, `${home}#a=${encodeURIComponent('Αθήνα')}&b=Sparta&map=7`);
  await check('an old challenge link still starts its seeds and map', async () => {
    assert.equal(await text(page, '#rivals'), 'Αθήνα against Sparta');
    assert.match(page.url(), /map=7/);
    await waitYear(page, 1);
  });
  await check('the map is drawn', async () => {
    assert.ok(await page.isHidden('#map-message'), `${await text(page, '#map-message')} ${problems.join(' ')}`);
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
    assert.match(await text(page, '#when'), /Looking back at year 0/);
    await page.click('#play');
    assert.equal(await year(page), live);
  });
  await check('a tile opens its brain, and the ancestor can be compared', async () => {
    await page.click('#look');
    await page.waitForSelector('#network line');
    assert.match(await text(page, '#brain-order'), /^It (holds|fights) as/);
    const now = await page.innerHTML('#network');
    await page.click('[data-brain=change]');
    assert.notEqual(await page.innerHTML('#network'), now);
  });
  await check('the rules and the running code can be read', async () => {
    await page.click('#tab-rules');
    assert.ok(await page.isVisible('#page-rules'));
    await page.click('#tab-code');
    for (const file of await page.locator('#file option').evaluateAll((o) => o.map((x) => x.value))) {
      await page.selectOption('#file', file);
      await page.waitForFunction(() => document.querySelector('#code').textContent.includes('export'));
    }
    await page.click('#inside [data-close]');
  });
  await check('names are shown as text, never as page code', async () => {
    await newWar(page, ['<img src=x onerror=1>', 'Ice']);
    await page.waitForFunction(() => document.querySelector('#entries').textContent.includes('<img'));
    assert.equal(await page.locator('#entries img, #rivals img').count(), 0);
  });
  await check('leading a side: a move changes the map and is logged', async () => {
    await newWar(page, ['Troy', 'Mycenae'], { lead: true });
    await page.waitForFunction(() => /ready/.test(document.querySelector('#leader-text').textContent), null, { timeout: 60000 });
    await page.click('[data-move=fort]');
    const box = await page.locator('#map').boundingBox();
    // Tap where Troy's capital is: the star drawn from the map's own data.
    const point = await page.evaluate(async () => {
      const { createMap, SIZES } = await import(new URL('src/engine/map.js', location.href.split('#')[0]).href);
      const { homeNumbers } = await import(new URL('src/engine/war.js', location.href.split('#')[0]).href);
      const map = createMap(...SIZES[2], homeNumbers(['Troy', 'Mycenae']), 1), t = map.capitals[0], row = Math.floor(t / map.width);
      return [t % map.width + 0.5 + 0.5 * (row & 1) - map.width / 2 - 0.25, (row + 0.6) * 0.8660254 - map.height * 0.433 - 0.1, map.width + 0.9, map.height * 0.866 + 0.5];
    });
    const scale = Math.min(box.width / point[2], box.height / point[3]);
    await page.mouse.click(box.x + box.width / 2 + point[0] * scale, box.y + box.height / 2 + point[1] * scale);
    await page.waitForFunction(() => document.querySelector('#entries').textContent.includes('The leader of Troy builds a fort'), null, { timeout: 20000 });
  });
  await check('a war without a limit can be ended by hand, and its link remembers', async () => {
    await newWar(page, ['iron', 'silk'], { years: 0 });
    await waitYear(page, 3);
    assert.doesNotMatch(await text(page, '#when'), / of /);
    await page.click('#end-war');
    assert.ok(await page.isHidden('#result'));
    await page.click('#end-war');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(page.url(), /years=0&end=\d+/);
    assert.match(await text(page, '#entries'), /called off/);
  });
  await check('the tactics page shows what a side learned, tests it and shows an example', async () => {
    await newWar(page, ['Rome', 'Carthage']);
    await page.click('#look');
    await page.click('#tab-tactics');
    assert.match(await text(page, '#tactic-when'), /first exam/);
    await page.click('#inside [data-close]');
    await page.click('[data-speed=fast]');
    await waitYear(page, 76);
    await page.click('#play'); // the proof runs beside the war and may arrive later
    await page.waitForFunction(() => /Discovery: Carthage has learned to feed the front/.test(document.querySelector('#entries').textContent), null, { timeout: 240000 });
    await page.click('#look');
    await page.click('#tab-tactics');
    await page.click('#tactic-sides button >> nth=1');
    assert.equal(await page.locator('#tactic-list li').count(), 14);
    assert.match(await page.locator('#tactic-list li').first().textContent(), /it helps/);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}.tactics.png` });
    await page.locator('#tactic-list button', { hasText: 'Does it help?' }).first().click();
    await page.waitForFunction(() => !/Testing/.test(document.querySelector('#tactic-list').textContent), null, { timeout: 120000 });
    await page.locator('#tactic-list button', { hasText: 'Show me' }).first().click();
    assert.ok(!await page.isVisible('#inside'));
    assert.match(await text(page, '#when'), /Looking back/);
    if (process.env.SHOT) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT}.arrow.png` }); }
  });
  await check('a long war grows brains, and a grown brain can be opened', async () => {
    await newWar(page, ['iron', 'silk'], { years: 1000 });
    await page.click('[data-speed=fast]');
    await page.waitForFunction(() => /are growing: on average/.test(document.querySelector('#entries').textContent), null, { timeout: 240000 });
    await page.click('#play');
    let grown = 0;
    for (let i = 0; i < 40 && !grown; i++) { // most tiles have grown a cell by now, but not all
      const box = await page.locator('#map').boundingBox();
      await page.mouse.click(box.x + box.width * (0.25 + (i % 8) * 0.07), box.y + box.height * (0.3 + Math.floor(i / 8) * 0.1));
      await page.waitForTimeout(250);
      if (!await page.isVisible('#inside')) continue;
      await page.waitForSelector('#network line');
      grown = await page.locator('#network .fresh').count();
      if (grown) assert.match(await text(page, '#brain-facts'), /has grown \d+ new cell/);
      if (process.env.SHOT && grown) await page.screenshot({ path: `${process.env.SHOT}.net.png` });
      await page.click('#inside [data-close]');
    }
    assert.ok(grown > 0);
  });
  await check('a four-sided war can be fought to the end', async () => {
    await newWar(page, ['1', '2', '3', '4']);
    await page.waitForFunction(() => document.querySelectorAll('#shares .name').length === 4);
    await page.click('[data-speed=fast]');
    await page.waitForSelector('#result:not([hidden])', { timeout: 240000 });
    assert.match(await text(page, '#result-text'), /wins in year \d+/);
    await page.click('[data-detail=numbers]');
    assert.ok(await page.locator('#rows tr').count() > 10);
    await page.click('[data-detail=story]');
  });
  await check('the film plays and its picture can be saved', async () => {
    await page.click('#watch-film');
    await page.waitForTimeout(4500);
    const colours = await page.evaluate(() => {
      const c = document.querySelector('#screen'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, seen = new Set();
      for (let i = 0; i < d.length; i += 4004) seen.add(`${d[i] >> 5},${d[i + 1] >> 5},${d[i + 2] >> 5}`);
      return seen.size;
    });
    assert.ok(colours > 5, `${colours} colours`);
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#picture-save')]);
    assert.match(file.suggestedFilename(), /\.png$/);
    await page.click('#film [data-close]');
  });
  await check('a champion can be kept, shared and sent into a new war', async () => {
    await page.click('#keep-champion');
    await page.click('#new-war');
    await page.click('#tab-champions');
    assert.equal(await page.locator('#champion-list li .name').count(), 1);
    await page.click('#champion-list button >> nth=0');
    await page.click('#page-war .main');
    await page.waitForFunction(() => /is a champion raised from the seed/.test(document.querySelector('#entries').textContent));
    const link = page.url();
    assert.match(link, /c0=/);
    const friend = await open({ viewport: { width: 1280, height: 800 } }, link);
    await friend.waitForFunction(() => /is a champion raised from the seed/.test(document.querySelector('#entries').textContent));
    await friend.context().close();
  });
  await check('the daily war remembers today’s tries', async () => {
    await page.click('#new-war');
    await page.click('#tab-daily');
    await page.fill('#daily-seed', 'Oak');
    await page.click('#page-daily .main');
    await page.waitForFunction(() => document.querySelector('#rivals').textContent.startsWith('Oak against'));
    await page.waitForSelector('#result:not([hidden])', { timeout: 240000 });
    assert.match(await text(page, '#result-more'), /Oak is your best seed today/);
    await page.click('#next-map');
    assert.match(await text(page, '#daily-tries'), /Oak/);
    await page.click('#setup [data-close]');
  });
  await check('a first visit starts by asking for seeds, and the names open it again', async () => {
    const fresh = await open({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await fresh.waitForSelector('#seed-0');
    await fresh.fill('#seed-0', 'Olive');
    await fresh.click('#page-war .main');
    await fresh.waitForFunction(() => document.querySelector('#rivals').textContent.startsWith('Olive against'));
    await fresh.click('#rivals');
    assert.equal(await fresh.inputValue('#seed-0'), 'Olive');
    await fresh.context().close();
  });
  await check('phone screens fit without sideways scrolling', async () => {
    for (const [width, height] of [[360, 640], [390, 844], [844, 390]]) {
      const phone = await open({ viewport: { width, height }, hasTouch: true }, `${home}#s=Constantinople&s=Alexandria&s=Thessaloniki&s=Mycenae&map=1&lead=0`);
      await phone.waitForFunction(() => document.querySelectorAll('#entries li').length >= 4);
      const fits = () => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('dialog[open]')].every((d) => d.scrollWidth <= d.clientWidth));
      assert.ok(await fits(), `${width}px`);
      await phone.click('#new-war');
      for (const tab of ['war', 'daily', 'champions']) { await phone.click(`#tab-${tab}`); assert.ok(await fits(), `${tab} at ${width}px`); }
      await phone.click('#setup [data-close]');
      await phone.click('#look');
      for (const tab of ['brain', 'tactics', 'rules']) { await phone.click(`#tab-${tab}`); assert.ok(await fits(), `${tab} at ${width}px`); }
      await phone.context().close();
    }
  });
  assert.deepEqual(problems, []);
  console.log(`\nAll page checks passed in ${name}.`);
} finally {
  await browser.close();
  server.close();
}
