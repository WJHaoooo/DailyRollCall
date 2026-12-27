'use strict';

function validStages(sheet,validPost) {
  const ids=new Set();
  for (const stage of sheet.stages) {
    if (!exactFields(stage,['id','time','name','items']) || !validId(stage.id) || ids.has(stage.id) ||
        !validTime(stage.time) || (stage.name!=='' && !validName(stage.name)) || !isRecord(stage.items)) return false;
    ids.add(stage.id);
    for (const [id,item] of Object.entries(stage.items)) {
      if (!validId(id) || !sheet.roster[id] || !exactFields(item,['name','post','note']) || !validName(item.name) ||
          !validPost(item.post) || typeof item.note!=='string') return false;
    }
  }
  return true;
}
const orderedStages=sheet=>[...(sheet?.stages ?? [])].sort((a,b)=>a.time.localeCompare(b.time));
const stageTitle=(stage,i)=>stage.time+' · '+(stage.name || '階段')+' #'+(i+1);
const stageKey=(stage,id)=>'s'+stage.id+id;
function stageForm(stage) {
  const {dlg,form,error}=editDialog(stage?'修改階段':'新增配置階段');
  const time=inputField('time',stage?.time ?? '','stageTime');
  const name=inputField('text',stage?.name ?? '','stageName');
  time.required=true;
  form.append(fieldLabel('配置時間',time),fieldLabel('名稱（選填）',name),element('button','儲存','primary'));
  form.onsubmit=e=>{
    e.preventDefault();
    if (!validTime(time.value)) {error.textContent='請選擇時間。';return;}
    if (editSheet(sheet=>{
      const target=stage?sheet.stages.find(s=>s.id===stage.id):{id:newId(),items:{}};
      Object.assign(target,{time:time.value,name:name.value.trim()});
      if (!stage) sheet.stages.push(target);
    })) dlg.close();
    else error.textContent=byId('warning').textContent;
  };
}
function stageEditor(stage,i,stages,sheet,index) {
  const card=element('section',undefined,'card stage');
  card.id='stage-'+stage.id;
  const jobs=tasksFor(sheet).filter(t=>t.id.startsWith('s'+stage.id) && !t.cancel && stage.items[t.actor.id]?.post);
  const headline=element('div',undefined,'fieldBar');
  headline.append(element('h3',stageTitle(stage,i)),element('b',jobs.filter(t=>t.checked).length+' / '+jobs.length+' 已確認'));
  card.append(headline);
  if (jobs.some(dueTask)) card.append(element('p','已到配置時間，等待確認','pending'));
  const update=cb=>editSheet((s,next,g)=>cb(s.stages.find(v=>v.id===stage.id),s,next,g));
  const controls=element('div',undefined,'fieldBar');
  if (!lockedPlan()) {
    controls.append(action('修改階段',()=>stageForm(stage)),action(i?'沿用上一階段':'沿用初始崗位',()=>update(target=>{
      for (const p of index.values()) {
        if (!p.shift || !p.member || target.items[p.id]?.post || sheet.tasks[stageKey(stage,p.id)]?.checked) continue;
        const src=i?stages[i-1].items[p.id]?.post:sheet.rows[p.id]?.initial;
        if (src) target.items[p.id]={name:p.name,post:cloneData(src),note:target.items[p.id]?.note ?? ''};
      }
    })));
    if (!futurePlan()) {
      const available=jobs.filter(t=>!t.checked && index.get(t.actor.id)?.shift && index.get(t.actor.id).member);
      const batch=action('整批確認',()=>editSheet(s=>{
        const now=new Date().toISOString();
        for (const t of available) s.tasks[t.id]={...t,checked:now};
      }),'primary');
      batch.disabled=!available.length;
      controls.append(batch);
    }
    card.append(controls);
  }
  for (const p of index.values()) {
    const value=stage.items[p.id], key=stageKey(stage,p.id), done=sheet.tasks[key]?.checked;
    if ((!p.shift || !p.member) && !value) continue;
    const line=element('div',undefined,'stageRow');
    const select=picker(postOptions(value?.post?.id),value?.post?.id);
    select.setAttribute('aria-label',p.name+' 階段崗位');
    const label=element('b',p.name+' · '+(p.member && p.shift?p.shift+'班':'請核對'));
    const change=(k,v)=>update(target=>{
      const item=target.items[p.id] ??= {name:p.name,post:null,note:''};
      item[k]=v;
    });
    select.disabled=lockedPlan() || !p.member;
    select.onchange=()=>change('post',postById(select.value));
    const box=inputField('checkbox',done);
    const currentJob=jobs.find(t=>t.id===key) ?? sheet.tasks[key];
    box.disabled=lockedPlan() || futurePlan() || !currentJob || currentJob.cancel || (!value?.post && !done);
    box.onchange=()=>markTask(currentJob);
    line.append(label,select);
    if (!futurePlan()) line.append(checkLabel('確認',box));
    const details=element('details');
    details.append(element('summary',value?.note || '個別備註'));
    const note=inputField('text',value?.note ?? '');
    note.className='fieldInput';note.disabled=lockedPlan();
    note.onchange=()=>change('note',note.value);
    details.append(note);
    if (done) details.append(element('p','已確認 '+postLabel(currentJob.post)+' · '+clockAt(done),'helper'));
    if (done && value?.post?.id!==currentJob.post?.id) label.append(element('small','計畫已改，原確認保留','pending'));
    if (currentJob?.cancel) label.append(element('small','交接已取消','pending'));
    if (currentJob && !lockedPlan()) details.append(action('修正交接',()=>taskForm(currentJob)));
    line.append(details);
    card.append(line);
  }
  if (!lockedPlan()) card.append(action('移除階段',()=>{
    if (!confirm('移除此階段與未執行配置？已確認的交接與實際紀錄會保留。')) return;
    editSheet(s=>{
      s.stages=s.stages.filter(v=>v.id!==stage.id);
      for (const t of Object.values(s.tasks)) if (t.id.startsWith('s'+stage.id) && !t.checked) delete s.tasks[t.id];
    });
  },'delete'));
  return card;
}
function renderStages(index) {
  const root=byId('stages'),sheet=sheetAt(), stages=orderedStages(sheet);
  root.replaceChildren();
  if (!lockedPlan()) {
    const add=action('＋ 新增配置階段',()=>stageForm(),'primary');
    add.id='addStage';
    root.append(add);
  }
  if (!stages.length) root.append(element('p','尚無階段。可依現場需要新增時間。','helper'));
  stages.forEach((stage,i)=>root.append(stageEditor(stage,i,stages,sheet,index)));
}

