'use strict';

function validTemplates(data) {
  if (!isRecord(data.templates) || !isRecord(data.posts)) return false;
  const ids=new Set();
  for (const [gid,list] of Object.entries(data.templates)) {
    if (!validId(gid) || !Array.isArray(list) || !Array.isArray(data.posts[gid] ?? []) || !Array.isArray(data.groups) || !findGroup(gid,data)) return false;
    const post=id=>id===null || validId(id) && data.posts[gid]?.some(p=>p?.id===id);
    for (const v of list) {
      if (!exactFields(v,['id','name','slots','stages']) || !validId(v.id) || ids.has(v.id) || !validName(v.name) ||
          !isRecord(v.slots) || !Array.isArray(v.stages)) return false;
      ids.add(v.id);
      for (const [key,s] of Object.entries(v.slots)) {
        if (!/^[AB]-\d+$/.test(key) || !exactFields(s,['prefer','post','note','breaks']) ||
            s.prefer!==null && !validId(s.prefer) || !post(s.post) || typeof s.note!=='string' ||
            !Array.isArray(s.breaks) || !s.breaks.length) return false;
        for (const b of s.breaks) {
          if (!exactFields(b,['start','cover','after','note']) || !validClock(b.start) || typeof b.note!=='string' ||
              b.after!=='follow' && !post(b.after) ||
              b.cover!==null && b.cover!=='none' && (typeof b.cover!=='string' || b.cover===key || !Object.hasOwn(v.slots,b.cover))) return false;
        }
      }
      for (const stage of v.stages) {
        if (!exactFields(stage,['time','name','items']) || !validTime(stage.time) ||
            typeof stage.name!=='string' || !isRecord(stage.items) || !Object.entries(stage.items).every(([key,vv])=>
              Object.hasOwn(v.slots,key) && exactFields(vv,['post','note']) && post(vv.post) && typeof vv.note==='string')) return false;
      }
    }
  }
  return true;
}

// 範本完全分離實際紀錄。以位置互相參照，不把第一天的接替者 ID 帶入下次。
function asTemplate(sheet,index,preferred=false) {
  const slots={}, keys=new Map(), count={A:0,B:0};
  for (const p of index.values()) {
    if (!p.shift || !p.member) continue;
    keys.set(p.id,p.shift+'-'+String(++count[p.shift]).padStart(2,'0'));
  }
  for (const [id,key] of keys) {
    const row=sheet?.rows[id] ?? blankPlan(index.get(id));
    slots[key]={prefer:preferred?id:null,post:row.initial?.id ?? null,note:row.note,
      breaks:row.breaks.map(b=>({start:b.start,cover:b.cover==='none'?'none':keys.get(b.cover) ?? null,
        after:b.after==='follow'?'follow':b.after?.id ?? null,note:b.note}))};
  }
  const stages=orderedStages(sheet).map(stage=>{
    const items={};
    for (const [id,item] of Object.entries(stage.items)) {
      if (keys.has(id)) items[keys.get(id)]={post:item.post?.id ?? null,note:item.note};
    }
    return {time:stage.time,name:stage.name,items};
  });
  return {id:newId(),name:'',slots,stages};
}

