'use strict';

// 月班表保存原始值。只有投影成某天的操作班表時才把 O 對應為 A。
const rawShifts = ['A', 'B', 'O', '休', null];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const monthOf = date => date.slice(0, 7);
const dayOf = date => Number(date.slice(8));
const rawLabel = value => value === null ? '尚未排定' : value;
const monthLabel = key => key.slice(0, 4) + ' 年 ' + Number(key.slice(5)) + ' 月';

function validateDays(days, year, month) {
  if (!Array.isArray(days) || !days.length) throw Error('coveredDays 必須列出至少一天。');
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (days.some(d => !Number.isInteger(d) || d < 1 || d > last)) {
    throw Error(year + ' 年 ' + month + ' 月的日期必須是 1～' + last + ' 的整數。');
  }
  if (new Set(days).size !== days.length) throw Error('coveredDays 有重複日期。');
}

function validateShifts(shifts, days, name) {
  if (!isRecord(shifts)) throw Error(name + ' 缺少有效的 shifts 物件。');
  for (const d of days) {
    if (!Object.prototype.hasOwnProperty.call(shifts, d)) throw Error(name + ' 缺少 ' + d + ' 日班別。');
    if (!rawShifts.includes(shifts[d])) {
      throw Error(name + ' ' + d + ' 日班別不支援（' + JSON.stringify(shifts[d]) + '），只能填 A、B、O、休或 null。');
    }
  }
  if (Object.keys(shifts).length !== days.length) throw Error(name + ' 含有 coveredDays 以外的日期。');
}

function parseSchedule(text) {
  let data;
  try { data = JSON.parse(text.trim()); }
  catch { throw Error('JSON 格式錯誤，請貼上完整物件，不要包含 Markdown 標記。'); }
  if (!isRecord(data) || data.schemaVersion !== 1) throw Error('只支援 schemaVersion 為整數 1 的班表。');
  const {year, month, coveredDays, employees} = data;
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw Error('年份必須為四位西元整數。');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw Error('月份必須為 1～12 的整數。');
  validateDays(coveredDays, year, month);
  if (!Array.isArray(employees) || !employees.length) throw Error('employees 至少需要一人。');
  const names = new Set();
  employees.forEach((row, i) => {
    if (!isRecord(row) || !validName(row.name)) throw Error('第 ' + (i+1) + ' 位人員缺少有效姓名。');
    row.name = row.name.trim();
    if (names.has(row.name)) throw Error('姓名重複：' + row.name);
    names.add(row.name);
    validateShifts(row.shifts, coveredDays, row.name);
  });
  return {key: year + '-' + String(month).padStart(2, '0'), days: coveredDays.sort((a,b) => a-b), employees};
}

function validMonths(value) {
  if (!isRecord(value)) return false;
  const ids = new Set(people.map(p => p.id));
  try {
    for (const [key, {days, rows}] of Object.entries(value)) {
      if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(key) || !isRecord(rows) || !Object.keys(rows).length) return false;
      validateDays(days, Number(key.slice(0,4)), Number(key.slice(5)));
      for (const [id, shifts] of Object.entries(rows)) {
        if (!ids.has(id)) return false;
        validateShifts(shifts, days, id);
      }
    }
    return true;
  } catch { return false; }
}

function scheduleAt(date, source = months) {
  const month = source[monthOf(date)];
  return month?.days.includes(dayOf(date)) ? month : null;
}

function originalShifts(date, source = months, previous = {}) {
  const shifts = {};
  const month = scheduleAt(date, source);
  if (month) {
    for (const [id, row] of Object.entries(month.rows)) {
      const raw = row[dayOf(date)];
      if (raw === 'A' || raw === 'B' || raw === 'O') {
        shifts[id] = {shift: raw === 'B' ? 'B' : 'A', arrived: previous[id]?.arrived ?? false};
      }
    }
  }
  return shifts;
}

function exportData(key, month) {
  return {
    schemaVersion: 1, year: Number(key.slice(0,4)), month: Number(key.slice(5)), coveredDays: month.days,
    employees: people.filter(p => month.rows[p.id]).map(p => ({name: p.name, shifts: month.rows[p.id]}))
  };
}

