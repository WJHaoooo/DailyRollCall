'use strict';

const byId = id => document.getElementById(id);
const rosterKey = 'DailyRollCall.people';
const dayKey = 'DailyRollCall.day';
const monthsKey = 'DailyRollCall.months.v1';
const snapshots = new Map();
let monthsDamaged = false;
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
});

function today() {
  const parts = Object.fromEntries(calendar.formatToParts(new Date()).map(p => [p.type, p.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateText(value, full = false) {
  const [year, month, date] = value.split('-');
  // 只計算已選定的日曆日期，不依裝置時區轉換。
  const weekday = '日一二三四五六'[new Date(value + 'T00:00:00Z').getUTCDay()];
  const label = full ? [year, month, date].join('/') : Number(month) + '/' + Number(date);
  return label + '（' + weekday + '）';
}

function warn(text) {
  byId('warning').textContent = text;
  byId('warning').hidden = false;
}

function read(key, validate) {
  try {
    const raw = localStorage.getItem(key);
    snapshots.set(key, raw);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (validate(value)) return value;
    warn('本機資料格式異常，已略過無法讀取的資料。請核對名單與班表。');
  } catch (error) {
    warn(error instanceof SyntaxError ? '本機資料損壞，請核對名單與班表。' :
      '無法讀取本機資料，操作進度可能無法保存。');
  }
  if (key === monthsKey) monthsDamaged = true;
  return null;
}

function validName(name) {
  return typeof name === 'string' && name.trim() !== '' && !/[\r\n\u2028\u2029]/.test(name);
}

function validRoster(list) {
  const ids = new Set();
  const names = new Set();
  return Array.isArray(list) && list.every(person => {
    if (!person || typeof person.id !== 'string' || !/^[a-f0-9]{32}$/.test(person.id) ||
        !validName(person.name) || person.name !== person.name.trim() ||
        ids.has(person.id) || names.has(person.name)) return false;
    ids.add(person.id);
    names.add(person.name);
    return true;
  });
}

function validDay(data) {
  return data && validDate(data.date) && validDate(data.report) &&
    data.shifts && typeof data.shifts === 'object' && !Array.isArray(data.shifts) &&
    Object.entries(data.shifts).every(([id, entry]) =>
      /^[a-f0-9]{32}$/.test(id) && entry && ['A', 'B'].includes(entry.shift) &&
      typeof entry.arrived === 'boolean');
}

function newDay(date) {
  return { date, report: date, shifts: originalShifts(date) };
}

let people = read(rosterKey, validRoster) ?? [];
let months = read(monthsKey, validMonths) ?? {};
let day = read(dayKey, validDay) ?? newDay(today());
let rosterDirty = false;

// LocalStorage 沒有多鍵交易。先核對讀入版本，寫入失敗時反向還原已寫入的鍵。
function commitChanges(changes) {
  const written = [];
  try {
    const updates = Object.entries(changes).map(([key, value]) => [key, JSON.stringify(value)]);
    for (const [key] of updates) {
      if (key === monthsKey && monthsDamaged) {
        warn('無法保存月班表，原有月份資料無法讀取。請先核對本機資料。');
        return false;
      }
      if (localStorage.getItem(key) !== snapshots.get(key)) {
        warn('無法保存，其他頁面可能已修改資料。請重新整理後再試。');
        return false;
      }
    }
    for (const [key, value] of updates) {
      if (value === snapshots.get(key)) continue;
      localStorage.setItem(key, value);
      written.push(key);
    }
    for (const [key, value] of updates) snapshots.set(key, value);
    return true;
  } catch {
    let restored = true;
    for (const key of written.reverse()) {
      try {
        const old = snapshots.get(key);
        if (old === null) localStorage.removeItem(key);
        else localStorage.setItem(key, old);
      } catch { restored = false; }
    }
    warn(restored ? '無法保存本機資料，請檢查儲存空間或瀏覽器權限。未儲存的操作可能遺失。' :
      '無法保存且未能完整還原，請勿繼續修改，請先核對本機資料。');
    return false;
  }
}

function save() {
  const changes = {[dayKey]: day};
  if (rosterDirty) changes[rosterKey] = people;
  if (commitChanges(changes)) rosterDirty = false;
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

let midnightTimer;
function checkDate() {
  const date = today();
  clearTimeout(midnightTimer);
  const midnight = Date.parse(date + 'T00:00:00+08:00') + 86400000;
  midnightTimer = setTimeout(checkDate, Math.max(100, midnight - Date.now() + 50));
  if (date === day.date) return false;
  day = newDay(date);
  save();
  renderAll();
  return true;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const viewing = () => day.report !== day.date;
let displayShifts;

function renderSource() {
  const other = viewing();
  const month = scheduleAt(day.report);
  const d = dayOf(day.report);
  displayShifts = other ? originalShifts(day.report) : day.shifts;
  const listed = people.filter(p => month?.rows[p.id]);
  const pending = listed.filter(p => month.rows[p.id][d] === null);
  const when = other ? dateText(day.report) : '今日';
  let status = '尚未匯入' + when + '班表';
  let hint = other ? '僅供查看與回報，不影響今日進度。' : '可手動排班，或匯入主管的班表。';
  if (month) {
    status = '已載入' + when + '班表';
    hint = other ? '原始班表僅供查看與回報。' : '手動調班只影響今天。';
    if (!Object.keys(displayShifts).length) {
      status = when + '無人排班';
      if (!other && Object.keys(originalShifts(day.date)).length) hint = '今日操作班表已清空，可恢復原始班表。';
    }
    if (pending.length) {
      status = when + '班表尚未完整排定';
      hint = pending.map(p => p.name).join('、') + ' 的原始班別尚未排定，請確認，勿視為休假。';
    }
  }
  byId('sourceState').textContent = status;
  byId('sourceHint').textContent = hint;
  byId('sourceHint').classList.toggle('pending', !!pending.length);
  byId('today').hidden = !other;
  byId('restore').hidden = other || !month;
  byId('reset').hidden = other;
  byId('scheduleTitle').textContent = other ? when + ' 原始班表' : '今日班表';
  byId('rollTitle').textContent = other ? '排班名單（僅供查看）' : '到班點名';
}

function renderSchedule() {
  const other = viewing();
  const month = scheduleAt(day.report);
  const d = dayOf(day.report);
  const listed = people.filter(p => month?.rows[p.id]);
  byId('empty').hidden = other || people.length > 0;
  byId('total').textContent = (other ? listed : people).length + ' 人';
  if (other) {
    const rows = listed.map(({id,name}) => {
      const row = element('div', undefined, 'row');
      row.append(element('span', name), element('strong', rawLabel(month.rows[id][d])));
      return row;
    });
    byId('schedule').replaceChildren(...(rows.length ? rows : [element('p', '此日期沒有原始班表。', 'none')]));
    return;
  }
  byId('schedule').replaceChildren(...people.map(({ id, name }) => {
    const row = element('div', undefined, 'row');
    const group = element('div', undefined, 'segment');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', name + ' 的班別');
    for (const shift of ['', 'A', 'B']) {
      const label = element('label');
      const radio = element('input');
      radio.type = 'radio';
      radio.name = id;
      radio.value = shift;
      radio.checked = (day.shifts[id]?.shift ?? '') === shift;
      radio.onchange = () => {
        checkDate();
        if (shift) {
          day.shifts[id] = { shift, arrived: day.shifts[id]?.arrived ?? false };
        } else {
          delete day.shifts[id];
        }
        save();
        // 跨日檢查可能已重建班表。
        if (!radio.isConnected) renderSchedule();
        renderGroups();
      };
      label.append(radio, element('span', shift ? shift + '班' : '未排班', shift));
      group.append(label);
    }
    row.append(element('span', name), group);
    return row;
  }));
}

function arrivalRow({ id, name }) {
  if (viewing()) return element('div', name, 'arrival readonly');
  const label = element('label', undefined, 'arrival');
  const box = element('input');
  box.type = 'checkbox';
  box.checked = day.shifts[id].arrived;
  box.onchange = () => {
    if (checkDate() || !day.shifts[id]) return;
    day.shifts[id].arrived = box.checked;
    save();
    renderCounts();
  };
  label.append(box, element('span', name));
  return label;
}

function members(shift) {
  return people.filter(person => displayShifts[person.id]?.shift === shift);
}

function renderCounts() {
  let expected = 0;
  let present = 0;
  for (const shift of ['A', 'B']) {
    const group = members(shift);
    const arrived = group.filter(person => displayShifts[person.id].arrived).length;
    byId('count' + shift).textContent = viewing() ? group.length + ' 人' : arrived + ' / ' + group.length;
    expected += group.length;
    present += arrived;
  }
  byId('expected').textContent = expected;
  byId('present').textContent = viewing() ? '—' : present;
  byId('absent').textContent = viewing() ? '—' : expected - present;
}

function renderGroups() {
  renderSource();
  for (const shift of ['A', 'B']) {
    const rows = members(shift).map(arrivalRow);
    if (!rows.length) rows.push(element('p', '尚無排班人員', 'none'));
    byId('roll' + shift).replaceChildren(...rows);
  }
  renderCounts();
  renderReport();
}

const preview = byId('preview');
const message = byId('message');
let copyTimer;
let copyVersion = 0;

function renderReport() {
  byId('date').value = day.report;
  byId('dateLabel').textContent = dateText(day.report, true);
  preview.value = [
    dateText(day.report) + '餐飲部出勤紀錄',
    '備註：A班1000上班、B班1300上班',
    '',
    '「A班」',
    ...members('A').map(person => person.name + '1000'),
    '', '',
    '「B班」',
    ...members('B').map(person => person.name + '1300')
  ].join('\n');
  copyVersion++;
  message.textContent = '';
}

function renderAll() {
  renderSchedule();
  renderGroups();
}

byId('date').onchange = event => {
  const value = event.target.value;
  checkDate();
  if (validDate(value)) {
    day.report = value;
    save();
  }
  renderAll();
};

byId('today').onclick = () => {
  checkDate();
  day.report = day.date;
  save();
  renderAll();
};

byId('restore').onclick = () => {
  if (checkDate() || viewing() || !scheduleAt(day.date)) return;
  if (!confirm('恢復今日原始班表？將取消臨時調班並清除今日點名。') || checkDate()) return;
  day.shifts = originalShifts(day.date);
  save();
  renderAll();
};

byId('copy').onclick = async () => {
  checkDate();
  const version = ++copyVersion;
  clearTimeout(copyTimer);
  message.textContent = '';
  message.className = '';
  try {
    await navigator.clipboard.writeText(preview.value);
    if (version !== copyVersion) return;
    message.textContent = '已複製';
    copyTimer = setTimeout(() => { message.textContent = ''; }, 2000);
  } catch {
    if (version !== copyVersion) return;
    message.className = 'failure';
    message.textContent = '無法自動複製，請選取上方文字並手動複製。';
    preview.focus();
    preview.select();
    preview.setSelectionRange(0, preview.value.length);
  }
};

byId('reset').onclick = () => {
  if (checkDate() || !confirm('確定重置今日班表？將清除所有班別與點名狀態，保留人員名單及回報日期。')) return;
  if (checkDate()) return;
  day.shifts = {};
  save();
  renderAll();
};

const manager = byId('manager');
const nameInput = byId('name');
let editing = null;

function edit(person = null) {
  editing = person;
  nameInput.value = person?.name ?? '';
  byId('action').textContent = person ? '修改姓名' : '新增人員';
  byId('save').textContent = person ? '儲存' : '新增';
  byId('cancel').hidden = !person;
  byId('error').textContent = '';
  if (manager.open) nameInput.focus();
}

function renderRoster() {
  byId('roster').replaceChildren(...people.map(person => {
    const row = element('div', undefined, 'row');
    const rename = element('button', '修改');
    const remove = element('button', '刪除', 'delete');
    rename.setAttribute('aria-label', '修改 ' + person.name);
    remove.setAttribute('aria-label', '刪除 ' + person.name);
    rename.onclick = () => { checkDate(); edit(person); };
    remove.onclick = () => {
      checkDate();
      const affected = Object.keys(months).filter(key => months[key].rows[person.id]);
      const impact = affected.length ? '也會移除 ' + affected.join('、') +
        ' 中此人的全部原始班別。若該月沒有其他人，該月班表也會刪除。' : '';
      if (!confirm('確定刪除「' + person.name + '」及其今日排班與點名資料？' + impact)) return;
      checkDate();
      if (affected.length || monthsDamaged) {
        const updated = {...months};
        for (const key of affected) {
          const rows = {...months[key].rows};
          delete rows[person.id];
          if (Object.keys(rows).length) updated[key] = {...months[key], rows};
          else delete updated[key];
        }
        const roster = people.filter(p => p.id !== person.id);
        const next = {...day, shifts: {...day.shifts}};
        delete next.shifts[person.id];
        if (!commitChanges({[rosterKey]: roster, [dayKey]: next, [monthsKey]: updated})) {
          byId('error').textContent = byId('warning').textContent;
          return;
        }
        people = roster;
        months = updated;
        day = next;
        rosterDirty = false;
        refreshPeople();
        return;
      }
      people.splice(people.indexOf(person), 1);
      delete day.shifts[person.id];
      updatePeople();
    };
    row.append(element('span', person.name), rename, remove);
    return row;
  }));
}

function updatePeople() {
  rosterDirty = true;
  save();
  refreshPeople();
}

function refreshPeople() {
  renderRoster();
  renderAll();
  edit();
  if (!byId('warning').hidden) byId('error').textContent = byId('warning').textContent;
}

byId('editor').onsubmit = event => {
  event.preventDefault();
  checkDate();
  const name = nameInput.value.trim();
  if (!validName(name) || people.some(p => p !== editing && p.name === name)) {
    byId('error').textContent = validName(name) ? '姓名已存在，請使用其他姓名。' : '請輸入有效的單行姓名。';
    nameInput.focus();
    return;
  }
  if (editing) {
    editing.name = name;
  } else {
    people.push({ id: newId(), name });
  }
  updatePeople();
};

byId('manage').onclick = byId('add').onclick = () => {
  checkDate();
  edit();
  renderRoster();
  manager.showModal();
};
byId('cancel').onclick = () => edit();
byId('done').onclick = byId('close').onclick = () => manager.close();

window.addEventListener('focus', checkDate);
window.addEventListener('pageshow', checkDate);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkDate();
});
setupPlanner();
if (!checkDate()) renderAll();
