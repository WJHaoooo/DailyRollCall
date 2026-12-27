'use strict';

// 日期選擇不更改點名、回報日期或工作區的台灣今天。
let selectedDay='', unlocked=false;
const planDate=()=>selectedDay || day.date;
const pastPlan=()=>planDate()<day.date;
const futurePlan=()=>planDate()>day.date;
const lockedPlan=()=>pastPlan() && !unlocked;
const sheetAt=(data=state,date=planDate(),gid=data.active)=>data.plans[date]?.[gid];
const emptySheet=name=>({name,rows:{},roster:{},tasks:{},stages:[],drafts:{}});
function ensureSheet(data,group,date=planDate()) {
  const teams=data.plans[date] ??= {};
  return teams[group.id] ??= emptySheet(group.name);
}
function liveShifts(data,group,date) {
  if (date===data.day.date) return data.day.shifts;
  const shifts=plannedShifts(data,group,date);
  if (!scheduleAt(date,group.months)) {
    const manual=sheetAt(data,date,group.id)?.drafts;
    for (const p of group.people) if (manual?.[p.id]) shifts[p.id]={shift:manual[p.id],arrived:false};
  }
  return shifts;
}

// 保存配置時一併凍結當天可見的名單，舊日絕不從現在名單回填。
function captureRoster(data,date,group,sheet) {
  const shifts=liveShifts(data,group,date);
  const roster={};
  for (const p of group.people) {
    const s=shifts[p.id];
    roster[p.id]={name:p.name,shift:s?.shift ?? '',arrived:!!s?.arrived,member:true};
  }
  for (const [id,p] of Object.entries(sheet.roster)) if (!roster[id]) roster[id]={...p,member:false};
  for (const [id,row] of Object.entries(sheet.rows)) {
    roster[id] ??= {name:row.name,shift:row.shift,arrived:false,member:false};
  }
  sheet.roster=roster;
}

function refreshSheets(data) {
  for (const [date,teams] of Object.entries(data.plans)) {
    if (date<data.day.date) continue;
    for (const [gid,sheet] of Object.entries(teams)) {
      const group=findGroup(gid,data);
      if (!group) continue;
      sheet.name=group.name;
      captureRoster(data,date,group,sheet);
      for (const row of Object.values(sheet.rows)) {
        for (const b of row.breaks) if (validId(b.cover) && !sheet.roster[b.cover]?.member) b.cover=null;
      }
    }
  }
}

function upgradeAB(data) {
  if (data.revision===2) return data;
  if (!backupDataValid(data)) throw new SyntaxError();
  data.revision=2;
  data.templates={};
  for (const teams of Object.values(data.plans)) {
    for (const sheet of Object.values(teams)) {
      Object.assign(sheet,{roster:{},tasks:{},stages:[],drafts:{}});
      for (const [id,row] of Object.entries(sheet.rows)) {
        sheet.roster[id]={name:row.name,shift:row.shift,arrived:null,member:true};
      }
    }
  }
  refreshSheets(data);
  if (!backupDataValid(data)) throw new SyntaxError();
  return data;
}

