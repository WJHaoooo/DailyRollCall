'use strict';

let pendingOnly=false;
function inputField(type,value='',id='') {
  const node=element('input');
  node.type=type;
  if (type==='checkbox') node.checked=!!value;
  else node.value=value;
  if (id) node.id=id;
  return node;
}
function picker(options,value='',id='') {
  const select=element('select');
  if (id) select.id=id;
  for (const [key,name] of options) select.add(new Option(name,key));
  select.value=value;
  return select;
}
function editSheet(edit) {
  return changePlan((next,g)=>edit(ensureSheet(next,g),next,g));
}
function editDialog(title) {
  const dlg=byId('fieldDialog');
  dlg.replaceChildren();
  const h=element('h2',title);
  h.append(action('關閉',()=>dlg.close()));
  const form=element('form',undefined,'fieldForm');
  const error=element('p',undefined,'pending');
  error.setAttribute('role','alert');
  dlg.append(h,form,error);
  dlg.showModal();
  return {dlg,form,error};
}
function checkLabel(text,input) {
  const label=element('label',undefined,'tick');
  label.append(input,element('span',text));
  return label;
}
function postOptions(value) {
  return [['','未安排'],...(state.posts[state.active] ?? []).filter(v=>v.active || value===v.id)
    .map(v=>[v.id,v.name+(v.active?'':' · 已停用')])];
}
const postById=id=>personRef(state.posts[state.active]?.find(v=>v.id===id));
function taskForm(original) {
  const {dlg,form,error}=editDialog(original?'修正交接':'新增臨時任務');
  const scope=restScope, t=original ?? task('m'+newId(),'move',null,null,null,'');
  const manual=t.id[0]==='m', start=t.kind==='start';
  const index=planIndex();
  const options=[...index.values()].filter(p=>p.member).map(p=>[p.id,p.name+' · '+(p.shift?p.shift+'班':'未排班')]);
  function personField(ref,id) {
    const list=[['','未指定'],...options];
    if (ref && !list.some(([key])=>key===ref.id)) list.push([ref.id,ref.name+' · 原紀錄']);
    return picker(list,ref?.id,id);
  }
  const kind=picker([['move','直接調動'],['help','臨時支援'],['direct','現場修正']],t.kind,'jobKind');
  const actor=personField(t.actor,'jobActor'), target=personField(t.target,'jobTarget');
  const time=inputField('time',t.time,'jobTime'), actual=inputField('time',t.actual,'jobActual');
  const tomorrow=inputField('checkbox',t.tomorrow,'jobTomorrow');
  const post=picker(postOptions(t.post?.id),t.post?.id,'jobPost');
  const note=element('textarea');note.id='jobNote';note.value=t.note;
  const done=inputField('checkbox',t.checked,'jobDone');
  if (manual) form.append(fieldLabel('類型',kind));
  else form.append(element('p',taskTypes[t.kind]+' · '+taskTitle(t),'helper'));
  if (start) actor.add(new Option('無須接替','none'));
  if (start && !t.actor && findBreak(sheetAt(),t.id)?.b.cover==='none') actor.value='none';
  if (!manual && !t.checked && t.kind==='stage') time.disabled=true;
  if (!manual && !start) actor.disabled=true;
  form.append(fieldLabel(t.kind==='return'?'預計歸位（推算）':'預定時間',time),fieldLabel(start?'接替人員':'調動人員',actor));
  if (manual && t.kind!=='direct') form.append(fieldLabel('接替對象（選填）',target));
  const add=action('＋ 新增崗位',()=>{
    postDialog(null,(next,g,item)=>{
      post.add(new Option(item.name,item.id));post.value=item.id;
    });
  });
  form.append(fieldLabel('前往崗位',post),add,fieldLabel('備註',note));
  const fixed=inputField('checkbox',t.fixedTime);
  if (t.kind==='return') {
    form.append(checkLabel('固定此預計歸位時間，取消則依輪休推算',fixed));
    time.onchange=()=>{fixed.checked=true;};
  }
  if (!futurePlan()) form.append(fieldLabel('實際發生時間（可留空）',actual),checkLabel('發生在次日',tomorrow),checkLabel('已完成交接',done));
  if (!manual && !t.checked && t.kind==='stage') form.append(element('small','請從配置階段修改共同時間。'));
  if (t.checked) form.append(element('small','確認時間 '+new Date(t.checked).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})));
  const save=element('button','儲存','primary');
  save.id='jobSave';
  form.append(save);
  form.onsubmit=e=>{
    e.preventDefault();
    if (checkDate() || scope!==restScope || lockedPlan()) {dlg.close();return;}
    const who=actor.value==='none'?'':actor.value;
    const whom=manual?target.value:t.target?.id;
    const resolve=(key,ref)=>key===ref?.id?ref:personRef(index.get(key));
    if ((!start && !who) || (who && who===whom) ||
        (who && who!==t.actor?.id && !index.get(who)?.member) ||
        (whom && whom!==t.target?.id && !index.get(whom)?.member) ||
        (post.value && !postById(post.value))) {error.textContent='請選同組有效人員或崗位，不可自己接替自己。';return;}
    if (!validClock(time.value) || !validClock(actual.value)) {error.textContent='請核對時間。';return;}
    const job={...t,kind:manual?kind.value:t.kind,actor:resolve(who,t.actor),target:resolve(whom,t.target),
      post:post.value===t.post?.id?t.post:postById(post.value),time:time.value,fixedTime:fixed.checked,
      note:start && ['接替未安排','無須接替',''].includes(note.value)?(who?'':actor.value==='none'?'無須接替':'接替未安排'):note.value,
      actual:actual.value,tomorrow:!!actual.value && tomorrow.checked,
      checked:done.checked?t.checked ?? new Date().toISOString():null};
    if (editSheet(sheet=>{
      const link=findBreak(sheet,t.id);
      if (!t.checked && link) {
        const {row,b}=link;
        if (start) {
          b.start=job.time;
          b.cover=actor.value || null;
          b.coverName=job.actor?.name ?? '';
          row.initial=job.post;
        } else if (post.value!==(t.post?.id ?? '')) b.after=job.post;
      }
      if (!t.checked && t.kind==='stage') {
        const stage=sheet.stages.find(v=>v.id===t.id.slice(1,33));
        if (stage) stage.items[t.actor.id].post=job.post;
      }
      sheet.tasks[t.id]=job;
    })) dlg.close();
    else error.textContent=byId('warning').textContent;
  };
}
function markTask(t) {
  editSheet(sheet=>{
    sheet.tasks[t.id]={...t,checked:t.checked?null:new Date().toISOString()};
  });
}
function dueHint() {
  if (!ready || page!=='rest') return;
  const pending=tasksFor().filter(dueTask);
  const hint=byId('dueHint');
  hint.hidden=!pending.length || pastPlan();
  hint.textContent='待確認 '+pending.length+' 筆 · 歸位 '+pending.filter(t=>t.kind==='return').length+
    ' · 階段 '+pending.filter(t=>t.kind==='stage').length;
}
function renderJobs() {
  const root=byId('jobs'), index=planIndex(), all=tasksFor(), list=all.filter(t=>!t.cancel);
  const plans=new Map(tasksFor(sheetAt(),true).map(t=>[t.id,t]));
  const done=list.filter(t=>t.checked).length;
  const bar=element('div',undefined,'fieldBar');
  const filter=inputField('checkbox',pendingOnly,'onlyJobs');
  filter.onchange=()=>{pendingOnly=filter.checked;renderJobs();};
  bar.append(element('strong','已完成 '+done+' / '+list.length),checkLabel('只看未完成',filter));
  const add=action('＋ 臨時任務',()=>taskForm(),'primary');
  add.id='addJob';
  if (!lockedPlan()) bar.append(add);
  root.replaceChildren(bar);
  const now=element('div');
  let last='',part;
  for (const t of list) {
    if (pendingOnly && t.checked) continue;
    if (last!==timeLabel(t)) {
      last=timeLabel(t);
      part=element('section',undefined,'card jobGroup');
      part.append(element('h3',last));
      now.append(part);
    }
    const item=element('article',undefined,'job');
    item.dataset.task=t.id;
    const box=inputField('checkbox',t.checked);
    box.disabled=futurePlan() || lockedPlan();
    box.onchange=()=>markTask(t);
    const line=element('div',undefined,'fieldBar');
    line.append(checkLabel(taskTitle(t),box));
    if (!lockedPlan()) line.append(action('修改',()=>taskForm(t)));
    item.append(line);
    const stage=sheetAt().stages.find(v=>v.id===t.id.slice(1,33));
    const meta=[stage?.name || (t.kind==='start' && t.actor?'輪休接替':taskTypes[t.kind]),t.note,t.actual?'實際 '+actualLabel(t):'',t.checked?'已確認 '+clockAt(t.checked):''].filter(Boolean);
    if (t.kind==='return' && !t.fixedTime && t.time) {
      const source=sheetAt().tasks['b'+t.id.slice(1)];
      meta.push(source?.actual?'由實際開始時間推算':'由預定開始時間推算');
    }
    item.append(element('p',meta.join(' · '),'helper'));
    const notes = taskWarnings(t,list,index,plans);
    if (notes) item.append(element('p',notes,'pending'));
    if (t.checked && t.kind==='start' && t.actor) {
      const next=list.find(v=>!v.checked && v.actor?.id===t.actor.id && rank(v)>rank(t));
      item.append(element('small',next?'接下來 '+timeLabel(next)+' '+taskTitle(next):'支援後請核對是否返回原崗位','helper'));
    }
    if (!lockedPlan() && !t.checked) item.append(action('取消任務',()=>editSheet(s=>{s.tasks[t.id]={...t,cancel:true};}),'cancelJob'));
    part.append(item);
  }
  root.append(now);
  if (!now.childElementCount) root.append(element('p',pendingOnly?'沒有待處理任務':'設定輪休後會列出交接，也可直接新增。','helper'));
  const cancelled=all.filter(t=>t.cancel);
  if (cancelled.length) {
    const details=element('details');
    details.append(element('summary','已取消 '+cancelled.length+' 筆'));
    for (const t of cancelled) {
      const label=timeLabel(t)+' '+taskTitle(t);
      details.append(lockedPlan()?element('p',label):action('恢復 · '+label,()=>editSheet(s=>{s.tasks[t.id].cancel=false;})));
    }
    root.append(details);
  }
}

function setupJobs() {
  byId('dueHint').onclick=()=>byId('restViews').querySelector('[data-view=jobs]').click();
  function recalc() {
    if (document.hidden || !ready || page!=='rest' || checkDate()) return;
    dueHint();
    if (restView==='jobs' && !byId('fieldDialog').open) renderJobs();
  }
  document.addEventListener('visibilitychange',recalc);
  window.addEventListener('focus',recalc);
  setInterval(recalc,60000);
}
