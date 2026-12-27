'use strict';

// 一次提交一份狀態，讓轉組、共同匯入與首次升級不會只寫入一部分。
const workspaceKey = 'DailyRollCall.workspace.v3';
const previousKey = 'DailyRollCall.workspace.v2';
let previousRaw=null;
const legacyKeys = ['DailyRollCall.people', 'DailyRollCall.day', 'DailyRollCall.months.v1'];
const colors = new Map([['餐飲','#244680'], ['商售','#f2bd32'], ['展覽','#71c6ed'],
  ['機動','#209466'], ['管理職','#d74646']]);
const groupColor = name => colors.get(name.trim()) ?? '#8773cc';
const newGroup = (name, color = groupColor(name)) => ({id:newId(), name, color, people:[], months:{}});
const findGroup = (id, data = state) => data.groups.find(g => g.id === id);
const current = () => findGroup(state.active);
const cloneData = data => JSON.parse(JSON.stringify(data));
const initialState = () => ({version:3,revision:2,templates:{},posts:{},plans:{},future:{}, active:null, groups:[], day:{date:today(),report:today(),shifts:{}}});
let state, people, months, day;
let saved = null;
let legacy = null;
let protectedData = false;
let ready = false;

function activate(data) {
  state = data;
  day = state.day;
  people = current()?.people ?? [];
  months = current()?.months ?? {};
}

