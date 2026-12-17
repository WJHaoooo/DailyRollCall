// 使用獨立瀏覽器內容、虛構名單和模擬時鐘，不存取使用者瀏覽器資料。
const assert = require('node:assert/strict');
const path = require('node:path');
const example = require('../example.json');
const peopleKey = 'DailyRollCall.people';
const dayKey = 'DailyRollCall.day';
const monthsKey = 'DailyRollCall.months.v1';
const dates = (start,end) => Array.from({length:end-start+1},(_,i) => start+i);

function data(days, shifts, month=12, year=2026) {
  return {
    schemaVersion:1, year, month, coveredDays:days,
    employees:Object.entries(shifts).map(([name,values]) => ({
      name, shifts:Object.fromEntries(days.map((d,i) => [d, Array.isArray(values) ? values[i] : values]))
    }))
  };
}

module.exports = async function run(browser,url,pass) {
  const context = await browser.newContext({viewport:{width:375,height:800},timezoneId:'America/Los_Angeles',hasTouch:true});
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('request', r=>{ if(!r.url().startsWith(url)) errors.push(r.url()); });
  const el = s => page.locator(s);
  const click = s => el(s).click();
  const text = s => el(s).textContent();
  const snapshot = () => page.evaluate(()=>({...localStorage}));
  const get = async key => JSON.parse((await snapshot())[key]);
  const workspaceKey = 'DailyRollCall.workspace.v2';
  const workspace = () => get(workspaceKey);
  const day = async () => (await workspace()).day;
  const roster = async () => (await workspace()).groups[0].people;
  const month = async (key='2026-12') => ((await workspace()).groups[0].months)[key];
  const report = () => el('#preview').inputValue();
  const select = date => el('#date').fill(date);
  const shift = async (index,value) => {
    await click('#adjust');
    await el('.segment').nth(index).locator('input').nth(value).check();
    await click('#backRoll');
  };
  const time = iso => page.clock.setFixedTime(new Date(iso));
  const open = async () => { if (!await el('#planner').isVisible()) { await click('#nav-admin'); await click('#months'); } };
  const preview = async obj => {
    await open();
    await el('#jsonText').fill(typeof obj==='string' ? obj : JSON.stringify(obj));
    await click('#previewImport');
    if (await el('#review').isVisible() && obj.schemaVersion === 1) {
      await el('#mapping select').selectOption((await workspace()).active);
    }
  };
  const apply = async () => {
    if (await el('#ack').isVisible()) await el('#ack').check();
    await click('#apply');
    assert.ok(!await el('#planner').isVisible(),await text('#saveError'));
  };
  const importData = async obj => { await preview(obj); await apply(); };
  const confirm = async (button,accept=true) => {
    let message;
    page.once('dialog', async dialog => {
      message = dialog.message();
      await (accept ? dialog.accept() : dialog.dismiss());
    });
    await button.click();
    assert.ok(message);
    return message;
  };
  const layout = async width => {
    await page.setViewportSize({width,height:760});
    assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)));
  };

  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.lastCopy=s;}}});
  });
  await time('2026-12-16T03:00:00Z');
  await page.goto(url);
  assert.match(await text('#sourceState'),/尚未匯入今日班表/);
  const id = 'a'.repeat(32);
  const legacy = {
    [peopleKey]:JSON.stringify([{id,name:'範例甲'}]),
    [dayKey]:JSON.stringify({date:'2026-12-16',report:'2026-12-15',shifts:{[id]:{shift:'B',arrived:true}}})
  };
  await page.evaluate(values=>Object.assign(localStorage,values),legacy);
  await page.reload();
  await page.reload();
  assert.deepEqual(await snapshot(),legacy);
  await el('#legacyName').fill('餐飲');
  await click('#upgradeForm .primary');
  assert.equal((await roster())[0].id,id);
  for (const [key,value] of Object.entries(legacy)) assert.equal((await snapshot())[key],value);
  assert.equal(await el('#date').inputValue(),'2026-12-15');
  assert.equal(await el('.groups .arrival input').count(),0);
  await click('#today');
  assert.equal(await text('#countB'),'1 / 1');
  await shift(0,1);
  assert.equal(await text('#countA'),'1 / 1');
  pass('V1.0 名單、ID、回報日期與點名原樣相容，未匯入時可手排');

  const before = await snapshot();
  const valid = data([1],{' 測試 ': 'A'});
  for (const [invalid,reason] of [
    ['{',/JSON 格式/], [{...valid,schemaVersion:3},/schemaVersion/],
    [{...valid,year:999},/年份/], [{...valid,month:13},/月份/],
    [{...valid,employees:[]},/至少/], [data([1],{' ':'O'}),/姓名/],
    [data([1],{'重複':'O',' 重複 ':'B'}),/重複/], [data([1,1],{甲:'A'}),/重複日期/],
    [data([31],{甲:'B'},4),/日期/], [data([29],{甲:'B'},2,2100),/日期/],
    [data([1],{甲:'X'}),/甲 1 日班別不支援/], [data([1],{甲:'null'}),/不支援/],
    [{...valid,coveredDays:[1,2]},/缺少 2/], [{...data([1,2],{甲:'O'}),coveredDays:[1]},/以外/],
    [{...valid,coveredDays:[]},/至少一天/], [{...valid,employees:[{name:'甲'}]},/shifts/]
  ]) {
    await preview(invalid);
    assert.match(await text('#importError'),reason);
    assert.ok(!await el('#apply').isVisible());
    assert.deepEqual(await snapshot(),before);
  }
  pass('16 個不合法輸入全拒絕且不寫入，包含非閏世紀、漏日、超範圍及未知班別');

  await preview(data([29],{' 測試 ':'A'},2,2024));
  assert.match(await text('#reviewTitle'),/2024 年 2 月/);
  assert.equal(await text('#dayRows span'),'測試');
  await click('#back');
  assert.deepEqual(await snapshot(),before);
  pass('文字貼上、合法閏日、姓名去空白與取消匯入');

  await click('#closePlanner');
  await click('#promptAction');
  const prompt = await page.evaluate(()=>window.lastCopy);
  for (const word of ['schemaVersion','coveredDays','employees','shifts','年份','職等','組別','null','Markdown','大寫 O']) assert.ok(prompt.includes(word));
  await page.evaluate(()=>{ navigator.clipboard.writeText=async()=>{throw Error('denied')}; });
  await click('#promptAction');
  assert.ok(await el('#promptText').isVisible());
  assert.equal(await el('#promptText').inputValue(),prompt);
  pass('GPT 固定指令複製與失敗時手動選取');

  await open();
  await el('#jsonFile').setInputFiles(path.join(__dirname,'../example.json'));
  await el('#review').waitFor({state:'visible'});
  assert.match(await text('#summary'),/A 1 筆 · B 2 筆 · O 2 筆 · 休 3 筆 · 尚未排定 1 筆/);
  assert.match(await text('#changes'),/新增人員 2 人/);
  assert.ok(await el('#apply').isDisabled());
  assert.deepEqual(await el('#dayRows strong').allTextContents(),['O','B','尚未排定']);
  await el('#reviewDay').selectOption('17');
  assert.deepEqual(await el('#dayRows strong').allTextContents(),['休','休','休']);
  await layout(320);
  await layout(1280);
  assert.deepEqual(await snapshot(),before);
  await apply();
  const [a,b,c] = await roster();
  assert.equal(a.id,id);
  assert.equal((await roster()).length,3);
  const original = await month();
  assert.equal(original.rows[a.id][16],'O');
  assert.equal(original.rows[c.id][16],null);
  assert.equal(original.rows[c.id][17],'休');
  pass('真實 UTF-8 檔案、逐日核對、null 確認、沿用 ID 與新增常態名單');

  const exact = '12/16（三）餐飲部出勤紀錄\n備註：A班1000上班、B班1300上班\n\n「A班」\n範例甲1000\n\n\n「B班」\n範例乙1300';
  assert.equal(await report(),exact);
  assert.equal(await text('#countA'),'1 / 1');
  assert.equal(await text('#countB'),'0 / 1');
  assert.match(await text('#sourceState'),/尚未完整排定/);
  assert.match(await text('#sourceHint'),/範例丙/);
  pass('自動排班、O 對應 A、保留舊到班、原樣回報與未排定提示');

  await shift(0,2);
  await shift(2,1);
  await click('#rollA label');
  const manual = await day();
  await page.reload();
  assert.deepEqual(await day(),manual);
  assert.equal(await text('#present'),'2');
  assert.deepEqual(await month(),original);
  await select('2026-12-18');
  assert.equal(await text('#present'),'—');
  assert.equal(await el('#schedule input').count(),0);
  assert.match(await report(),/範例甲1000\n範例乙1000\n\n\n「B班」\n範例丙1300$/);
  await page.reload();
  assert.equal(await el('#date').inputValue(),'2026-12-18');
  await click('#today');
  assert.deepEqual(await day(),manual);
  assert.equal(await text('#present'),'2');
  pass('同日重開保留手動調班及點名，查看其他日再返回不影響今日');

  const manualStorage = await snapshot();
  await preview(example);
  assert.match(await text('#changes'),/沒有異動/);
  assert.ok(await el('#apply').isDisabled());
  await click('#back');
  await click('#closePlanner');
  assert.deepEqual(await snapshot(),manualStorage);
  pass('重複匯入不覆蓋臨時班表');

  await click('#nav-roll');
  await click('#adjust');
  await confirm(el('#restore'),false);
  assert.deepEqual(await day(),manual);
  await confirm(el('#restore'));
  assert.equal(await report(),exact);
  assert.equal(await text('#present'),'0');
  await confirm(el('#reset'));
  await page.reload();
  assert.equal(await text('#expected'),'0');
  assert.deepEqual(await month(),original);
  await click('#adjust');
  await confirm(el('#restore'));
  await click('#backRoll');
  assert.equal(await report(),exact);
  pass('恢復原始班表、取消、手動重置後重載仍空白');

  await click('#rollA label');
  await click('#rollB label');
  const update = data([16,19],{'範例甲':['A','B'],'範例乙':['休','A'],'範例丁':['B','休']});
  const previous = await snapshot();
  await preview(update);
  assert.match(await text('#differences'),/16 日 · 範例甲　O → A/);
  assert.match(await text('#changes'),/新增日期 19 日 · 新增休假 2 筆/);
  assert.match(await text('#caution'),/未列出 範例丙/);
  await click('#back');
  assert.deepEqual(await snapshot(),previous);
  pass('逐日原班別與新增休假差異、缺席人員提示、取消更新零寫入');

  await page.evaluate(key=>{
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k,v) {
      if (k===key) throw new DOMException('full','QuotaExceededError');
      write.call(this,k,v);
    };
  },workspaceKey);
  await preview(update);
  await el('#ack').check();
  await click('#apply');
  assert.match(await text('#saveError'),/無法保存/);
  assert.deepEqual(await snapshot(),previous);
  await page.reload();
  assert.equal(await text('#present'),'2');
  pass('整份狀態寫入失敗時名單、今日進度與原月份完整回復');

  await importData(update);
  const updated = await day();
  assert.deepEqual(updated.shifts[id],{shift:'A',arrived:true});
  assert.equal(updated.shifts[b.id],undefined);
  assert.equal(updated.shifts[(await roster())[3].id].arrived,false);
  assert.equal((await month()).rows[c.id][18],'B');
  assert.equal((await month()).rows[c.id][19],null);
  await preview(data([16],{'範例甲':null}));
  assert.match(await text('#differences'),/尚未排定，保留 A/);
  assert.ok(await el('#apply').isDisabled());
  await click('#back');
  await importData(data([16,20],{'範例甲':[null,'休']}));
  assert.equal((await month()).rows[id][16],'A');
  assert.equal((await month()).rows[b.id][16],'休');
  assert.equal((await day()).shifts[id].arrived,true);
  pass('今日更新保留仍到班者、移除取消者、新人未勾選、null 不覆蓋、未涵蓋資料保留');

  const first = data(dates(1,15),{'範例甲':'O','範例乙':'B'},11);
  await importData(first);
  assert.equal((await month('2026-11')).days.length,15);
  const full = data(dates(1,30),{'範例甲':'A','範例乙':'B'},11);
  await preview(full);
  assert.match(await text('#differences'),/1 日 · 範例甲　O → A/);
  await apply();
  assert.equal((await month('2026-11')).days.length,30);
  assert.equal((await month('2026-11')).rows[id][1],'A');
  assert.equal((await day()).shifts[id].arrived,true);
  pass('上半月再補全月，比對前半月，不影響今日');

  await importData(data(dates(1,15),{'範例甲':'O'},1,2027));
  await importData(data(dates(16,31),{'範例甲':'B'},1,2027));
  const january = await month('2027-01');
  assert.equal(january.days.length,31);
  assert.equal(january.rows[id][15],'O');
  assert.equal(january.rows[id][16],'B');
  await click('#nav-admin');
  await click('#browse');
  const card = el('#savedMonths .monthCard').first();
  assert.equal(await el('#savedMonths .monthCard').count(),3);
  assert.match(await card.textContent(),/涵蓋 31 天 · 完整排定 31 天 · 1 人/);
  await card.getByText('查看').click();
  await el('#reviewDay').selectOption('31');
  assert.equal(await text('#dayRows strong'),'B');
  await click('#back');
  await card.getByText('更新').click();
  await preview(example);
  assert.match(await text('#importError'),/2027 年 1 月/);
  await click('#clearImport');
  await layout(320);
  await layout(390);
  await click('#closePlanner');
  pass('下半月單獨合併、多月清單、完整天數、查看及防止更新錯月份');

  await click('#manage');
  await el('#roster button').first().click();
  await el('#name').fill('新代號');
  await click('#save');
  await click('#done');
  assert.equal((await roster())[0].id,id);
  await click('#browse');
  const downloaded = page.waitForEvent('download');
  await card.getByText('匯出 JSON').click();
  const download = await downloaded;
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const json = Buffer.concat(chunks);
  const expected = data(dates(1,31),{'新代號':[...Array(15).fill('O'),...Array(16).fill('B')]},1,2027);
  expected.schemaVersion = 2;
  expected.employees[0].group = '餐飲';
  assert.deepEqual(JSON.parse(json.toString()),expected);
  await confirm(card.locator('.delete'),false);
  assert.equal(await el('#savedMonths .monthCard').count(),3);
  await confirm(card.locator('.delete'));
  assert.equal(await month('2027-01'),undefined);
  assert.equal((await roster()).length,4);
  await click('#closePlanner');
  await open();
  await el('#jsonFile').setInputFiles({name:download.suggestedFilename(),mimeType:'application/json',buffer:json});
  await el('#review').waitFor({state:'visible'});
  await apply();
  assert.deepEqual(await month('2027-01'),january);
  pass('改名維持 ID、下載 JSON 無點名、刪除月份保留名單、重新匯入等值');

  await shift(0,2);
  await time('2026-12-16T16:00:00Z');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal((await day()).date,'2026-12-17');
  assert.equal(await text('#present'),'0');
  assert.equal(await text('#expected'),'0');
  assert.match(await text('#sourceState'),/尚未完整排定/);
  await time('2026-12-17T16:00:00Z');
  await page.reload();
  assert.equal(await text('#countA'),'0 / 2');
  assert.equal(await text('#countB'),'0 / 1');
  await time('2026-12-31T16:00:00Z');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal((await day()).report,'2027-01-01');
  assert.equal(await text('#countA'),'0 / 1');
  assert.match(await text('#sourceState'),/已載入今日班表/);
  assert.match(await report(),/新代號1000/);
  assert.equal(Object.keys((await workspace()).groups[0].months).length,3);
  pass('台灣跨日、跨月跨年自動載入、清除臨時調班與勾選');

  await importData(data([1],{'新代號':'休'},1,2027));
  assert.equal(await text('#sourceState'),'今日無人排班');
  await shift(0,1);
  assert.equal(await text('#sourceState'),'已載入今日班表');
  await shift(0,0);
  assert.equal(await text('#sourceState'),'今日無人排班');
  await click('#nav-admin');
  await click('#manage');
  const remove = el('#roster .delete').first();
  const impact = await confirm(remove,false);
  for (const key of ['2026-11','2026-12','2027-01']) assert.ok(impact.includes(key));
  await confirm(remove);
  await click('#done');
  assert.equal(await month('2027-01'),undefined);
  for (const m of Object.values((await workspace()).groups[0].months)) assert.ok(!(id in m.rows));
  assert.equal((await roster()).length,3);
  pass('全員休假狀態、刪人影響範圍與所有月份連動清理');

  await importData(data([2],{'<b>模擬</b>':'B'},1,2027));
  await select('2027-01-02');
  assert.equal(await el('#schedule b').count(),0);
  assert.match(await report(),/<b>模擬<\/b>1300/);
  await layout(320);
  await layout(1440);
  await click('#today');
  await layout(375);
  assert.deepEqual(errors,[]);
  pass('特殊字元、手機與桌面佈局，無外部請求或腳本錯誤');
  await preview(data([2],{'<b>模擬</b>':'A'},1,2027));
  await time('2027-01-01T16:00:01Z');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await click('#apply');
  assert.match(await text('#saveError'),/跨日/);
  assert.match(await text('#caution'),/重載今日/);
  assert.equal(await text('#countB'),'0 / 1');
  await apply();
  assert.equal(await text('#countA'),'0 / 1');
  pass('跨午夜預覽需重新確認，未確認前不改原班表');

  await preview(data([3],{'<b>模擬</b>':'B'},1,2027));
  const second = await context.newPage();
  await second.clock.setFixedTime(new Date('2027-01-01T16:00:01Z'));
  await second.goto(url);
  await second.click('#rollA label');
  const otherTab = await snapshot();
  await click('#apply');
  assert.match(await text('#saveError'),/其他頁面/);
  assert.deepEqual(await snapshot(),otherTab);
  await second.close();
  pass('另一分頁已點名時拒絕舊預覽寫入');

  await page.evaluate(key=>{
    const data = JSON.parse(localStorage.getItem(key));
    data.groups[0].months = {bad:true};
    localStorage.setItem(key,JSON.stringify(data));
  },workspaceKey);
  await page.reload();
  assert.ok(await el('#warning').isVisible());
  const damaged = await snapshot();
  await preview(example);
  await el('#ack').check();
  await click('#apply');
  assert.match(await text('#saveError'),/原有資料/);
  assert.deepEqual(await snapshot(),damaged);
  assert.deepEqual(errors,[]);
  pass('損壞月份不覆寫、既有名單及當日資料受保護');
  await context.close();
};
