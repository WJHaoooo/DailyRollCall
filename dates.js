'use strict';

const relativeDate=(date,delta)=>new Date(Date.parse(date)+delta*86400000).toISOString().slice(0,10);
function setPlanDate(date) {
  if (checkDate() || !validDate(date)) return;
  selectedDay=date===day.date?'':date;
  unlocked=false;
  restScope='';
  renderRest();
}
function dateControls(group,index) {
  const input=byId('planDate');
  input.value=planDate();
  input.onchange=()=>setPlanDate(input.value);
  const date=planDate(), sheet=sheetAt();
  byId('returnToday').hidden=!selectedDay;
  byId('returnToday').onclick=()=>setPlanDate(day.date);
  byId('unlockDay').hidden=!pastPlan() || !sheet;
  byId('unlockDay').textContent=unlocked?'結束編輯':'解鎖編輯';
  byId('unlockDay').onclick=()=>{unlocked=!unlocked;opened=null;renderRest();};
  const notes=byId('dateStatus');
  notes.replaceChildren();
  if (!group) return;
  const messages=[];
  if (pastPlan()) messages.push(!sheet?'此日尚無紀錄。':unlocked?'歷史編輯中，離開或換日即上鎖。':'歷史紀錄 · 唯讀');
  if (pastPlan() && Object.values(sheet?.roster ?? {}).some(p=>p.arrived===null)) messages.push('舊版只保存配置，未留存當日到班狀態。');
  if (futurePlan()) messages.push('提前規劃 · 不記錄到班及完成');
  if (sheet && !pastPlan()) {
    const check=new Set();
    for (const [id,row] of Object.entries(sheet.rows)) {
      const p=index.get(id);
      if (!p?.member || !p.shift || row.shift!==p.shift) check.add(row.name);
    }
    for (const stage of sheet.stages) for (const [id,item] of Object.entries(stage.items)) {
      if (!index.get(id)?.shift) check.add(item.name);
    }
    if (check.size) messages.push('名單或班別有變，請核對保留的安排 · '+[...check].join('、'));
  }
  if (messages.length) notes.append(element('p',messages.join('　'),'pending'));
  if (futurePlan() && !scheduleAt(date,group.months)) {
    const details=element('details',undefined,'card');
    details.append(element('summary','尚無月班表 · 手動規劃名單'));
    details.append(element('p','只在這天沒有月班表時使用，匯入後依班表核對。','helper'));
    for (const p of index.values()) {
      const select=picker([['','未安排'],['A','A 班'],['B','B 班']],p.shift ?? '');
      select.onchange=()=>editSheet(s=>{
        if (select.value) s.drafts[p.id]=select.value;
        else delete s.drafts[p.id];
      });
      details.append(fieldLabel(p.name,select));
    }
    if (!index.size) details.append(element('p','請先在管理頁新增人員。'));
    notes.append(details);
  }
}
function refreshProtection() {
  const lock=lockedPlan();
  for (const n of document.querySelectorAll('.planEditor input,.planEditor select,.planEditor textarea,.planEditor button:not(.primary),.coverChoice,.quickRow input,.quickRow select,.quickRow button')) {
    if (lock) n.disabled=true;
  }
  for (const n of document.querySelectorAll('.completion input')) n.disabled=lock || futurePlan();
}