function templateEditor(source,blank=false) {
  const {dlg,form,error}=editDialog(source?'修改範本':'新增配置範本');
  const model=source?cloneData(source):asTemplate(blank?null:sheetAt(),planIndex());
  const name=inputField('text',model.name,'templateName');
  name.placeholder='範本名稱';
  form.append(fieldLabel('名稱',name));
  function slots() {
    const keys=Object.keys(model.slots);
    const cards=element('div');
    for (const key of keys) {
      const item=model.slots[key];
      const part=element('details',undefined,'templateSlot');
      part.append(element('summary',key+' · '+postLabel(postById(item.post))));
      const prefer=picker([['','依班別配對'],...people.map(p=>[p.id,p.name])],item.prefer ?? '');
      if (item.prefer && !people.some(p=>p.id===item.prefer)) {
        prefer.add(new Option('原優先員工已離組',item.prefer));prefer.value=item.prefer;
      }
      prefer.onchange=()=>{item.prefer=prefer.value || null;};
      const post=picker(postOptions(item.post),item.post ?? '');
      post.onchange=()=>{item.post=post.value || null;};
      const note=inputField('text',item.note);
      note.oninput=()=>{item.note=note.value;};
      part.append(fieldLabel('優先員工',prefer),fieldLabel('初始崗位',post),fieldLabel('員工備註',note));
      item.breaks.forEach((b,i)=>{
        const start=inputField('time',b.start);
        start.onchange=()=>{b.start=start.value;};
        const cover=picker([['','未安排'],['none','無須接替'],...keys.filter(k=>k!==key).map(k=>[k,k])],b.cover ?? '');
        cover.onchange=()=>{b.cover=cover.value || null;};
        const after=picker([['follow','返回初始'],...postOptions(b.after)],b.after ?? '');
        after.onchange=()=>{b.after=after.value || null;};
        const memo=inputField('text',b.note);memo.oninput=()=>{b.note=memo.value;};
        part.append(fieldLabel('輪休 '+(i+1),start),fieldLabel('接替位置',cover),fieldLabel('休後崗位',after),fieldLabel('輪休備註',memo));
      });
      model.stages.forEach(stage=>{
        const value=stage.items[key]?.post;
        const select=picker(postOptions(value),value ?? '');
        select.onchange=()=>{stage.items[key]={post:select.value || null,note:stage.items[key]?.note ?? ''};};
        part.append(fieldLabel(stage.time+' '+stage.name,select));
      });
      cards.append(part);
    }
    return cards;
  }
  let list=slots();
  form.append(list);
  for (const shift of ['A','B']) form.append(action('＋ '+shift+' 班位置',()=>{
    const n=Object.keys(model.slots).filter(k=>k.startsWith(shift)).length+1;
    model.slots[shift+'-'+String(n).padStart(2,'0')]={prefer:null,post:null,note:'',breaks:[{start:'',cover:null,after:'follow',note:''}]};
    const next=slots();list.replaceWith(next);list=next;
  }));
  const save=element('button','儲存範本','primary');save.id='saveTemplate';
  form.append(save);
  form.onsubmit=e=>{
    e.preventDefault();
    model.name=name.value.trim();
    if (!validName(model.name) || !Object.keys(model.slots).length) {error.textContent='請填寫名稱及至少一個配置位置。';return;}
    if (changePlan((next,g)=>{
      const list=next.templates[g.id] ??= [];
      if (source) list[list.findIndex(v=>v.id===source.id)]=model;
      else list.push(model);
    })) dlg.close();
    else error.textContent=byId('warning').textContent;
  };
}

