'use strict';

let restView='overview', planMode='quick', shiftFilter='', opened=null, restScope='';
const postLabel=post=>post?.name ?? '—';
const afterPost=(row,b)=>b.after==='follow'?row.initial:b.after;
const coverLabel=b=>b.coverName || (b.cover==='none'?'無':'尚未安排');
const allDone=row=>row.breaks.every(b=>b.done);
const breakTime=b=>b.start?b.start+' – '+endTime(b.start):'—';

function action(label,fn,style='') {
  const button=element('button',label,style);
  button.type='button';
  button.onclick=()=>{if (!checkDate()) fn();};
  return button;
}

function restError(text) {
  const notice=byId('restNotice');
  notice.textContent=text;
  notice.scrollIntoView({block:'center'});
}

// 快速新增和選取共用一次寫入。切日或切組後不套用原編輯內容。
function changePlan(edit,refresh=true) {
  if (checkDate() || lockedPlan()) return false;
  const next=cloneData(state);
  const group=findGroup(next.active,next);
  edit(next,group);
  if (!commitWorkspace(next)) {
    const error=byId('warning').textContent;
    renderRest();
    restError(error);
    return false;
  }
  if (refresh) renderRest();
  return true;
}

function editRow(p,edit,refresh=true) {
  return changePlan((next,group)=>edit(planFor(next,group,p)),refresh);
}

function postDialog(post=null,assign=null) {
  const dialog=byId('postDialog'), input=byId('postName'), error=byId('postError');
  const date=day.date,gid=state.active;
  byId('postTitle').textContent=post?'修改崗位名稱':'新增崗位';
  input.value=post?.name ?? '';
  error.textContent='';
  byId('postCancel').onclick=()=>dialog.close();
  byId('postForm').onsubmit=e=>{
    e.preventDefault();
    if (checkDate() || date!==day.date || gid!==state.active) {
      dialog.close();
      restError('日期或組別已變更，請重新選擇。');
      return;
    }
    const name=input.value.trim();
    if (!validName(name)) { error.textContent='請輸入崗位名稱。'; return; }
    if (post?.active!==false && state.posts[gid]?.some(v=>v.active && v.id!==post?.id && v.name===name)) {
      error.textContent='本組已有同名使用中崗位。';
      return;
    }
    const ok=changePlan((next,g)=>{
      const list=next.posts[gid] ??= [];
      if (!post) {
        const item={id:newId(),name};
        list.push({...item,active:true});
        if (assign) assign(next,g,item);
        return;
      }
      list.find(v=>v.id===post.id).name=name;
      for (const [d,teams] of Object.entries(next.plans)) {
        if (d<date) continue;
        const sheet=teams[gid];
        for (const stage of sheet?.stages ?? []) for (const item of Object.values(stage.items)) {
          if (item.post?.id===post.id) item.post.name=name;
        }
        for (const t of Object.values(sheet?.tasks ?? {})) if (!t.checked && t.post?.id===post.id) t.post.name=name;
        for (const row of Object.values(teams[gid]?.rows ?? {})) {
          if (!allDone(row) && row.initial?.id===post.id) row.initial.name=name;
          for (const b of row.breaks) if (!b.done && b.after?.id===post.id) b.after.name=name;
        }
      }
    });
    if (ok) dialog.close();
    else error.textContent=byId('warning').textContent;
  };
  dialog.showModal();
  input.focus();
}

function renderPosts() {
  const list=state.posts[state.active] ?? [];
  const root=byId('posts');
  root.replaceChildren();
  if (!list.length) root.append(element('p','本組尚無崗位，也可以在配置時直接新增。','helper'));
  list.forEach((post,i)=>{
    const card=element('div',undefined,'postItem');
    card.append(element('b',post.name),element('small',post.active?'使用中':'已停用',post.active?'':'pending'));
    const controls=element('div',undefined,'postActions');
    for (const [text,step] of [['上移',-1],['下移',1]]) {
      const button=action(text,()=>changePlan(next=>{
        const copy=next.posts[next.active];
        copy.splice(i+step,0,copy.splice(i,1)[0]);
      }));
      button.disabled=!list[i+step];
      controls.append(button);
    }
    controls.append(action('改名',()=>postDialog(post)),action(post.active?'停用':'啟用',()=>{
      if (!post.active && list.some(v=>v.active && v.name===post.name)) return restError('本組已有同名崗位，請先改名。');
      changePlan(next=>{next.posts[next.active][i].active=!post.active;});
    }));
    card.append(controls);
    root.append(card);
  });
}