const validClock=v=>v==='' || validTime(v);
const validStamp=v=>v===null || (typeof v==='string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v);
const personRef=p=>p?{id:p.id,name:p.name}:null;
const taskTypes={start:'休息開始',return:'休後歸位',move:'直接調動',help:'臨時支援',stage:'階段配置',direct:'現場修正'};
function validOperations(sheet,validPost,future) {
  if (!isRecord(sheet.roster) || !isRecord(sheet.tasks) || !Array.isArray(sheet.stages)) return false;
  if (!isRecord(sheet.drafts) || !Object.entries(sheet.drafts).every(([id,s])=>validId(id) && sheet.roster[id] && ['A','B'].includes(s))) return false;
  for (const [id,p] of Object.entries(sheet.roster)) {
    if (!validId(id) || !exactFields(p,['name','shift','arrived','member']) || !validName(p.name) ||
        !['','A','B'].includes(p.shift) || (p.arrived!==null && typeof p.arrived!=='boolean') || typeof p.member!=='boolean' || (future && p.arrived)) return false;
  }
  const ref=p=>p===null || (exactFields(p,['id','name']) && validId(p.id) && validName(p.name) && Object.hasOwn(sheet.roster,p.id));
  for (const [id,t] of Object.entries(sheet.tasks)) {
    if (!exactFields(t,['id','kind','time','next','actor','target','post','note','actual','tomorrow','checked','cancel','fixedTime']) ||
        id!==t.id || !Object.hasOwn(taskTypes,t.kind) || !validClock(t.time) || !validClock(t.actual) ||
        !validStamp(t.checked) || typeof t.note!=='string' || typeof t.cancel!=='boolean' ||
        typeof t.fixedTime!=='boolean' || typeof t.next!=='boolean' || typeof t.tomorrow!=='boolean' || !validPost(t.post) ||
        !ref(t.actor) || !ref(t.target) || (t.actor && t.actor.id===t.target?.id) ||
        (t.kind==='start'?!t.target:!t.actor) || (future && (t.actual || t.checked))) return false;
    const prefix={start:'b',return:'r',stage:'s'}[t.kind] ?? 'm';
    if (!id.startsWith(prefix) || !validId(id.slice(1,33)) ||
        (prefix==='s'?id.slice(33)!==t.actor.id:id.length!==33)) return false;
  }
  return validStages(sheet,validPost);
}


function planPeople(data=state,date=planDate(),gid=data.active) {
  const group=findGroup(gid,data);
  if (date<data.day.date || !group) {
    return Object.entries(sheetAt(data,date,gid)?.roster ?? {}).map(([id,p])=>({...p,id,group:gid,shift:p.shift || undefined}));
  }
  const shifts=liveShifts(data,group,date);
  return group.people.map(p=>({...p,group:gid,member:true,...shifts[p.id]}));
}
const planIndex=()=>new Map(planPeople().map(p=>[p.id,p]));
const timeLabel=t=>t.time?(t.next?'次日 ':'')+t.time:'未安排時間';
const rank=t=>t.time?minutesOf(t.time)+(t.next?1440:0):Infinity;
const actualLabel=t=>(t.tomorrow?'次日 ':'')+t.actual;
const clockAt=iso=>taipeiTime.format(new Date(iso)).slice(0,5);
const taipeiNow=()=>taipeiTime.format(new Date()).slice(0,5);
function task(id,kind,actor,target,post,time,note='') {
  return {id,kind,actor,target,post,time,note,next:false,actual:'',tomorrow:false,checked:null,cancel:false,fixedTime:false};
}

// 自動任務從輪休、階段即時推算，只保存補登、取消與已確認的快照。
function tasksFor(sheet=sheetAt(),planned=false) {
  if (!sheet) return [];
  const result=new Map(Object.entries(sheet.tasks).filter(([id,t])=>id.startsWith('m') || (!planned && (t.checked || t.cancel || t.actual))));
  function put(t) {
    const old=sheet.tasks[t.id];
    if (!planned && (old?.checked || old?.cancel)) return;
    if (old?.fixedTime) Object.assign(t,{time:old.time,next:old.next,fixedTime:true});
    if (old && !planned) {
      t.actual=old.actual;
      t.tomorrow=old.tomorrow;
      if (old.note && !['接替未安排','無須接替'].includes(old.note)) t.note=old.note;
    }
    result.set(t.id,t);
  }
  for (const [id,row] of Object.entries(sheet.rows)) {
    const owner={id,name:row.name};
    for (const b of row.breaks) {
      const other=validId(b.cover)?{id:b.cover,name:b.coverName}:null;
      const reason=b.cover==='none'?'無須接替':b.coverName?b.coverName+' 已離組':'接替未安排';
      put(task('b'+b.id,'start',other,owner,row.initial,b.start,other?'':reason));
      const start=result.get('b'+b.id);
      const from=start.actual || b.start;
      const end=from?endTime(from):'';
      const back=task('r'+b.id,'return',owner,null,afterPost(row,b),end.slice(-5));
      back.next=end.startsWith('次日') || !!(start.actual && start.tomorrow);
      put(back);
    }
  }
  for (const stage of sheet.stages) {
    for (const [id,item] of Object.entries(stage.items)) {
      if (item.post) put(task('s'+stage.id+id,'stage',{id,name:item.name},null,item.post,stage.time,item.note));
    }
  }
  return [...result.values()].sort((a,b)=>rank(a)-rank(b));
}

function findBreak(sheet,id) {
  for (const row of Object.values(sheet.rows)) {
    const b=row.breaks.find(v=>v.id===id.slice(1));
    if (b) return {row,b};
  }
}
function taskTitle(t) {
  const actor=t.actor?.name, target=t.target?.name;
  if (t.kind==='start' && !actor) return target+' 開始休息';
  return actor+' → '+(target?'接替 '+target+(t.post?'｜':''):'')+(t.post?.name ?? (target?'':taskTypes[t.kind]));
}
function dueTask(t) {
  return !t.cancel && !t.checked && t.time && (pastPlan() || (!futurePlan() && rank(t)<=minutesOf(taipeiNow())));
}
function taskWarnings(t,list,index,plans) {
  const notes=[];
  const actor=index.get(t.actor?.id);
  if (t.actor && !actor?.member || t.target && !index.get(t.target.id)?.member) notes.push('人員已離組，保留原紀錄');
  else if (actor && !actor.shift) notes.push('未排班');
  else if (actor && !actor.arrived && !futurePlan()) notes.push('尚未到班');
  if (t.kind==='start' && !t.actor && t.post) notes.push('原崗位可能空缺');
  if (dueTask(t)) notes.push(rank(t)<minutesOf(taipeiNow()) || pastPlan()?'已到預定時間 · 已逾時':'已到預定時間');
  if (!t.checked && actor && t.time) {
    const clash=list.filter(v=>v.id!==t.id && !v.cancel && v.time && Math.abs(rank(v)-rank(t))<60);
    if (clash.some(v=>v.actor?.id===actor.id && v.target)) notes.push('接替可能重疊');
    if (clash.some(v=>v.kind==='start' && v.target.id===actor.id)) notes.push('可能正在輪休');
  }
  if (t.checked && !t.id.startsWith('m')) {
    const live=plans.get(t.id);
    if (!live || live.time!==t.time || live.actor?.id!==t.actor?.id || live.post?.id!==t.post?.id) notes.push('計畫已變更，保留確認紀錄');
  }
  return notes.join(' · ');
}