function templatePreview(model,previous=false) {
  const {dlg,form,error}=editDialog(previous?'複製前一天':'範本差異預覽');
  const members=planPeople().filter(p=>p.member && p.shift), keys=Object.keys(model.slots);
  const mode=picker([['fill','補齊空缺'],['replace','覆寫未執行計畫']],'fill','applyMode');
  const matches={},used=new Set();
  const warnings=[];
  if (previous) {
    const old=sheetAt(state,relativeDate(planDate(),-1));
    const saved=Object.values(old?.rows ?? {});
    for (const row of saved) {
      for (const b of row.breaks) if (b.coverName && !old.roster[b.cover]?.shift) {
        warnings.push(row.name+' 的原接替人員 '+b.coverName+' 無法對應，請核對。');
      }
    }
  }
  form.append(fieldLabel('套用方式',mode),element('small','保留已完成輪休、交接及現場確認。未指派的位置會跳過。'));
  for (const key of keys) {
    const wanted=model.slots[key].prefer;
    if (!wanted) continue;
    const who=members.find(p=>p.id===wanted && (previous || p.shift===key[0]) && !used.has(p.id));
    if (who) {matches[key]=who.id;used.add(who.id);}
    else warnings.push(key+' 原員工缺席、已離組或班別不符');
  }
  const selectors={};
  for (const key of keys) {
    const pool=members.filter(p=>p.shift===key[0] || p.id===matches[key]);
    const id=matches[key] || (model.slots[key].prefer?'':pool.find(p=>!used.has(p.id))?.id ?? '');
    used.add(id);
    selectors[key]=picker([['','空缺'],...pool.map(p=>[p.id,p.name+' · '+p.shift+'班'])],id);
    form.append(fieldLabel(key,selectors[key]));
  }
  const preview=element('div',undefined,'diffPreview');
  const apply=element('button','確認套用','primary');apply.id='applyPlan';
  form.append(preview,apply);
  let candidate;
  function compare() {
    const assigned=new Set(), map={}, lines=[...warnings];
    const next=cloneData(state), sheet=ensureSheet(next,current());
    const replace=mode.value==='replace', posts=state.posts[state.active] ?? [];
    let invalid=false;
    for (const key of keys) {
      const id=selectors[key].value;
      if (!id) {lines.push(key+' 空缺');continue;}
      if (assigned.has(id)) {invalid=true;lines.push('同一人重複指派，請重新對應。');}
      const person=members.find(p=>p.id===id);
      if (!person) {invalid=true;continue;}
      map[key]=person;
      assigned.add(id);
    }
    const post=id=>{
      if (!id) return null;
      const item=posts.find(v=>v.id===id);
      if (!item?.active) {lines.push('跳過已停用或缺少的崗位 '+(item?.name ?? ''));return null;}
      return personRef(item);
    };
    const snapshot=r=>[postLabel(r.initial),r.note,...r.breaks.map(b=>
      [b.start || '—',coverLabel(b),postLabel(afterPost(r,b)),b.note].filter(Boolean).join(' / '))].filter(Boolean).join(' · ');
    for (const [key,p] of Object.entries(map)) {
      const slot=model.slots[key], row=planFor(next,current(),p), before=snapshot(row);
      const protectedBreak=b=>b.done || ['b','r'].some(k=>{
        const t=sheet.tasks[k+b.id];return t && (t.checked || t.actual || t.cancel);
      });
      const protectedRow=row.breaks.some(protectedBreak);
      if (!protectedRow) {
        const initial=post(slot.post);
        if ((replace || !row.initial) && (!slot.post || initial)) row.initial=initial;
        if (replace || !row.note) row.note=slot.note;
      }
      slot.breaks.forEach((source,i)=>{
        const b=row.breaks[i] ??= newBreak();
        if (protectedBreak(b)) return;
        if (replace || !b.start) b.start=source.start;
        if (replace || !b.note) b.note=source.note;
        if (replace || b.after==='follow') {
          const after=source.after==='follow'?'follow':post(source.after);
          if (!source.after || after) b.after=after;
        }
        if (replace || (!b.cover && !b.coverName)) {
          const who=map[source.cover];
          if (source.cover && source.cover!=='none' && !who) lines.push(key+' 接替位置無人對應');
          else {b.cover=source.cover==='none'?'none':who?.id ?? null;b.coverName=who?.name ?? '';}
        }
      });
      lines.push(key+' '+p.name+(protectedRow?'（保留已執行）':'')+'\n'+before+' → '+snapshot(row));
    }
    for (const p of members) if (!assigned.has(p.id)) lines.push(p.name+' 未對應，保留原安排');
    const handled=new Set();
    for (const source of model.stages) {
      let stage=sheet.stages.find(v=>v.time===source.time && v.name===source.name && !handled.has(v.id));
      if (!stage) {
        stage={id:newId(),time:source.time,name:source.name,items:{}};
        sheet.stages.push(stage);
      }
      handled.add(stage.id);
      const changes=[];
      for (const [key,item] of Object.entries(source.items)) {
        const p=map[key];if (!p) continue;
        const task=sheet.tasks[stageKey(stage,p.id)];
        const old=stage.items[p.id];
        if (task?.checked || task?.cancel || task?.actual || (!replace && old?.post)) continue;
        const value=post(item.post);
        if (!value && item.post) continue;
        stage.items[p.id]={post:value,name:p.name,note:!replace && old?.note || item.note};
        changes.push(p.name+' '+postLabel(old?.post)+' → '+postLabel(value));
      }
      lines.push(stage.time+' '+stage.name+' · '+(changes.join('、') || '保留既有安排'));
    }
    preview.textContent=lines.join('\n');
    apply.disabled=invalid || !assigned.size;
    candidate=next;
  }
  form.onchange=compare;
  compare();
  form.onsubmit=e=>{
    e.preventDefault();
    if (checkDate() || lockedPlan() || apply.disabled) return;
    if (mode.value==='replace' && !confirm('依預覽覆寫尚未執行的計畫？')) return;
    if (commitWorkspace(candidate)) {dlg.close();renderRest();}
    else error.textContent=byId('warning').textContent;
  };
}

function renderTemplates() {
  const root=byId('templateTools');
  root.replaceChildren();
  if (lockedPlan()) return;
  const prevDate=relativeDate(planDate(),-1);
  const prev=sheetAt(state,prevDate);
  if (!sheetAt()) root.append(action('空白建立',()=>editSheet(()=>{})));
  const copy=action('複製前一天',()=>{
    if (!prev) return restError('前一天沒有保存配置。');
    const index=new Map(Object.entries(prev.roster).map(([id,p])=>[id,{...p,id}]));
    templatePreview(asTemplate(prev,index,true),true);
  });
  copy.id='copyPrevious';
  root.append(copy,action('從每日配置建立範本',()=>templateEditor()),action('新增空白範本',()=>templateEditor(null,true)));
  for (const v of state.templates[state.active] ?? []) {
    const line=element('section',undefined,'templateItem');
    line.append(element('b',v.name+' · '+Object.keys(v.slots).length+' 個位置'));
    const controls=element('div',undefined,'fieldBar');
    controls.append(action('套用',()=>templatePreview(v),'primary'),action('修改',()=>templateEditor(v)),
      action('複製',()=>changePlan((next,g)=>next.templates[g.id].push({...cloneData(v),id:newId(),name:v.name+' 副本'}))),
      action('刪除',()=>{
        if (confirm('刪除「'+v.name+'」範本？已套用的配置不受影響。')) changePlan((next,g)=>{
          next.templates[g.id]=next.templates[g.id].filter(t=>t.id!==v.id);
        });
      },'delete'));
    line.append(controls);root.append(line);
  }
}
