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
  if (data?.format===backupFormat) throw Error('這是完整備份，請從管理頁選擇「還原完整備份」。');
  if (!isRecord(data) || ![1,2].includes(data.schemaVersion)) throw Error('只支援 schemaVersion 為整數 1 或 2 的班表。');
  const {year, month, coveredDays, employees} = data;
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw Error('年份必須為四位西元整數。');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw Error('月份必須為 1～12 的整數。');
  validateDays(coveredDays, year, month);
  if (!Array.isArray(employees) || !employees.length) throw Error('employees 至少需要一人。');
  const names = new Set();
  employees.forEach((row, i) => {
    if (!isRecord(row) || !validName(row.name)) throw Error('第 ' + (i+1) + ' 位人員缺少有效姓名。');
    row.name = row.name.trim();
    if (data.schemaVersion === 2 && !validName(row.group)) throw Error(row.name + ' 需要非空單行組別名稱。');
    row.group = data.schemaVersion === 2 ? row.group.trim() : '';
    const pair = JSON.stringify([row.group,row.name]);
    if (names.has(pair)) throw Error(row.group + ' 姓名重複：' + row.name);
    names.add(pair);
    validateShifts(row.shifts, coveredDays, row.name);
  });
  return {key: year + '-' + String(month).padStart(2, '0'), days: coveredDays.sort((a,b) => a-b), employees};
}

function validMonths(value, roster = people) {
  if (!isRecord(value)) return false;
  const ids = new Set(roster.map(p => p.id));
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

function exportData(key, month, group) {
  return {
    schemaVersion: 2, year: Number(key.slice(0,4)), month: Number(key.slice(5)), coveredDays: month.days,
    employees: group.people.filter(p => month.rows[p.id]).map(p => ({name: p.name, group: group.name, shifts: month.rows[p.id]}))
  };
}

// 不改動目前名單或原班表。新增的列與欄相交而無資料時，只能填 null。
function planImport({key, days, employees}, group) {
  const {people,months} = group;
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
  const updated = new Set();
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
        updated.add(id);
        if (after === '休') rests++;
        differences.push(prefix + (before === undefined ? '新增 ' : rawLabel(before) + ' → ') + rawLabel(after));
      } else if (input === null && before !== null) {
        differences.push(prefix + '尚未排定，保留 ' + before);
      }
      if (after === null) pending++;
    }
  }
  return {group, key, month, roster, members, days, incoming, counts, addedDays, omitted, differences,
    updated, changed:updated.size>0, rests, pending};
}