function postSelect(p,row,field,i) {
  const select=element('select'), after=field==='after';
  const value=after?row.breaks[i].after:row.initial;
  if (after) select.add(new Option('返回初始崗位 · '+postLabel(row.initial),'follow'));
  select.add(new Option('未安排',''));
  const list=state.posts[state.active] ?? [];
  for (const post of list) {
    if (post.active || post.id===value?.id) {
      const title=value?.id===post.id && value.name!==post.name?value.name+'（現名 '+post.name+'）':post.name;
      const option=new Option(title+(post.active?'':'（已停用）'),post.id);
      option.disabled=!post.active;
      select.add(option);
    }
  }
  select.add(new Option('＋ 新增崗位','add'));
  const currentValue=value==='follow'?'follow':value?.id ?? '';
  select.value=currentValue;
  const set=(target,v)=>{if (after) target.breaks[i].after=v; else target.initial=v;};
  select.onchange=()=>{
    if (checkDate()) return;
    const id=select.value;
    if (id ==='add') {
      select.value=currentValue;
      postDialog(null,(next,g,item)=>set(planFor(next,g,p),item));
      return;
    }
    const item=list.find(v=>v.active && v.id===id);
    if (id && !item && !(after && id==='follow')) {select.value=currentValue;return;}
    editRow(p,target=>set(target,item?{id,name:item.name}:id || null));
  };
  return select;
}

function coverSelect(p,b,i,index) {
  const select=element('select',undefined,'coverChoice');
  select.add(new Option('尚未安排',''));
  select.add(new Option('無須接替','none'));
  for (const shift of ['A','B',undefined]) {
    const section=element('optgroup');
    section.label=shift?shift+' 班':'臨時支援 · 未排班';
    for (const person of index.values()) {
      if (!person.member) continue;
      const v=index.get(person.id);
      if (v.id===p.id || v.shift!==shift) continue;
      const title=b.cover===v.id && b.coverName!==v.name?b.coverName+'（現名 '+v.name+'）':v.name;
      section.append(new Option(title+' · '+(shift?shift+'班 '+(futurePlan() || v.arrived===null?'':v.arrived?'已到班':'尚未到班'):'未排班'),v.id));
    }
    if (section.childElementCount) select.append(section);
  }
  const former=!b.cover && b.coverName;
  if (former) {
    const option=new Option(former+' · 已離組','former');
    option.disabled=true;
    select.add(option);
  }
  select.value=former?'former':b.cover ?? '';
  select.setAttribute('aria-label',p.name+' 接替人員');
  select.onchange=()=>{
    if (checkDate()) return;
    const id=select.value, other=index.get(id);
    if (id && id!=='none' && (!other?.member || other.id===p.id || other.group!==state.active)) {
      renderRest();
      restError('請選同組其他人員。');
      return;
    }
    editRow(p,target=>Object.assign(target.breaks[i],{cover:id || null,coverName:other?.name ?? ''}));
  };
  return select;
}

function reminders(p,b,index,rows) {
  const notes=[];
  if (!b.cover && b.coverName) notes.push('原接替者已離組');
  const v=index.get(b.cover);
  if (!v) return notes.join(' · ');
  if (!v.shift) notes.push('接替者未排班');
  else if (!v.arrived) notes.push('接替者尚未到班');
  const overlaps=other=>other.id!==b.id && !other.done &&
    (!b.start || !other.start || Math.abs(minutesOf(other.start)-minutesOf(b.start))<60);
  if (!b.done) {
    if (rows[v.id]?.breaks.some(other=>other.start && overlaps(other))) notes.push('接替者可能正在休息');
    if (Object.entries(rows).some(([id,row])=>index.get(id)?.group===p.group && index.get(id).shift &&
        row.breaks.some(other=>other.cover===v.id && overlaps(other)))) notes.push('接替可能重疊');
  }
  return notes.join(' · ');
}