// 由已確認事件重播現況。補登時間優先，其次取原任務時序；未定時才取確認時刻排序。
function eventTime(t) {
  if (t.actual) return minutesOf(t.actual)+(t.tomorrow?1440:0);
  return t.time?rank(t):minutesOf(clockAt(t.checked));
}
function actualEvents(sheet=sheetAt()) {
  return Object.values(sheet?.tasks ?? {}).filter(t=>t.checked && !t.cancel)
    .sort((a,b)=>eventTime(a)-eventTime(b) || a.checked.localeCompare(b.checked));
}
function positions(sheet,planned=false) {
  const map=new Map();
  if (planned) {
    for (const [id,row] of Object.entries(sheet?.rows ?? {})) map.set(id,row.initial);
    const cutoff=futurePlan() || pastPlan()?1440:minutesOf(taipeiNow());
    for (const t of tasksFor(sheet,true)) {
      if (sheet.tasks[t.id]?.cancel || rank(t)>cutoff || t.kind==='direct') continue;
      if (t.kind==='start') map.set(t.target.id,'休息中');
      if (t.actor && (t.post || t.kind==='return')) map.set(t.actor.id,t.post);
    }
  } else {
    for (const t of actualEvents(sheet)) {
      if (t.kind==='start') map.set(t.target.id,'休息中');
      if (t.actor && (t.post || t.kind==='return' || t.kind==='direct')) map.set(t.actor.id,t.post);
    }
  }
  return map;
}
function positionText(value) {
  return value===undefined?'尚未確認崗位':value===null?'暫無崗位':value==='休息中'?value:value.name;
}
function quickPosition(p,row,value) {
  const title=value===undefined && row?.initial?'預計 '+row.initial.name+' · 尚未確認':'目前 · '+positionText(value);
  if (lockedPlan() || futurePlan() || !p.member) return element('p',title,'helper');
  return action(title,()=>{
    const {dlg,form,error}=editDialog(p.name+' · 實際崗位');
    const select=picker([['choose','請選擇'],['','暫無崗位'],...postOptions().slice(1)],'choose','directPost');
    const at=inputField('time',pastPlan()?'':taipeiNow(),'directTime');
    form.append(fieldLabel('調整到',select),fieldLabel('實際時間（選填）',at),
      element('small','只記錄這次變更，原定計畫保留。','helper'),element('button','確認變更','primary'));
    form.onsubmit=e=>{
      e.preventDefault();
      if (select.value==='choose' || select.value && !postById(select.value)) {error.textContent='請選擇崗位。';return;}
      const t=task('m'+newId(),'direct',personRef(p),null,postById(select.value),'');
      t.actual=at.value;t.checked=new Date().toISOString();
      if (editSheet(s=>{s.tasks[t.id]=t;})) dlg.close();
      else error.textContent=byId('warning').textContent;
    };
  },'currentPost');
}
function finishTogether(p,i) {
  return action('休完並歸位',()=>editSheet((s,next,g)=>{
    const b=planFor(next,g,p).breaks[i];
    b.done=true;
    b.completedAt ??= new Date().toISOString();
    const key='r'+b.id;
    const back=tasksFor(s).find(t=>t.id===key);
    s.tasks[key]={...back,cancel:false,checked:back.checked ?? new Date().toISOString()};
  }),'together');
}