function renderStorage() {
  const root=byId('storageInfo');
  const kb=v=>(JSON.stringify(v).length*2/1024).toFixed(1)+' KB';
  const dates=Object.keys(state.plans).sort();
  const past=dates.filter(d=>d<day.date);
  const size=past.reduce((n,d)=>n+Object.keys(state.plans[d]).length,0);
  root.replaceChildren(element('h2','本機資料 · 約 '+kb(state)),
    element('p','歷史配置 '+size+' 份 · '+(dates.length?dates[0]+' 至 '+dates.at(-1):'尚無保存日期')),
    element('p','按 JSON 字元估算，實際容量依瀏覽器而異。下載後請自行確認檔案。','helper'));
  const details=element('details');
  details.append(element('summary','各類資料用量'));
  for (const [label,key] of [['組別、名單及月班表','groups'],['今日點名','day'],['提前調班','future'],['崗位','posts'],['配置、輪休及交接','plans'],['範本','templates']]) {
    details.append(element('p',label+'　'+kb(state[key])));
  }
  const clean=action('清理歷史配置',()=>cleanup(past),'delete');
  clean.id='cleanup';
  clean.disabled=!past.length;
  root.append(details,clean);
  const archived=element('details');
  archived.append(element('summary','已刪組別的配置快照'));
  for (const date of dates.slice().reverse()) {
    for (const [gid,sheet] of Object.entries(state.plans[date])) {
      if (findGroup(gid)) continue;
      const entry=element('details');
      entry.append(element('summary',date+' · '+sheet.name));
      entry.ontoggle=()=>{
        if (!entry.open || entry.childElementCount>1) return;
        for (const row of Object.values(sheet.rows)) {
          entry.append(element('b',row.name+' '+row.shift+' · '+postLabel(row.initial)+' '+row.note));
          for (const b of row.breaks) entry.append(element('p',(b.done?'✓ ':'○ ')+breakTime(b)+' · '+coverLabel(b)+' · '+postLabel(afterPost(row,b))+' '+b.note));
        }
        for (const stage of sheet.stages) entry.append(element('p',stage.time+' '+stage.name+' · '+
          Object.values(stage.items).map(v=>v.name+' '+postLabel(v.post)+' '+v.note).join('、')));
        for (const t of tasksFor(sheet)) entry.append(element('p',(t.cancel?'已取消 ':t.checked?'✓ ':'○ ')+timeLabel(t)+' '+taskTitle(t)+' '+t.note));
      };
      archived.append(entry);
    }
  }
  if (archived.childElementCount>1) root.append(archived);
}
function cleanup(past) {
  const {dlg,form,error}=editDialog('只清理過去配置');
  const options=new Map();
  for (const d of past) for (const [gid,sheet] of Object.entries(state.plans[d])) {
    options.set(gid,sheet.name+' · '+gid.slice(-6));
  }
  const group=picker([...options],options.keys().next().value,'cleanGroup');
  const first=inputField('date',past[0],'cleanFrom'), last=inputField('date',past.at(-1),'cleanTo');
  first.max=last.max=relativeDate(day.date,-1);
  const preview=element('div',undefined,'pending');
  const remove=element('button','確認清理','delete');
  remove.id='cleanApply';
  const dates=()=>past.filter(d=>d>=first.value && d<=last.value && d<day.date && sheetAt(state,d,group.value));
  function update() {
    const list=dates(), rows=list.map(d=>sheetAt(state,d,group.value));
    const count=rows.reduce((n,s)=>n+Object.keys(s.rows).length,0);
    preview.textContent='將移除 '+list.length+' 份配置、'+count+' 筆人員配置，含輪休、交接、階段及實際狀態。'+
      list.map((d,i)=>d+' '+rows[i].name).join('、');
    remove.disabled=!list.length || !first.value || !last.value || last.value>=day.date;
  }
  form.append(fieldLabel('組別',group),fieldLabel('開始日期',first),fieldLabel('結束日期',last),preview,
    element('p','無法復原，建議先下載完整備份。名單、月班表、崗位、範本、今日及未來配置保留。'),
    action('下載完整備份',()=>downloadBackup(error)),remove);
  form.onchange=update;update();
  form.onsubmit=e=>{
    e.preventDefault();
    const list=dates();
    if (checkDate() || !list.length || last.value>=day.date || !confirm('確定清理所選組別的 '+list.length+' 份歷史配置？不可復原。')) return;
    const next=cloneData(state);
    for (const date of list) {
      delete next.plans[date][group.value];
      if (!Object.keys(next.plans[date]).length) delete next.plans[date];
    }
    if (!commitWorkspace(next)) {error.textContent=byId('warning').textContent;return;}
    dlg.close();renderStorage();
    byId('backupStatus').textContent='已清理 '+list.length+' 份歷史配置。';
  };
}