function timeField(p,b,i) {
  const root=element('div',undefined,'timeField');
  const input=element('input'), hint=element('small',breakTime(b),'helper');
  input.type='time';
  input.value=b.start;
  input.setAttribute('aria-label',p.name+' 輪休時間');
  input.onchange=()=>{
    if (checkDate()) return;
    const start=input.value;
    if (!input.validity.valid || (start && !validTime(start))) {
      hint.textContent='請完成有效時間，尚未保存。';
      return;
    }
    if (editRow(p,r=>{r.breaks[i].start=start;},false)) {
      hint.textContent=breakTime({start});
      const rows=(sheetAt()?.rows ?? {});
      document.querySelectorAll('.breakHint').forEach((n,j)=>{
        n.textContent=reminders(p,rows[p.id].breaks[j],indexPeople(state),rows);
      });
    }
  };
  input.onblur=()=>{if (input.isConnected && !input.validity.valid) renderRest();};
  root.append(input,action('清除',()=>editRow(p,r=>{r.breaks[i].start='';})),hint);
  return root;
}

function noteField(p,row,i) {
  const input=element('textarea');
  input.rows=2;
  input.value=i===undefined?row.note:row.breaks[i].note;
  input.placeholder=i===undefined?'選填，例如臨時支援':'選填';
  // 中文組字完成後或離開欄位時保存，避免尚未送出就切到背景。
  let timer;
  function flush() {
    clearTimeout(timer);
    if (!input.isConnected || input.value===input.defaultValue) return;
    if (editRow(p,r=>{(i===undefined?r:r.breaks[i]).note=input.value;},false)) input.defaultValue=input.value;
  }
  input.defaultValue=input.value;
  input.oninput=e=>{
    clearTimeout(timer);
    if (!e.isComposing) timer=setTimeout(flush,350);
  };
  input.onchange=flush;
  input.addEventListener('save-note',flush);
  return input;
}

function fieldLabel(label,node) {
  const root=element('label',undefined,'planField');
  root.append(element('span',label),node);
  return root;
}

function completion(p,b,i,label) {
  const node=element('label',undefined,'completion');
  const box=element('input');
  box.type='checkbox';
  box.checked=b.done;
  box.setAttribute('aria-label',p.name+' 第'+(i+1)+'次休息完成');
  box.onchange=()=>editRow(p,row=>{
    const target=row.breaks[i];
    target.done=box.checked;
    target.completedAt=box.checked?new Date().toISOString():null;
  });
  node.append(box,element('span',label));
  return node;
}
function editor(p,row,index) {
  const root=element('div',undefined,'planEditor');
  root.append(fieldLabel('初始崗位',postSelect(p,row,'initial',0)),fieldLabel('員工備註',noteField(p,row)));
  row.breaks.forEach((b,i)=>{
    const block=element('section',undefined,'breakEdit');
    if (row.breaks.length>1) block.append(completion(p,b,i,'第 '+(i+1)+' 次完成'));
    block.append(fieldLabel('輪休時間 · 60 分鐘，請核對下班時間',timeField(p,b,i)),
      fieldLabel('接替人員',coverSelect(p,b,i,index)),
      fieldLabel('休後崗位',postSelect(p,row,'after',i)),fieldLabel('休息備註',noteField(p,row,i)));
    block.append(element('small',reminders(p,b,index,(sheetAt()?.rows ?? {})),'pending breakHint'));
    if (!futurePlan() && !lockedPlan()) block.append(finishTogether(p,i));
    if (i) block.append(action('移除此輪休',()=>{
      if (confirm('移除「'+p.name+'」第 '+(i+1)+' 次輪休？含本次備註與完成狀態，無法復原。')) {
        editRow(p,r=>r.breaks.splice(i,1));
      }
    },'delete'));
    root.append(block);
  });
  root.append(action('＋ 新增輪休',()=>editRow(p,r=>r.breaks.push(newBreak()))),
    action('收合設定',()=>{opened=null;renderRest();byId('row-'+p.id)?.scrollIntoView({block:'center'});},'primary'));
  return root;
}

function quickRow(p,row,index) {
  const root=element('div',undefined,'quickRow');
  const field=byId('quickField').value, b=row.breaks[0];
  const title=element('b',p.name);
  title.append(element('small',p.shift+'班'+(futurePlan() || p.arrived!==false?'':' · 未到'),'helper'));
  const input=field==='cover'?coverSelect(p,b,0,index):field==='start'?timeField(p,b,0):postSelect(p,row,field,0);
  if (input.tagName==='SELECT') input.setAttribute('aria-label',p.name+' '+byId('quickField').selectedOptions[0].text);
  root.append(title,input);
  if (field==='cover') root.append(element('small',reminders(p,b,index,(sheetAt()?.rows ?? {})),'pending'));
  return root;
}