let plannedBoard=false;
function renderBoard(index,rows) {
  const root=byId('board'), plan=plannedBoard || futurePlan();
  const select=picker([['actual','最後確認的實際配置'],['plan','預計配置（依排程）']],plan?'plan':'actual','boardMode');
  select.disabled=futurePlan();
  select.onchange=()=>{plannedBoard=select.value==='plan';renderRest();};
  root.replaceChildren(select);
  const map=positions(sheetAt(),plan);
  const sections=new Map();
  function section(id,name) {
    if (!sections.has(id)) {
      const panel=element('section',undefined,'postPanel');
      panel.append(element('h3',name));
      sections.set(id,panel);
    }
    return sections.get(id);
  }
  for (const v of state.posts[state.active] ?? []) if (v.active && !pastPlan()) section(v.id,v.name);
  for (const p of index.values()) {
    if (!p.member || !p.shift && !map.has(p.id)) continue;
    const value=map.get(p.id);
    const status=!plan && p.arrived===false?'尚未到班':positionText(value);
    const group=section(!plan && p.arrived===false?'absent':value?.id ?? status,status);
    const name=element('div',undefined,'boardPerson');
    name.append(element('b',p.name+' · '+(p.shift || '未排班')));
    if (!plan) name.append(quickPosition(p,rows[p.id],value));
    group.append(name);
  }
  for (const panel of sections.values()) {
    if (panel.children.length===1) panel.append(element('span','目前無人配置','helper'));
    root.append(panel);
  }
  const events=actualEvents();
  if (events.length && !plan) {
    const log=element('details');
    log.append(element('summary','實際紀錄 · '+events.length+' 筆'));
    for (const t of events) log.append(element('p',(t.actual?'實際 '+actualLabel(t):'確認 '+clockAt(t.checked))+' · '+taskTitle(t)));
    root.append(log);
  }
}