// 不改動目前名單或原班表。新增的列與欄相交而無資料時，只能填 null。
function planImport({key, days, employees}) {
  const old = months[key] ?? {days: [], rows: {}};
  const roster = people.slice();
  const names = new Map(people.map(p => [p.name, p.id]));
  const incoming = new Map();
  const counts = new Map(rawShifts.map(value => [value, 0]));
  for (const {name, shifts} of employees) {
    const id = names.get(name) ?? newId();
    if (!names.has(name)) roster.push({name, id});
    incoming.set(id, shifts);
    for (const raw of Object.values(shifts)) counts.set(raw, counts.get(raw) + 1);
  }
  const addedDays = days.filter(d => !old.days.includes(d));
  const month = {days: old.days.concat(addedDays).sort((a,b) => a-b), rows: {}};
  const members = roster.filter(p => old.rows[p.id] || incoming.has(p.id));
  const omitted = members.filter(p => !incoming.has(p.id)).map(p => p.name);
  const differences = [];
  let changed = false;
  let rests = 0;
  let pending = 0;
  for (const d of month.days) {
    for (const {id, name} of members) {
      const before = old.rows[id]?.[d];
      const input = incoming.get(id)?.[d];
      const after = input ?? before ?? null;
      month.rows[id] ??= {};
      month.rows[id][d] = after;
      const prefix = d + ' 日 · ' + name + '　';
      if (after !== before) {
        changed = true;
        if (after === '休') rests++;
        differences.push(prefix + (before === undefined ? '新增 ' : rawLabel(before) + ' → ') + rawLabel(after));
      } else if (input === null && before !== null) {
        differences.push(prefix + '尚未排定，保留 ' + before);
      }
      if (after === null) pending++;
    }
  }
  return {key, month, roster, members, days, incoming, counts, addedDays, omitted, differences, changed, rests, pending};
}