function restRow(p,row,index,actual) {
  const root=element('article',undefined,'restRow');
  root.id='row-'+p.id;
  const multi=row.breaks.length>1, open=opened===p.id;
  const head=element('div',undefined,'restName');
  head.append(multi?element('b',p.name):completion(p,row.breaks[0],0,p.name),element('small',p.shift+'班','shiftTag'));
  const edit=action(open?'收合':lockedPlan()?'詳情':'編輯',()=>{
    opened=open?null:p.id;
    renderRest();
    if (!open) byId(root.id)?.scrollIntoView({block:'start'});
  });
  edit.setAttribute('aria-expanded',String(open));
  head.append(edit);
  root.append(head);
  if (!futurePlan()) root.append(quickPosition(p,row,actual.get(p.id)));
  if (!futurePlan() && p.arrived!==null && !p.arrived) root.append(element('small','尚未到班 · 不計入進度'+(actual.has(p.id)?'，請核對崗位':''),'pending'));
  if (multi) root.append(element('b',row.breaks.filter(b=>b.done).length+'/'+row.breaks.length+' 次完成','multiCount'));
  if (open) root.append(editor(p,row,index));
  else {
    if (row.initial) root.append(element('p','初始 · '+row.initial.name,'initialPost'));
    if (row.note) root.append(element('p',row.note,'planNote'));
  }
  row.breaks.forEach((b,i)=>{
    if (!open) {
      const info=element('div',undefined,'breakInfo');
      if (multi) info.append(completion(p,b,i,'第 '+(i+1)+' 次'));
      if (b.start) info.append(element('b',breakTime(b)));
      if (multi) info.append(element('span','接替 · '+coverLabel(b)));
      else info.append(fieldLabel('接替',coverSelect(p,b,i,index)));
      if (afterPost(row,b) || b.after===null) info.append(element('span','休後 · '+(afterPost(row,b)?.name ?? '未安排')));
      if (b.note) info.append(element('p',b.note,'planNote'));
      root.append(info);
    }
    const note=reminders(p,b,index,(sheetAt()?.rows ?? {}));
    if (note && !open) root.append(element('small',(multi?'第'+(i+1)+'次 · ':'')+note,'pending'));
  });
  return root;
}

function renderTable(items) {
  const table=element('table'), head=table.createTHead().insertRow(), body=table.createTBody();
  const stages=orderedStages(sheetAt());
  table.style.width=(650+stages.length*132)+'px';
  for (const col of ['人員／班別','初始崗位','輪休','接替人員','休後崗位',...stages.map(stageTitle)]) head.append(element('th',col));
  for (const {p,row} of items) {
    row.breaks.forEach((b,i)=>{
      const tr=body.insertRow();
      const name=element('th',p.name);
      name.scope='row';
      const link=action(p.name,()=>{
        restView='overview';opened=p.id;byId('unfinished').checked=false;
        renderRest();byId('row-'+p.id)?.scrollIntoView({block:'start'});
      });
      name.replaceChildren(link);
      name.append(element('small',p.shift+'班'+(futurePlan() || p.arrived!==false?'':' · 未到')));
      tr.append(name);
      tr.insertCell().textContent=postLabel(row.initial);
      const slot=tr.insertCell();
      slot.append(element('b',(b.done?'✓ 已休':'未休')+(row.breaks.length>1?' '+(i+1)+'/'+row.breaks.length:'')),
        element('small',breakTime(b)));
      tr.insertCell().textContent=b.cover || b.coverName?coverLabel(b):'—';
      tr.insertCell().textContent=postLabel(afterPost(row,b));
      for (const stage of stages) {
        const item=stage.items[p.id];
        tr.insertCell().textContent=(sheetAt().tasks[stageKey(stage,p.id)]?.checked?'✓ ':'')+postLabel(item?.post);
      }
    });
  }
  byId('planTable').replaceChildren(table);
}

