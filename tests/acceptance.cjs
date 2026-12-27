// 僅用於開發驗收。使用獨立瀏覽器環境與模擬剪貼簿。
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.argv[2] || 'playwright');
const prefix = '/DailyRollCall/';
const types = new Map([
  ['index.html', 'text/html'], ['app.js', 'text/javascript'],
  ['backup.js','text/javascript'], ['adjustments.js','text/javascript'], ['field.js','text/javascript'], ['jobs.js','text/javascript'], ['field.css','text/css'], ['stages.js','text/javascript'], ['dates.js','text/javascript'], ['templates.js','text/javascript'], ['reports.js','text/javascript'], ['plans.js','text/javascript'], ['rest.js','text/javascript'], ['groups.js','text/javascript'], ['schedules.js', 'text/javascript'], ['style.css', 'text/css'], ['icon.png', 'image/png']
]);

const server = http.createServer((req, res) => {
  const file = req.url === prefix ? 'index.html' : req.url.slice(prefix.length).split('?')[0];
  if (!req.url.startsWith(prefix) || !types.has(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type', types.get(file));
  res.end(fs.readFileSync(path.join(__dirname, '..', file)));
});

let checks = 0;
function pass(description) {
  console.log('OK', ++checks, description);
}

async function run(browser) {
  const url = 'http://127.0.0.1:' + server.address().port + prefix;
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles', hasTouch: true
  });
  page.setDefaultTimeout(3000);
  const errors = [];
  const requests = new Set();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.add(request.url()));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async value => { window.copied = value; } }
    });
  });
  const time = iso => page.clock.setFixedTime(new Date(iso));
  await time('2026-12-15T16:01:00Z');
  await page.goto(url);
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const report = () => el('#preview').inputValue();
  const date = () => el('#date').inputValue();
  const workspace = () => page.evaluate(()=>JSON.parse(localStorage.getItem('DailyRollCall.workspace.v3')));
  const readDay = async () => (await workspace()).day;
  const readPeople = async () => (await workspace()).groups[0].people;
  async function createGroup() {
    await click('#startGroup');
    await el('#teamName').fill('餐飲');
    await click('#teamSave');
    await click('#teamClose');
  }
  const schedule = el('#schedule .row');
  const shift = async (index,value) => {
    await click('#adjust');
    await schedule.nth(index).locator('input').nth(value).check();
    await click('#backRoll');
  };
  const submit = async name => {
    await el('#name').fill(name);
    await click('#save');
  };
  const confirm = async (button, accept) => {
    let seen = false;
    page.once('dialog', async dialog => {
      seen = dialog.type() === 'confirm';
      await (accept ? dialog.accept() : dialog.dismiss());
    });
    await button.click();
    assert.ok(seen);
  };
  const counts = async (all, arrived, a, b) => {
    assert.deepEqual(await el('#roll dd').allTextContents(), [all, arrived, all - arrived].map(String));
    assert.deepEqual(await el('#roll .group strong').allTextContents(), [a, b]);
  };
  const layout = async width => {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.evaluate(() =>
      [...document.querySelectorAll('button,.date,.segment label,.arrival')].filter(node => {
        const rect = node.getBoundingClientRect();
        return rect.width && (rect.width < 44 || rect.height < 44);
      }).map(node => node.outerHTML)), []);
  };

  assert.deepEqual([...requests].sort(), [url, url+'app.js?v=1.3.0-rc.1', url+'schedules.js?v=1.3.0-rc.1', url+'groups.js?v=1.3.0-rc.1', url+'field.js?v=1.3.0-rc.1', url+'jobs.js?v=1.3.0-rc.1', url+'field.css?v=1.3.0-rc.1', url+'stages.js?v=1.3.0-rc.1', url+'dates.js?v=1.3.0-rc.1', url+'templates.js?v=1.3.0-rc.1', url+'reports.js?v=1.3.0-rc.1', url+'plans.js?v=1.3.0-rc.1', url+'rest.js?v=1.3.0-rc.1', url+'adjustments.js?v=1.3.0-rc.1', url+'backup.js?v=1.3.0-rc.1', url+'icon.png?v=1.3.0-rc.1', url+'style.css?v=1.3.0-rc.1'].sort());
  assert.ok(await page.evaluate(() => document.images[0].naturalWidth === 180 &&
    getComputedStyle(document.querySelector('.layout')).display === 'grid'));
  assert.equal(await el('#appVersion').textContent(),'每日點名助手 V1.3.0-rc.1');
  pass('子路徑資源與無外部請求');
  assert.ok(await el('#welcome').isVisible());
  await createGroup();
  assert.equal(await date(), '2026-12-16');
  assert.ok(await el('#empty').isVisible());
  assert.equal(await schedule.count(), 0);
  const heading = '12/16（三）餐飲部出勤紀錄\n備註：A班1000上班、B班1300上班\n\n「A班」';
  assert.equal(await report(), heading + '\n\n\n「B班」');
  await counts(0, 0, '0 / 0', '0 / 0');
  await layout(390);
  await el('#add').tap();
  pass('首次空名單、台灣日期、空班標題與手機觸控');

  await submit('   ');
  assert.equal(await el('#roster .row').count(), 0);
  assert.ok(await el('#error').textContent());
  await submit('  測試甲  ');
  await submit('測試甲 ');
  assert.equal(await el('#roster .row').count(), 1);
  assert.match(await el('#error').textContent(), /已存在/);
  const special = '<b>測試&符號</b>';
  for (const name of ['測試乙','測試丙','測試丁',special]) await submit(name);
  const people = await readPeople();
  assert.equal(new Set(people.map(p => p.id)).size, 5);
  assert.equal(people[0].name, '測試甲');
  assert.equal(await el('#roster b').count(), 0);
  await click('#done');
  await page.reload();
  assert.equal(await schedule.count(), 5);
  assert.equal(await el('.segment input:checked').count(), 5);
  assert.equal(await el('.segment input:checked:not([value=""])').count(), 0);
  pass('新增、修剪、空白、重複、唯一 ID、重載、預設班別');

  await shift(3,2);
  await shift(1,1);
  await shift(0,1);
  await shift(2,2);
  const exact = heading + '\n測試甲1000\n測試乙1000\n\n\n「B班」\n測試丙1300\n測試丁1300';
  assert.equal(await report(), exact);
  assert.deepEqual(await el('.arrival span').allTextContents(), ['測試甲','測試乙','測試丙','測試丁']);
  await counts(4,0,'0 / 2','0 / 2');
  pass('分組、排除未排班、逐字比對標題／時間／空行／新增順序');

  await el('#rollA span').first().tap();
  await el('#rollB span').last().tap();
  await counts(4,2,'1 / 2','1 / 2');
  assert.equal(await report(), exact);
  await shift(0,2);
  await counts(4,2,'0 / 1','2 / 3');
  assert.ok(await el('#rollB input').first().isChecked());
  await shift(0,0);
  await shift(0,1);
  await counts(4,1,'0 / 2','1 / 2');
  assert.equal(await el('.segment input:checked').count(), 5);
  pass('點姓名、統計、班別互斥、換班保留、取消再排清除點名');

  await el('#date').fill('2024-02-29');
  // F16 改為查看指定日原始班表。核對閏日後，回到今天驗證原有名單、點名及完整回報。
  const leap = (heading + '\n\n\n「B班」').replace('12/16（三）','2/29（四）');
  assert.equal(await report(), leap);
  await page.reload();
  assert.equal(await report(), leap);
  assert.equal((await readDay()).date, '2026-12-16');
  assert.equal(await date(),'2024-02-29');
  assert.equal(await el('#present').textContent(),'—');
  await click('#today');
  assert.equal(await report(),exact);
  await counts(4,1,'0 / 2','1 / 2');
  pass('手選閏日、星期、同日恢復班表與到班狀態');

  await click('#copy');
  assert.equal(await page.evaluate(() => window.copied), exact);
  assert.equal(await el('#message').textContent(),'已複製');
  await el('#message').waitFor({state:'hidden'});
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error('denied'); }; });
  await click('#copy');
  assert.match(await el('#message').textContent(), /手動複製/);
  assert.deepEqual(await el('#preview').evaluate(t => [t.selectionStart,t.selectionEnd]),[0,exact.length]);
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await click('#copy');
  assert.match(await el('#message').textContent(), /無法自動複製/);
  pass('模擬複製成功與提示消失、權限拒絕、不支援、手動全選');

  await layout(1280);
  await click('#nav-admin');
  await click('#manage');
  const last = el('#roster .row').nth(3);
  await last.locator('button').first().click();
  await submit('測試乙');
  assert.match(await el('#error').textContent(), /已存在/);
  await submit('測試改');
  assert.equal((await readPeople())[3].id, people[3].id);
  assert.equal(await report(), exact.replace('測試丁','測試改'));
  assert.equal(await el('#rollB span').last().textContent(),'測試改');
  assert.ok(await el('#rollB input').last().isChecked());
  await confirm(last.locator('.delete'), false);
  assert.equal((await readPeople()).length,5);
  await confirm(last.locator('.delete'), true);
  await click('#done');
  await click('#nav-roll');
  assert.equal((await readPeople()).length,4);
  assert.ok(!(people[3].id in (await readDay()).shifts));
  assert.equal(await report(), exact.replace('\n測試丁1300',''));
  await counts(3,0,'0 / 2','0 / 1');
  pass('桌面修改、重複檢查、保留 ID、取消及確認刪除、即時同步');

  await shift(3,2);
  assert.equal(await el('#rollB span').last().textContent(),special);
  assert.equal(await el('b').count(),0);
  assert.ok((await report()).endsWith(special+'1300'));
  for (const w of [320,360,375,390,580,768,920,1024,1440]) await layout(w);
  await el('#rollA label').first().click();
  await click('#adjust');
  await confirm(el('#reset'),false);
  await counts(4,1,'1 / 2','0 / 2');
  await confirm(el('#reset'),true);
  await click('#backRoll');
  await counts(0,0,'0 / 0','0 / 0');
  assert.equal(await date(),'2026-12-16');
  assert.equal(await schedule.count(),4);
  assert.deepEqual((await readDay()).shifts,{});
  pass('特殊字元安全渲染、9 種寬度與觸控尺寸、手動重置與取消');

  for (const [i,trigger] of ['focus','visibilitychange','copy','reload'].entries()) {
    await shift(1,2);
    await click('#rollB label');
    await el('#date').fill('2028-05-12');
    await time('2026-12-' + (16+i) + 'T16:00:00Z');
    if (trigger === 'reload') await page.reload();
    else if (trigger === 'copy') await click('#copy');
    else await page.evaluate(type => (type === 'focus' ? window : document).dispatchEvent(new Event(type)), trigger);
    assert.equal(await date(),'2026-12-' + (17+i));
    await counts(0,0,'0 / 0','0 / 0');
    assert.equal(await schedule.count(),4);
    assert.deepEqual((await readDay()).shifts,{});
    pass('台灣跨日重置並保留名單 ' + trigger);
  }

  await page.evaluate(() => {
    const key='DailyRollCall.workspace.v3';
    const data=JSON.parse(localStorage.getItem(key));
    data.day = {};
    localStorage.setItem(key,JSON.stringify(data));
  });
  await page.reload();
  assert.ok(await el('#warning').isVisible());
  assert.equal(await schedule.count(),4);
  await shift(1,2);
  await page.evaluate(() => localStorage.setItem('DailyRollCall.workspace.v3','{'));
  await page.reload();
  assert.ok(await el('#warning').isVisible());
  await page.evaluate(() => localStorage.setItem('DailyRollCall.workspace.v3','[{"id":null}]'));
  await page.reload();
  await createGroup();
  assert.ok(await el('#empty').isVisible());
  assert.ok(await el('#warning').isVisible());
  await click('#add');
  await submit('測試新');
  await click('#done');
  await shift(0,1);
  await counts(1,0,'0 / 1','0 / 0');
  pass('損壞 JSON 與錯誤資料結構可恢復操作');

  await page.addInitScript(() => {
    Object.defineProperty(window,'localStorage',{get() { throw new Error('blocked'); }});
  });
  await page.reload();
  assert.match(await el('#warning').textContent(),/無法讀取/);
  await createGroup();
  await click('#add');
  await submit('測試暫存');
  assert.match(await el('#error').textContent(),/無法保存/);
  await click('#done');
  await shift(0,2);
  await click('#rollB label');
  await counts(1,1,'0 / 0','1 / 1');
  assert.deepEqual(errors,[]);
  pass('儲存遭封鎖仍可點名並警告，無未捕捉錯誤');
}