function validWorkspace(data) {
  if (![2,3].includes(data?.version) || !(data.revision===1 || (data.version===3 && data.revision===2)) || !Array.isArray(data.groups) || !validDay(data.day)) return false;
  const ids = new Set(), names = new Set(), personIds = new Set();
  for (const g of data.groups) {
    if (!g || typeof g.id!=='string' || typeof g.color!=='string' || !/^[a-f0-9]{32}$/.test(g.id) || ids.has(g.id) ||
        !validName(g.name) || g.name.trim() !== g.name || names.has(g.name) ||
        !/^#[a-f0-9]{6}$/i.test(g.color) || !validRoster(g.people) || !validMonths(g.months,g.people)) return false;
    ids.add(g.id);
    names.add(g.name);
    for (const p of g.people) {
      if (personIds.has(p.id)) return false;
      personIds.add(p.id);
    }
  }
  return (ids.size ? ids.has(data.active) : data.active === null) &&
    Object.keys(data.day.shifts).every(id => personIds.has(id)) && (data.version===2 ? validRests(data) : validPlans(data)) && validFuture(data);
}

function loadWorkspace() {
  activate(initialState());
  try {
    saved = localStorage.getItem(workspaceKey);
    if (saved !== null) {
      const data = JSON.parse(saved);
      if (data?.version!==3 || !backupDataValid(data)) {
        protectedData=true;
        warn('原有資料損壞，已保護原始內容。請核對資料，暫時無法保存變更。');
        if (data?.version!==3 || !Array.isArray(data.groups)) return;
        data.day=initialState().day;
        if (!backupDataValid(data)) return;
        data.day=newDay(today(),data.groups);
      }
      if (!protectedData && data.revision===1) {
        const upgraded=upgradeAB(data);
        activate(upgraded);
        if (!commitWorkspace(upgraded)) warn('無法保存新版結構，已保留原始 AB 工作區。請檢查空間後重試。');
      } else activate(data);
      return;
    }
    previousRaw=localStorage.getItem(previousKey);
    if (previousRaw!==null) {
      const data=JSON.parse(previousRaw);
      if (data?.version!==2) throw new SyntaxError();
      const early=!('revision' in data) && !('rests' in data) && !('future' in data);
      if (early) Object.assign(data,{revision:1,rests:{},future:{}});
      const upgraded=upgradeV2(data);
      activate(upgraded);
      if (!early && !commitWorkspace(upgraded)) {
        warn('升級無法保存，V1.2 原始資料已保留。請檢查空間、權限及其他分頁後再試。');
      }
      return;
    }
    const raw = legacyKeys.map(key => localStorage.getItem(key));
    if (raw.every(x => x === null)) return;
    const [list,progress,calendar] = raw.map(x => x === null ? null : JSON.parse(x));
    if (!validRoster(list ?? []) || !validMonths(calendar ?? {}, list ?? []) ||
        (progress !== null && !validDay(progress))) throw new SyntaxError();
    if (list?.length || Object.keys(calendar ?? {}).length || progress) {
      legacy = {raw,people:list ?? [],months:calendar ?? {},day:progress};
    }
  } catch (error) {
    protectedData = true;
    warn(error instanceof SyntaxError ? '原有資料格式異常，無法安全升級。已保留原資料，請勿清除網站資料。' :
      '無法讀取本機資料，操作進度無法保存。');
  }
}

function commitWorkspace(next,restore=false) {
  try {
    if (protectedData && !restore) {
      warn('無法保存，原有資料無法讀取或格式異常，請保留原資料並確認瀏覽器權限。');
      return false;
    }
    if (localStorage.getItem(workspaceKey) !== saved ||
        (saved===null && localStorage.getItem(previousKey)!==previousRaw) ||
        (legacy && legacyKeys.some((k,i) => localStorage.getItem(k) !== legacy.raw[i]))) {
      warn('無法保存，其他頁面已修改資料。請重新整理後再試。');
      return false;
    }
    if (!restore) refreshSheets(next);
    if (next.version!==3 || !backupDataValid(next)) {
      warn('無法保存，名單、月份或今日班表不一致。原有資料未變更。');
      return false;
    }
    const value = JSON.stringify(next);
    if (value !== saved) localStorage.setItem(workspaceKey,value);
    if (restore) protectedData=false;
    saved = value;
    activate(next);
    byId('warning').hidden = true;
    return true;
  } catch {
    warn('無法保存本機資料，請檢查儲存空間或瀏覽器權限。未儲存的操作可能遺失。');
    return false;
  }
}

function save() { return commitWorkspace(state); }

function migrate(name,color) {
  const group = {...newGroup(name,color), people:legacy.people, months:legacy.months};
  const next = {...initialState(),active:group.id,groups:[group],day:legacy.day ?? newDay(today(),[group])};
  if (next.day.date !== today()) next.day = newDay(today(),[group]);
  if (!commitWorkspace(next)) return false;
  legacy = null;
  return true;
}

function replaceShifts(progress, group, shifts) {
  for (const p of group.people) delete progress.shifts[p.id];
  Object.assign(progress.shifts,shifts);
}

// 名單只在組別中存一份。今日狀態由全域唯一的員工 ID 關聯，轉組不必重建點名。
function movePerson(next, id, destination) {
  const source = findGroup(next.active,next);
  const target = destination ? findGroup(destination,next) : null;
  const person = source.people.find(p => p.id === id);
  if (destination && (!target || target === source || target.people.some(p => p.name === person.name))) {
    throw Error('目標組別已有同名員工，請先確認身分並調整姓名。');
  }
  source.people = source.people.filter(p => p.id !== id);
  if (target) target.people.push(person);
  else delete next.day.shifts[id];
  for (const [key, month] of Object.entries(source.months)) {
    if (!month.rows[id]) continue;
    if (target) {
      const dest = target.months[key] ??= {days:[],rows:{}};
      dest.days = [...new Set([...dest.days,...month.days])].sort((a,b)=>a-b);
      dest.rows[id] = month.rows[id];
      for (const row of Object.values(dest.rows)) {
        for (const d of dest.days) row[d] ??= null;
      }
    }
    delete month.rows[id];
    if (!Object.keys(month.rows).length) {
      // 仍有臨時加班者依賴這個月份時，留下其未排定列。
      for (const p of source.people) {
        if (futureDates(next,p.id).some(d=>monthOf(d)===key)) {
          month.rows[p.id]=Object.fromEntries(month.days.map(d=>[d,null]));
        }
      }
      if (!Object.keys(month.rows).length) delete source.months[key];
    }
  }
  moveFuture(next,id,target);
}

let page = 'roll';
function go(next) {
  checkDate();
  if (next==='rest' && page!=='rest') {
    restView='overview';
    opened=null;
    restScope='';
  }
  selectedDay='';unlocked=false;
  page = next;
  renderAll();
  window.scrollTo(0,0);
}

function dot(group) {
  const node = element('i',undefined,'dot');
  node.style.backgroundColor = group.color;
  return node;
}

function renderNavigation() {
  const group = current();
  byId('activeBadge').hidden = !group;
  if (group) byId('activeBadge').replaceChildren(dot(group), element('span',group.name));
  byId('copyLabel').textContent = '複製' + (group ? '「' + group.name + '」' : '') + '點名回報';
  byId('welcome').hidden = !!group || page !== 'roll';
  byId('roll').hidden = !group || page !== 'roll';
  for (const id of ['rest','admin','adjustPage']) byId(id).hidden = page !== id;
  byId('manage').disabled = !group;
  byId('manage').title = group ? '' : '請先新增組別';
  for (const tab of document.querySelectorAll('#tabs button')) {
    const selected = tab.dataset.page === (page === 'adjustPage' ? 'roll' : page);
    if (selected) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  const strip = byId('switcher');
  strip.hidden = state.groups.length < 2 || page === 'adjustPage';
  if (strip.hidden) return;
  strip.replaceChildren(...state.groups.map(g => {
    const selected = g.id === state.active;
    const button = element('button');
    button.append(dot(g),element('span',(selected ? '✓ ' : '') + g.name));
    button.setAttribute('aria-pressed', String(selected));
    button.onclick = () => {
      checkDate();
      if (selected) return;
      activate({...state,active:g.id});
      save();
      renderAll();
    };
    return button;
  }));
  const active = strip.querySelector('[aria-pressed=true]');
  strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth)/2;
}

function colorField(nameId,colorId) {
  const input = byId(nameId), color = byId(colorId);
  input.oninput = () => { if (!color.dataset.manual) color.value = groupColor(input.value); };
  color.oninput = () => { color.dataset.manual = 'yes'; };
}

function teamSetup() {
  const dialog = byId('teamDialog');
  const name = byId('teamName'), color = byId('teamColor'), error = byId('teamError');
  colorField('teamName','teamColor');
  let editingId = null;
  function form(group) {
    editingId = group?.id ?? null;
    name.value = group?.name ?? '';
    color.value = group?.color ?? groupColor('');
    color.dataset.manual = group ? 'yes' : '';
    byId('teamSave').textContent = group ? '儲存修改' : '新增組別';
    byId('teamCancel').hidden = !group;
    error.textContent = '';
    if (group) name.focus();
  }
  function update(next) {
    if (!commitWorkspace(next)) {
      if (!protectedData) { error.textContent = byId('warning').textContent; return; }
      activate(next);
    }
    form();
    renderAll();
    list();
    if (protectedData) error.textContent = byId('warning').textContent;
  }
  function reorder(id,step) {
    const groups = state.groups.slice();
    const index = groups.findIndex(g=>g.id===id);
    groups.splice(index+step,0,groups.splice(index,1)[0]);
    update({...state,groups});
  }
  function remove(g) {
    if (g.people.length || Object.keys(g.months).length) {
      error.textContent = '「' + g.name + '」仍有 ' + g.people.length + ' 位人員、' +
        Object.keys(g.months).length + ' 個月班表。請先轉組或移除人員，確認已處理所有班表與今日資料。';
      return;
    }
    if (!confirm('確定刪除空組別「' + g.name + '」及其 '+(state.posts[g.id]?.length ?? 0)+' 個崗位及 '+(state.templates[g.id]?.length ?? 0)+' 個範本？已存配置會保留在原組別快照，刪組後可從管理頁查閱快照。')) return;
    const groups = state.groups.filter(other => other.id !== g.id);
    const posts={...state.posts};
    delete posts[g.id];
    const templates={...state.templates};
    delete templates[g.id];
    update({...state,groups,posts,templates,active:g.id === state.active ? groups[0]?.id ?? null : state.active});
  }
  function list() {
    const root = byId('teamList');
    root.replaceChildren(...state.groups.map((g,i) => {
      const card = element('section',undefined,'monthCard');
      const title = element('strong');
      title.append(dot(g),document.createTextNode(g.name + ' · ' + g.people.length + ' 人'));
      const buttons = element('div',undefined,'actions');
      for (const [label,fn,disabled] of [
        ['上移',()=>reorder(g.id,-1),i===0],['下移',()=>reorder(g.id,1),i===state.groups.length-1],
        ['修改',()=>form(g)],['刪除',()=>remove(g)]
      ]) {
        const button = element('button',label,label==='刪除'?'delete':'');
        button.disabled = !!disabled;
        button.onclick = () => {checkDate();fn();};
        buttons.append(button);
      }
      card.append(title,buttons);
      return card;
    }));
    if (!state.groups.length) root.append(element('p','還沒有組別，請輸入名稱並選擇顏色。','helper'));
  }
  byId('teamForm').onsubmit = event => {
    event.preventDefault();
    checkDate();
    const value = name.value.trim();
    if (!validName(value)) {error.textContent='請輸入非空白的單行組別名稱。';return;}
    if (state.groups.some(g=>g.id!==editingId && g.name===value)) {error.textContent='組別名稱已存在。';return;}
    const next = cloneData(state);
    if (editingId) Object.assign(findGroup(editingId,next),{name:value,color:color.value});
    else {
      const group = newGroup(value,color.value);
      next.groups.push(group);
      next.active = group.id;
    }
    syncPlans(next);
    update(next);
  };
  byId('teamCancel').onclick = () => form();
  byId('teamClose').onclick = () => dialog.close();
  byId('teams').onclick = byId('startGroup').onclick = () => {
    checkDate(); form(); list(); dialog.showModal();
  };
}

function transferPerson(person) {
  const dialog = byId('transfer'), select = byId('destination'), error = byId('moveError');
  const keys = Object.keys(months).filter(k => months[k].rows[person.id]);
  const days = keys.reduce((sum,k)=>sum+months[k].days.length,0);
  const shift = day.shifts[person.id];
  byId('impact').textContent = '「' + person.name + '」將離開「' + current().name + '」，保留原始班別及今日點名。配置與輪休留在原組，接替僅保留姓名。' +
    '今日' + (shift ? shift.shift + '班，' + (shift.arrived ? '已到班' : '尚未到班') : '未排班') +
    '。涵蓋 ' + days + ' 天' + (keys.length ? '（' + keys.join('、') + '）' : '') +
    '。來源月份若已無人會移除，兩組缺少的日期格子會標為尚未排定。';
  const future=futureDates(state,person.id);
  if (future.length) byId('impact').textContent+=' 一併轉移提前調班 '+future.length+' 筆（'+future.join('、')+'）。';
  select.replaceChildren(...state.groups.filter(g => g.id !== state.active).map(g => new Option(g.name,g.id)));
  select.onchange = () => {
    const duplicate = findGroup(select.value).people.some(p=>p.name===person.name);
    error.textContent = duplicate ? '目標組別有同名員工，請先核對身分或修改姓名，無法自動合併。' : '';
    byId('moveConfirm').disabled = duplicate;
  };
  select.onchange();
  byId('moveCancel').onclick = () => dialog.close();
  byId('moveConfirm').onclick = async () => {
    if (checkDate()) { dialog.close(); return; }
    const next = cloneData(state);
    movePerson(next,person.id,select.value);
    if (!await saveWithRests(next,error)) return;
    dialog.close();
    refreshPeople();
  };
  dialog.showModal();
}

function startApp() {
  loadWorkspace();
  function enter() {
    ready = true;
    byId('upgrade').hidden = true;
    byId('workspace').hidden = byId('tabs').hidden = false;
    if (!checkDate()) renderAll();
  }
  teamSetup();
  setupRest();
  setupJobs();
  setupBackup();
  for (const tab of document.querySelectorAll('#tabs button')) tab.onclick = () => go(tab.dataset.page);
  byId('adjust').onclick = () => go('adjustPage');
  byId('backRoll').onclick = () => go('roll');
  if (!legacy) { enter(); return; }
  byId('upgrade').hidden = false;
  byId('legacyInfo').textContent = '偵測到 ' + legacy.people.length + ' 位人員、' + Object.keys(legacy.months).length + ' 個月的班表。';
  colorField('legacyName','legacyColor');
  byId('legacyColor').value = groupColor('');
  byId('pauseUpgrade').onclick = () => {
    byId('upgradeForm').hidden = true;
    byId('resumeUpgrade').hidden = false;
  };
  byId('resumeUpgrade').onclick = () => {
    byId('upgradeForm').hidden = false;
    byId('resumeUpgrade').hidden = true;
  };
  byId('upgradeForm').onsubmit = event => {
    event.preventDefault();
    const name = byId('legacyName').value.trim();
    if (!validName(name)) { warn('請輸入組別名稱。'); return; }
    if (migrate(name,byId('legacyColor').value)) enter();
  };
}