function reportLine(p,row) {
  const detail=b=>coverLabel(b)+(b.coverName?'接替':'');
  const mark=b=>b.done?'✓ ':'✗ ';
  const b=row.breaks[0];
  if (row.breaks.length===1) return mark(b)+p.name+'－'+(b.done?detail(b):'尚未休息'+(b.coverName?' · '+detail(b):''));
  return p.name+' '+row.breaks.filter(v=>v.done).length+'/'+row.breaks.length+' 次完成\n'+
    row.breaks.map((v,i)=>mark(v)+'第'+(i+1)+'次 '+(v.start?v.start+' ':'')+detail(v)).join('\n');
}

function renderExcluded(index,rows) {
  const excluded=byId('excluded');
  excluded.replaceChildren();
  for (const [id,row] of Object.entries(rows)) {
    const p=index.get(id), here=p?.group===state.active;
    if (here && p.member && p.shift) continue;
    const details=element('details');
    details.append(element('summary',row.name+' · '+(here && p.member?'已取消排班':'已離組')+'，保留配置，不計入進度'),
      element('p','原班別 '+(row.shift || '—')+' · 初始 '+postLabel(row.initial)+' '+row.note));
    for (const b of row.breaks) details.append(element('p',(b.done?'已休':'未休')+' · '+breakTime(b)+
      ' · 接替 '+coverLabel(b)+' · 休後 '+postLabel(afterPost(row,b))+' '+b.note));
    if (!selectedDay) details.append(action('清除此人今日配置',()=>{
      if (confirm('清除「'+row.name+'」在本組今天的崗位與全部輪休？無法復原。')) {
        changePlan(next=>{delete rowsFor(next)[id];});
      }
    },'delete'));
    excluded.append(details);
  }
}

function pressed(id,key,value) {
  for (const btn of byId(id).children) btn.setAttribute('aria-pressed',String(btn.dataset[key]===value));
}