function setupPlanner() {
  const dialog = byId('planner');
  const input = byId('jsonText');
  const file = byId('jsonFile');
  const picker = byId('reviewDay');
  let preview = null;
  let target = '';
  let fileRevision = 0;

  function showLibrary(key = '') {
    target = key;
    preview = null;
    fileRevision++;
    file.value = input.value = '';
    byId('previewImport').disabled = false;
    byId('importTitle').textContent = key ? '更新 ' + monthLabel(key) : '匯入班表';
    byId('importError').textContent = byId('promptStatus').textContent = '';
    byId('promptText').hidden = true;
    byId('review').hidden = true;
    byId('library').hidden = false;
    const list = byId('savedMonths');
    list.replaceChildren();
    if (!Object.keys(months).length) list.append(element('p', '尚未儲存月班表。', 'helper'));
    for (const key of Object.keys(months).sort().reverse()) {
      const month = months[key];
      const rows = Object.values(month.rows);
      const full = month.days.filter(d => rows.every(row => row[d] !== null)).length;
      const card = element('section', undefined, 'monthCard');
      const actions = element('div', undefined, 'actions');
      for (const [label, action] of [
        ['查看', () => showReview({key, month, days: month.days, members: people.filter(p => month.rows[p.id])})],
        ['更新', () => { showLibrary(key); input.focus(); }],
        ['匯出 JSON', () => download(key, month)],
        ['刪除', () => removeMonth(key)]
      ]) {
        const button = element('button', label, label === '刪除' ? 'delete' : '');
        button.onclick = action;
        actions.append(button);
      }
      card.append(element('strong', monthLabel(key)),
        element('p', '涵蓋 ' + month.days.length + ' 天 · 完整排定 ' + full + ' 天 · ' + rows.length + ' 人'), actions);
      list.append(card);
    }
    dialog.scrollTop = 0;
  }

  function download(key, month) {
    const json = JSON.stringify(exportData(key, month), null, 2);
    const url = URL.createObjectURL(new Blob([json], {type: 'application/json;charset=utf-8'}));
    const link = element('a');
    link.href = url;
    link.download = 'DailyRollCall-' + key + '.json';
    dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function removeMonth(key) {
    if (!confirm('確定刪除 ' + monthLabel(key) + ' 的原始班表？保留常態名單與今日操作，刪除後無法從此月份恢復。')) return;
    checkDate();
    const next = {...months};
    delete next[key];
    if (!commitChanges({[monthsKey]: next})) {
      byId('importError').textContent = byId('warning').textContent;
      return;
    }
    months = next;
    renderAll();
    showLibrary();
  }

  function showDay() {
    const {month, members, incoming} = preview;
    const d = Number(picker.value);
    byId('dayRows').replaceChildren(...members.map(({id,name}) => {
      const row = element('div', undefined, 'row');
      const raw = month.rows[id][d];
      let label = rawLabel(raw);
      if (incoming && !incoming.has(id)) label += '（本次未列）';
      if (incoming?.get(id)?.[d] === null && raw !== null) label = '尚未排定，保留 ' + raw;
      row.append(element('span', name), element('strong', label, raw === null ? 'pending' : ''));
      return row;
    }));
  }

  function showReview(plan) {
    preview = plan;
    preview.reviewDate = today();
    const {key, days, month, incoming, counts, differences, changed, omitted, pending} = plan;
    byId('library').hidden = true;
    byId('review').hidden = false;
    byId('reviewTitle').textContent = monthLabel(key) + (incoming ? ' · 匯入預覽' : ' · 原始班表');
    byId('summary').textContent = '涵蓋 ' + days.length + ' 天（' + days.join('、') + ' 日） · ' +
      (incoming?.size ?? plan.members.length) + ' 人';
    byId('changes').textContent = byId('caution').textContent = byId('saveError').textContent = '';
    byId('diff').hidden = byId('apply').hidden = byId('ackRow').hidden = !incoming;
    byId('back').textContent = incoming ? '取消匯入' : '返回管理';
    if (incoming) {
      const added = plan.roster.slice(people.length).map(p => p.name);
      byId('summary').textContent += '\n' + rawShifts.map(s => rawLabel(s) + ' ' + counts.get(s) + ' 筆').join(' · ');
      byId('changes').textContent = [
        '新增人員 ' + added.length + ' 人' + (added.length ? '（' + added.join('、') + '）' : ''),
        '新增日期 ' + (plan.addedDays.length ? plan.addedDays.join('、') + ' 日' : '無') + ' · 新增休假 ' + plan.rests + ' 筆',
        changed ? '以下顯示合併後各日的原始班別。' : '沒有異動，現有資料保持不變。'
      ].join('\n');
      const warnings = [];
      if (omitted.length) warnings.push('本次未列出 ' + omitted.join('、') + '，保留既有排班。');
      if (counts.get(null)) warnings.push('匯入含尚未排定資料，不會覆蓋已確認的班別。');
      if (pending) warnings.push('合併後全月仍有 ' + pending + ' 筆尚未排定，不代表休假。');
      if (changed && key === monthOf(plan.reviewDate) && days.includes(dayOf(plan.reviewDate))) {
        warnings.push('將重載今日班表並清除臨時調班，仍排班者保留到班勾選。');
      }
      byId('caution').textContent = warnings.join('\n');
      byId('diff').hidden = !differences.length;
      byId('diff').open = differences.length <= 20;
      byId('diffTitle').textContent = '逐日差異與保留項目（' + differences.length + '）';
      byId('differences').replaceChildren(...differences.map(line => element('li', line)));
      byId('ackRow').hidden = !changed || !(pending || counts.get(null));
      byId('ack').checked = false;
      byId('apply').disabled = !changed || !byId('ackRow').hidden;
    }
    picker.replaceChildren(...month.days.map(d => new Option(d + ' 日', d)));
    picker.value = days[0];
    showDay();
    dialog.scrollTop = 0;
  }

  byId('months').onclick = () => { checkDate(); showLibrary(); dialog.showModal(); };
  byId('closePlanner').onclick = () => dialog.close();
  dialog.onclose = () => { preview = null; fileRevision++; input.value = file.value = ''; };
  byId('back').onclick = byId('clearImport').onclick = () => showLibrary();
  picker.onchange = showDay;
  byId('ack').onchange = () => { byId('apply').disabled = !byId('ack').checked; };
  byId('copyPrompt').onclick = async () => {
    const prompt = byId('promptText');
    const status = byId('promptStatus');
    prompt.hidden = true;
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(prompt.value);
      status.textContent = '已複製，請在 ChatGPT 貼上指令並附上班表圖片。';
    } catch {
      prompt.hidden = false;
      prompt.focus();
      prompt.select();
      prompt.setSelectionRange(0, prompt.value.length);
      status.textContent = '無法自動複製，請手動複製下方指令。';
    }
  };

  function prepare() {
    byId('importError').textContent = '';
    try {
      const parsed = parseSchedule(input.value);
      if (target && parsed.key !== target) throw Error('請選擇 ' + monthLabel(target) + ' 的班表。');
      showReview(planImport(parsed));
    } catch (error) {
      byId('importError').textContent = error.message;
    }
  }
  byId('previewImport').onclick = prepare;
  input.oninput = () => {
    fileRevision++;
    file.value = '';
    byId('previewImport').disabled = false;
  };
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    const revision = ++fileRevision;
    input.value = '';
    byId('previewImport').disabled = true;
    try {
      const bytes = await selected.arrayBuffer();
      if (revision !== fileRevision) return;
      input.value = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
      prepare();
    } catch {
      if (revision === fileRevision) byId('importError').textContent = '無法讀取，請選擇 UTF-8 JSON 檔案。';
    } finally {
      if (revision === fileRevision) byId('previewImport').disabled = false;
    }
  };

  byId('apply').onclick = () => {
    if (!preview?.changed || (!byId('ackRow').hidden && !byId('ack').checked)) return;
    if (checkDate() || preview.reviewDate !== day.date) {
      showReview(preview);
      byId('saveError').textContent = '已跨日，請重新確認。';
      return;
    }
    const {key, month, roster, days} = preview;
    const updated = {...months, [key]: month};
    const nextDay = {...day};
    if (key === monthOf(day.date) && days.includes(dayOf(day.date))) {
      nextDay.shifts = originalShifts(day.date, updated, day.shifts);
    }
    if (!commitChanges({[rosterKey]: roster, [dayKey]: nextDay, [monthsKey]: updated})) {
      byId('saveError').textContent = byId('warning').textContent;
      return;
    }
    people = roster;
    rosterDirty = false;
    months = updated;
    day = nextDay;
    renderAll();
    dialog.close();
  };
}