function setupPlanner() {
  const dialog = byId('planner');
  const input = byId('jsonText');
  const file = byId('jsonFile');
  const picker = byId('reviewDay');
  let preview = null;
  let mode = 'import';
  let archiveGroup;
  const selector = byId('monthGroup');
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
    byId('importArea').hidden = !key && mode !== 'import';
    byId('archive').hidden = !!key || mode === 'import';
    selector.replaceChildren(...state.groups.map(g=>new Option(g.name,g.id)));
    if (archiveGroup) selector.value = archiveGroup.id;
    if (key) byId('importTitle').textContent += ' · ' + archiveGroup.name;
    const months = archiveGroup?.months ?? {};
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
        ['查看', () => showReview({key, month, days: month.days, group: archiveGroup, members: archiveGroup.people.filter(p => month.rows[p.id])})],
        ['更新', () => { showLibrary(key); input.focus(); }],
        ['匯出 JSON', () => download(key, month)],
        ['刪除', () => removeMonth(key)]
      ]) {
        if (mode === 'export' && label !== '匯出 JSON') continue;
        const button = element('button', label, label === '刪除' ? 'delete' : '');
        button.onclick = action;
        actions.append(button);
      }
      card.append(element('strong', archiveGroup.name + ' · ' + monthLabel(key)),
        element('p', '涵蓋 ' + month.days.length + ' 天 · 完整排定 ' + full + ' 天 · ' + rows.length + ' 人'), actions);
      list.append(card);
    }
    dialog.scrollTop = 0;
  }

  function download(key, month) {
    const json = JSON.stringify(exportData(key, month, archiveGroup), null, 2);
    const url = URL.createObjectURL(new Blob([json], {type: 'application/json;charset=utf-8'}));
    const link = element('a');
    link.href = url;
    link.download = 'DailyRollCall-' + key + '-' + archiveGroup.name.replace(/[\\/:*?"<>|]/g,'_') + '.json';
    dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function removeMonth(key) {
    if (checkDate()) return;
    const affected=monthAdjustments(archiveGroup,key);
    const extra=affected.length?' 一併刪除提前調班 '+affected.length+' 筆（'+[...new Set(affected.map(r=>r.date))].join('、')+'）。':'';
    if (!confirm('確定刪除「' + archiveGroup.name + '」' + monthLabel(key) + ' 的原始班表？保留常態名單與今日操作，刪除後無法從此月份恢復。'+extra) || checkDate()) return;
    const next = cloneData(state);
    for (const r of affected) removeAdjustment(next,r.date,r.id);
    delete findGroup(archiveGroup.id,next).months[key];
    if (!commitWorkspace(next)) {
      byId('importError').textContent = byId('warning').textContent;
      return;
    }
    archiveGroup = findGroup(archiveGroup.id);
    renderAll();
    showLibrary();
  }

  function showDay() {
    const d = Number(picker.value);
    const rows = [];
    for (const {group,month,members,incoming} of preview.plans) {
      if (preview.plans.length > 1) rows.push(element('h4',group.name));
      for (const {id,name} of members) {
        const row = element('div', undefined, 'row');
        const raw = month.rows[id][d];
        let label = rawLabel(raw);
        if (incoming && !incoming.has(id)) label += '（本次未列）';
        if (incoming?.get(id)?.[d] === null && raw !== null) label = '尚未排定，保留 ' + raw;
        row.append(element('span', name), element('strong', label, raw === null ? 'pending' : ''));
        rows.push(row);
      }
    }
    byId('dayRows').replaceChildren(...rows);
  }

  function showReview(plan) {
    byId('library').hidden = true;
    byId('review').hidden = false;
    byId('reviewTitle').textContent = monthLabel(plan.key) + (plan.employees ? ' · 匯入預覽' : ' · ' + plan.group.name);
    byId('mapping').replaceChildren();
    byId('shiftConflicts').replaceChildren();
    for (const id of ['changes','caution','conflict','saveError']) byId(id).textContent = '';
    for (const id of ['ackRow','sameRow','diff','apply']) byId(id).hidden = true;
    picker.replaceChildren(...plan.days.map(d => new Option(d + ' 日', d)));
    byId('back').textContent = plan.employees ? '取消匯入' : '返回管理';
    dialog.scrollTop = 0;
    if (!plan.employees) {
      preview = {plans:[plan]};
      byId('summary').textContent = '原始班表 · ' + plan.days.length + ' 天 · ' + plan.members.length + ' 人';
      showDay();
      return;
    }
    if (target) byId('reviewTitle').textContent += ' · 僅更新「' + archiveGroup.name + '」';
    const sources = new Map();
    for (const row of plan.employees) {
      if (!sources.has(row.group)) sources.set(row.group,[]);
      sources.get(row.group).push(row);
    }
    const mapping = [];
    for (const [name,employees] of sources) {
      const card = element('section');
      const label = element('label');
      const include = element('input');
      include.type = 'checkbox';
      include.checked = true;
      label.append(include, document.createTextNode((name || '舊版班表，請指定組別') + ' · ' + employees.length + ' 人'));
      const select = element('select');
      select.setAttribute('aria-label', (name || '舊版') + ' 的目標組別');
      select.add(new Option('請選擇目標組別',''));
      for (const g of state.groups) select.add(new Option('既有組別 · ' + g.name,g.id));
      select.add(new Option('新增組別…','new'));
      const custom = element('input');
      custom.type = 'text';
      custom.placeholder = '輸入新組別名稱';
      custom.setAttribute('aria-label','新組別名稱');
      custom.value = name;
      const found = state.groups.find(g=>g.name===name);
      select.value = name ? (found?.id ?? 'new') : '';
      const note = element('p','','helper');
      const entry = {source:name,employees,include,select,custom,note};
      mapping.push(entry);
      card.append(label,select,custom,note);
      byId('mapping').append(card);
      include.onchange = select.onchange = custom.oninput = () => refresh();
    }
    function refresh() {
      const buckets = new Map();
      const errors = [];
      const skipped = new Set(mapping.filter(m=>!m.include.checked).map(m=>m.source));
      for (const {employees,include,select,custom,note} of mapping) {
        select.disabled = !include.checked;
        custom.hidden = select.value !== 'new' || !include.checked;
        note.textContent = '';
        if (!include.checked) {note.textContent='不匯入';continue;}
        const create = select.value === 'new';
        const name = create ? custom.value.trim() : findGroup(select.value)?.name;
        if (!validName(name)) { errors.push('請明確指定目標組別。');continue; }
        if (target && select.value !== archiveGroup.id) {
          errors.push('此處只能更新「' + archiveGroup.name + '」。請取消勾選其他組別，或從「匯入月班表」分組匯入。');
          continue;
        }
        if (skipped.has(name)) {
          errors.push('「' + name + '」已取消勾選，請改選其他目標組別。');
          continue;
        }
        if (create && state.groups.some(g=>g.name===name)) { errors.push(name + ' 已存在，請選擇既有組別。');continue; }
        if (buckets.has(name)) { errors.push('多個來源指向「' + name + '」，請分開匯入或調整對應。');continue; }
        buckets.set(name,employees);
        const group = create ? newGroup(name) : findGroup(select.value);
        note.textContent = (create ? '將新增' : '將比對') + '「' + name + '」';
        note.prepend(dot(group));
      }
      const plans = [];
      for (const [name,employees] of buckets) {
        const group = state.groups.find(g=>g.name===name) ?? newGroup(name);
        plans.push(planImport({...plan,employees},group));
      }
      if (!plans.length && !errors.length) errors.push('請至少勾選一個組別。');
      preview = {key:plan.key, days:plan.days, plans, errors, reviewDate:today(),refresh};
      renderDiff();
    }
    refresh();
  }

  function renderDiff() {
    const {key,days,plans,errors,reviewDate} = preview;
    const summary = [],changes = [],warnings = [],diff = [],duplicates = [];
    const totals = new Map(rawShifts.map(v=>[v,0]));
    const allGroups = new Map(state.groups.map(g=>[g.name,g.people]));
    for (const p of plans) allGroups.set(p.group.name,p.roster);
    let count = 0;
    let uncertain = false;
    for (const p of plans) {
      const name = p.group.name;
      const added = p.roster.slice(p.group.people.length).map(person=>person.name);
      const existing = p.group.people.filter(person=>p.updated.has(person.id)).map(person=>person.name);
      const prefix = '【' + name + '】';
      count += p.incoming.size;
      for (const s of rawShifts) totals.set(s,totals.get(s)+p.counts.get(s));
      changes.push(prefix + (findGroup(p.group.id) ? '既有組別' : '新增組別') + (p.changed ? '' : ' · 沒有異動'),
        '新增人員 ' + added.length + ' 人' + (added.length ? '（' + added.join('、') + '）' : ''),
        '更新人員 ' + existing.length + ' 人' + (existing.length ? '（' + existing.join('、') + '）' : ''),
        '新增日期 ' + (p.addedDays.length ? p.addedDays.join('、') + ' 日' : '無') + ' · 新增休假 ' + p.rests + ' 筆');
      if (p.omitted.length) warnings.push(prefix+'本次未列出 ' + p.omitted.join('、') + '，保留既有排班。');
      if (p.counts.get(null)) warnings.push(prefix+'尚未排定不覆蓋已確認班別。');
      if (p.pending) warnings.push(prefix+'合併後仍有 ' + p.pending + ' 筆尚未排定，不代表休假。');
      if (p.pending || p.counts.get(null)) uncertain = true;
      if (p.changed && key===monthOf(reviewDate) && days.includes(dayOf(reviewDate))) {
        warnings.push(prefix+'將重載今日異動班別，仍排班者保留到班勾選。調班衝突請逐筆選擇。');
      }
      for (const person of added) {
        const other = [...allGroups].filter(([n,list])=>n!==name && list.some(e=>e.name===person));
        if (other.length) duplicates.push(prefix + person + ' 與 ' + other.map(([n])=>n).join('、') + ' 同名。若為轉組，請取消後到人員管理處理。');
      }
      for (const line of p.differences) diff.push(element('li',prefix + line));
    }
    summary.push('涵蓋 ' + days.length + ' 天（' + days.join('、') + ' 日） · ' + count + ' 人',
      rawShifts.map(s=>rawLabel(s)+' '+totals.get(s)+' 筆').join(' · '));
    showConflicts(plans,updateButton);
    byId('summary').textContent = summary.join('\n');
    byId('changes').textContent = changes.join('\n');
    byId('caution').textContent = warnings.join('\n');
    byId('conflict').textContent = errors.concat(duplicates).join('\n');
    byId('sameRow').hidden = !duplicates.length;
    byId('diff').hidden = !diff.length;
    byId('diff').open = diff.length <= 20;
    byId('diffTitle').textContent = '逐日差異與保留項目（' + diff.length + '）';
    byId('differences').replaceChildren(...diff);
    byId('ackRow').hidden = !uncertain || !plans.some(p=>p.changed);
    byId('ack').checked = byId('sameAck').checked = false;
    byId('apply').hidden = false;
    byId('saveError').textContent = '';
    updateButton();
    showDay();
  }

  function updateButton() {
    byId('apply').disabled = preview.plans.some(p=>p.changes.some(c=>c.select && !c.select.value)) ||
      !!preview.errors.length || !preview.plans.some(p=>p.changed) ||
      (!byId('ackRow').hidden && !byId('ack').checked) || (!byId('sameRow').hidden && !byId('sameAck').checked);
  }

  function open(modeName) {
    checkDate();
    mode = modeName;
    archiveGroup = current();
    showLibrary();
    dialog.showModal();
  }
  byId('months').onclick = byId('startImport').onclick = byId('emptyImport').onclick = () => open('import');
  byId('browse').onclick = () => open('browse');
  byId('backup').onclick = () => open('export');
  selector.onchange = () => { archiveGroup=findGroup(selector.value); showLibrary(); };
  byId('closePlanner').onclick = () => dialog.close();
  dialog.onclose = () => { preview = null; fileRevision++; input.value = file.value = ''; };
  byId('back').onclick = byId('clearImport').onclick = () => showLibrary();
  picker.onchange = showDay;
  byId('ack').onchange = byId('sameAck').onchange = updateButton;
  byId('promptAction').onclick = async () => {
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
      showReview(parsed);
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

  byId('apply').onclick = async () => {
    if (!preview || byId('apply').disabled) return;
    if (checkDate() || preview.reviewDate !== day.date) {
      preview.refresh();
      byId('saveError').textContent = '已跨日，請重新確認。';
      return;
    }
    const next = cloneData(state);
    for (const plan of preview.plans) {
      if (!plan.changed) continue;
      const {key,month,roster} = plan;
      const group = findGroup(plan.group.id,next) ?? cloneData(plan.group);
      if (!findGroup(group.id,next)) next.groups.push(group);
      next.active ??= group.id;
      group.people = roster;
      group.months[key] = month;
      applyScheduleChanges(next,plan);
    }
    if (!await saveWithRests(next,byId('saveError'))) return;
    dialog.close();
    go('roll');
  };
}