function renderRest() {
  const group=current(), index=planIndex(), rows=sheetAt()?.rows ?? {};
  const scope=planDate()+'/'+state.active;
  if (scope!==restScope) {
    unlocked=false;
    restScope=scope;
    opened=null;
    shiftFilter='';
    byId('unfinished').checked=false;
  }
  const overview=restView==='overview', posts=restView==='posts', table=restView==='plan' && planMode==='table';
  byId('restDate').textContent=dateText(planDate(),true)+(pastPlan()?' · 歷史':futurePlan()?' · 預排':' · 今日');
  dateControls(group,index);
  byId('reports').hidden=!group || (pastPlan() && !sheetAt());
  byId('reports').onclick=()=>{if(!checkDate()) reportDialog();};
  byId('restHeading').textContent=group ? (sheetAt()?.name ?? group.name)+'｜休息管理' : '尚未建立組別';
  byId('restNotice').textContent=byId('restMessage').textContent='';
  pressed('restViews','view',restView);
  pressed('planModes','mode',planMode);
  pressed('shiftFilter','shift',shiftFilter);
  byId('restViews').hidden=!group;
  byId('restStats').hidden=!group || !overview || futurePlan() || (pastPlan() && (!sheetAt() || [...index.values()].some(p=>p.arrived===null)));
  byId('restFilters').hidden=!group || posts;
  byId('leftOnly').hidden=!overview;
  byId('planModes').hidden=!group || restView!=='plan';
  byId('quickField').hidden=!group || restView!=='plan' || table;
  byId('postManager').hidden=!group || !posts || pastPlan();
  byId('restLists').hidden=posts || table || !group;
  byId('planTable').hidden=!group || !table;
  byId('restOutput').hidden=byId('excluded').hidden=!group || !overview;
  byId('templateHub').hidden=restView!=='plan' || !group || lockedPlan();
  if (!byId('templateHub').hidden) renderTemplates();
  const stages=restView==='plan' && planMode==='stages' && !!group;
  byId('stages').hidden=!stages;
  byId('board').hidden=!posts || !group;
  const jobs=restView==='jobs' && !!group;
  byId('jobs').hidden=!jobs;
  dueHint();
  if (jobs || stages) {
    byId('restFilters').hidden=byId('restLists').hidden=byId('restStart').hidden=true;
    byId('restTip').textContent='';
    if (jobs) renderJobs();else renderStages(index);
    return;
  }
  const start=byId('restStart');
  start.hidden=!!group;
  start.textContent='建立組別';
  start.onclick=()=>byId('teams').click();
  const tip=byId('restTip');
  tip.textContent='';
  if (posts || table || !group) {
    byId('restA').replaceChildren();
    byId('restB').replaceChildren();
  }
  if (!group) {tip.textContent='請先建立組別，或在管理頁匯入月班表。';return;}
  if (posts) {renderBoard(index,rows);renderPosts();return;}
  const lines=[dateText(planDate()).split('（')[0]+' '+(sheetAt()?.name ?? group.name)+'休息回報'];
  const missing=[], visible=[],actual=positions(sheetAt());
  let done=0,present=0;
  for (const shift of ['A','B']) {
    const list=[...index.values()].filter(p=>p.member && p.shift===shift)
      .map(p=>({p,row:rows[p.id] ?? blankPlan(p)}));
    const arrived=list.filter(({p})=>p.arrived);
    const count=arrived.filter(({row})=>allDone(row)).length;
    const progress=count+'/'+arrived.length;
    done+=count;
    present+=arrived.length;
    byId('restCount'+shift).textContent=futurePlan() || list.some(v=>v.p.arrived===null)?list.length+' 人':progress;
    lines.push('',shift+'班（'+progress+'）');
    for (const {p,row} of list) {
      if (!p.arrived) missing.push(p.name+(row.breaks.some(b=>b.done || b.coverName)?' · 補登 '+reportLine(p,row):''));
      else lines.push(reportLine(p,row));
    }
    const container=byId('rest'+shift);
    const filtered=list.filter(({row})=>!overview || !byId('unfinished').checked || !allDone(row));
    container.parentElement.hidden=!!shiftFilter && shiftFilter!==shift;
    if (container.parentElement.hidden) {container.replaceChildren();continue;}
    visible.push(...filtered);
    if (!table) container.replaceChildren(...(filtered.length?filtered.map(({p,row})=>
      overview?restRow(p,row,index,actual):quickRow(p,row,index)):[element('p',list.length?'本班皆已休完':'尚無排班人員','none')]));
  }
  if (table) renderTable(visible);
  if (overview) renderExcluded(index,rows);
  else byId('excluded').replaceChildren();
  refreshProtection();
  byId('restDone').textContent=done+' / '+present;
  byId('restProgress').max=present || 1;
  byId('restProgress').value=done;
  byId('restLeft').textContent=present-done;
  byId('restAbsent').textContent=missing.length;
  if (!present && !missing.length && !selectedDay) {
    tip.textContent='今日尚無排班，可匯入月班表或手動安排。';
    start.hidden=false;
    start.textContent=people.length?'前往今日排班':'新增人員';
    start.onclick=()=>{if (!people.length) byId('manage').click(); else {byId('today').click();go('adjustPage');}};
  } else if (!overview) {
    tip.textContent=table?'左右滑動查看各次輪休。':byId('quickField').value==='start'?
      '每次預計 60 分鐘，請核對下班時間。只改第一筆。':'自動保存第一筆輪休，更多設定請到總覽編輯。';
  }
  lines.push('','尚未到班',...(missing.length?missing:['無']),'','休息進度：'+done+'/'+present);
  byId('restOutput').hidden=!overview || byId('restStats').hidden;
  byId('restReport').value=lines.join('\n');
  byId('copyRest').textContent='複製'+group.name+'休息回報';
}

function setupRest() {
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) document.querySelectorAll('.planEditor textarea').forEach(n=>n.dispatchEvent(new Event('save-note')));
  });
  for (const root of ['restViews','planModes','shiftFilter']) {
    for (const btn of byId(root).children) btn.onclick=()=>{
      if (checkDate()) return;
      if (root==='restViews') restView = btn.dataset.view;
      if (root==='planModes') planMode=btn.dataset.mode;
      if (root==='shiftFilter') shiftFilter=btn.dataset.shift;
      opened=null;
      renderRest();
    };
  }
  byId('addPost').onclick=()=>{if (!checkDate()) postDialog();};
  byId('unfinished').onchange=byId('quickField').onchange=()=>{if (!checkDate()) renderRest();};
  byId('copyRest').onclick=async ()=>{
    if (checkDate()) return;
    const area=byId('restReport'), text=area.value;
    try {
      await navigator.clipboard.writeText(text);
      if (area.value===text) byId('restMessage').textContent='已複製休息回報';
    } catch {
      area.closest('details').open=true;
      area.focus(); area.select(); area.setSelectionRange(0,text.length);
      byId('restMessage').textContent='請手動複製已選取的休息回報。';
    }
  };
}
