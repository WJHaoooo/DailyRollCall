'use strict';

// 今日實際班表沿用 AB 的 day.shifts。未來只存差異，空字串表示明確取消。
const operational = raw => raw==='O' ? 'A' : raw==='A'||raw==='B' ? raw : '';
const originalLabel = raw => raw===undefined ? '未排班' : rawLabel(raw);
const rawAt = (group,date,id) => group.months[monthOf(date)]?.rows[id]?.[dayOf(date)];
const futureDates = (data,id) => Object.keys(data.future).filter(date=>data.future[date][id]).sort();

function validFuture(data) {
  if (!isRecord(data.future)) return false;
  const index=indexPeople(data);
  for (const [date,rows] of Object.entries(data.future)) {
    if (!validDate(date) || date<=data.day.date || !isRecord(rows) || !Object.keys(rows).length) return false;
    for (const [id,r] of Object.entries(rows)) {
      if (!isRecord(r) || !index.has(id) || r.group!==index.get(id).group || !['','A','B'].includes(r.shift)) return false;
      const group=findGroup(r.group,data);
      if (!scheduleAt(date,group.months) || operational(rawAt(group,date,id))===r.shift) return false;
    }
  }
  return true;
}

function removeAdjustment(data,date,id) {
  const rows=data.future[date];
  if (!rows) return;
  delete rows[id];
  if (!Object.keys(rows).length) delete data.future[date];
}

function setShift(shifts,id,shift) {
  if (shift) shifts[id]={shift,arrived:shifts[id]?.arrived ?? false};
  else delete shifts[id];
}

function plannedShifts(data,group,date) {
  const result=originalShifts(date,group.months);
  for (const [id,r] of Object.entries(data.future[date] ?? {})) {
    if (r.group===group.id) setShift(result,id,r.shift);
  }
  return result;
}

function advanceDay(data,date) {
  const shifts={};
  for (const group of data.groups) Object.assign(shifts,plannedShifts(data,group,date));
  data.day={date,report:date,shifts};
  data.rests={};
  for (const key of Object.keys(data.future)) if (key<=date) delete data.future[key];
}

function setFuture(date,id,shift) {
  if (date<=day.date || !scheduleAt(date)) return;
  const next=cloneData(state);
  if (shift===operational(rawAt(current(),date,id))) removeAdjustment(next,date,id);
  else (next.future[date] ??= {})[id]={group:state.active,shift};
  commitWorkspace(next);
  renderAll();
}

// 轉組時額外加入的人可能只有提前調整，沒有原始班別列。補上必要的涵蓋日。
function moveFuture(next,id,target) {
  for (const date of futureDates(next,id)) {
    if (!target) { removeAdjustment(next,date,id); continue; }
    next.future[date][id].group=target.id;
    if (scheduleAt(date,target.months)) continue;
    const m=target.months[monthOf(date)] ??= {days:[],rows:{}};
    m.days.push(dayOf(date));
    m.days.sort((a,b)=>a-b);
    m.rows[id] ??= {};
    for (const row of Object.values(m.rows)) for (const d of m.days) row[d] ??= null;
  }
}

// 同一份比較結果同時用於預覽與提交。沒有收到主管新值時，不碰已有的操作班表。
function compareManual(plan) {
  const changes=[];
  for (const p of plan.members) {
    const input=plan.incoming.get(p.id);
    if (!input) continue;
    for (const d of plan.days) {
      const date=plan.key+'-'+String(d).padStart(2,'0');
      const old=rawAt(plan.group,date,p.id), raw=input[d];
      if (date<day.date || raw===null || old===raw) continue;
      const actual=date===day.date ? day.shifts[p.id]?.shift ?? '' : state.future[date]?.[p.id]?.shift;
      const manual=actual!==undefined && actual!==operational(old);
      changes.push({date,id:p.id,name:p.name,old,raw,actual,conflict:manual && actual!==operational(raw)});
    }
  }
  return changes;
}

function showConflicts(plans,refreshButton) {
  const root=byId('shiftConflicts');
  root.replaceChildren();
  for (const plan of plans) {
    plan.changes=compareManual(plan);
    for (const change of plan.changes) {
      if (!change.conflict) continue;
      const {name,date,old,raw,actual}=change;
      const label=element('label',undefined,'shiftConflict');
      const manual=actual || '取消排班';
      label.append(element('strong',date+' · '+plan.group.name+'｜'+name),
        element('span','原始 '+originalLabel(old)+' → 主管新版 '+raw+' · 手動 '+manual));
      const select=element('select');
      select.add(new Option('請選擇調班處理方式',''));
      select.add(new Option('保留手動調整 · '+manual,'keep'));
      select.add(new Option('採用主管新版 · '+raw,'replace'));
      select.onchange=refreshButton;
      change.select=select;
      label.append(select);
      root.append(label);
    }
  }
  if (root.childElementCount) root.prepend(element('h3','調班衝突 · '+root.childElementCount+' 筆'));
}

function applyScheduleChanges(next,plan) {
  for (const {date,id,raw,select} of plan.changes) {
    if (select?.value==='keep') continue;
    if (date===day.date) setShift(next.day.shifts,id,operational(raw));
    else removeAdjustment(next,date,id);
  }
}

function monthAdjustments(group,key) {
  const entries=[];
  for (const [date,rows] of Object.entries(state.future)) {
    if (monthOf(date)!==key) continue;
    for (const [id,r] of Object.entries(rows)) if (r.group===group.id) entries.push({date,id});
  }
  return entries;
}