async function main() {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.argv[3] });
    console.log('Chromium',browser.version());
    const url='http://127.0.0.1:' + server.address().port + prefix;
    if (process.argv.includes('--field-only')) {
      await require('./field.cjs')(browser,url,pass);
      console.log('Total',checks,'passed');
      return;
    }
    if (process.argv.includes('--plans-only')) {
      await require('./plans.cjs')(browser,url,pass);
      console.log('Total',checks,'passed');
      return;
    }
    if (process.argv.includes('--cd-only')) {
      await require('./cd.cjs')(browser,url,pass);
      console.log('Total',checks,'passed');
      return;
    }
    await run(browser);
    console.log('V1.0',checks,'passed');
    if (process.argv.includes('--monthly')) {
      await require('./monthly.cjs')(browser,'http://127.0.0.1:' + server.address().port + prefix,pass);
      if (process.argv.includes('--groups')) {
        await require('./groups.cjs')(browser,'http://127.0.0.1:' + server.address().port + prefix,pass);
      }
      if (process.argv.includes('--cd')) await require('./cd.cjs')(browser,url,pass);
      if (process.argv.includes('--plans')) await require('./plans.cjs')(browser,url,pass);
      if (process.argv.includes('--field')) await require('./field.cjs')(browser,url,pass);
      console.log('Total',checks,'passed');
    }
  } finally {
    server.close();
    await browser?.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
