'use strict';

// 未選擇時沒有該員的紀錄。cover 為 null 表示明確選「無」。
function indexPeople(data) {
  const index = new Map();
  for (const g of data.groups) {
    for (const p of g.people) index.set(p.id,{...p,group:g.id,...data.day.shifts[p.id]});
  }
  return index;
}

function locks(records) {
  const busy = new Map();
  for (const [id,r] of Object.entries(records)) {
    if (!r.done && r.cover) busy.set(r.cover,id);
  }
  return busy;
}

function coverReason(id,candidate,persons,records,busy) {
  const person = persons.get(candidate);
  if (!person || person.group !== persons.get(id)?.group) return '已離開本組';
  if (candidate===id) return '不可接替自己';
  if (person.shift!=='B') return '非 B 班';
  if (!person.arrived) return '尚未到班';
  if (records[candidate]?.done===false) return '休息中';
  if (busy.has(candidate) && busy.get(candidate)!==id) return '接替中';
  return '';
}

// 只有經過異動確認而保留的完成紀錄，才可與現在的班別或到班資格不符。
function inactiveHistory(p,r,index) {
  return !p.arrived || !!(r.cover && (index.get(r.cover)?.shift!=='B' || !index.get(r.cover)?.arrived));
}

function validRests(data) {
  if (!isRecord(data.rests)) return false;
  const index = indexPeople(data);
  const busy = new Set();
  for (const [id,r] of Object.entries(data.rests)) {
    const p = index.get(id);
    if (!p || !isRecord(r) || r.group!==p.group || typeof r.done!=='boolean') return false;
    if (r.cover!==null && (typeof r.cover!=='string' || r.cover===id || index.get(r.cover)?.group!==r.group)) return false;
    if ('former' in r && (!r.done || r.cover!==null || !validName(r.former))) return false;
    if ('retained' in r && (!r.done || r.retained!==true)) return false;
    if (r.done) {
      if (inactiveHistory(p,r,index)!==!!r.retained) return false;
      continue;
    }
    if (!p.arrived) return false;
    if (r.cover) {
      const other = index.get(r.cover);
      if (!other.arrived || other.shift!=='B' || busy.has(r.cover) || data.rests[r.cover]?.done===false) return false;
      busy.add(r.cover);
    }
  }
  return true;
}

function coverLabel(r,index) {
  return r.former || (r.cover ? index.get(r.cover).name : '無');
}

// 先生成候選狀態。跨組或離職後，已完成紀錄只保留接替者的姓名，不留下失效 ID。
async function saveWithRests(next, message, allowTemporary=false) {
  const old = indexPeople(state), after = indexPeople(next);
  const affected = [], optional = [];
  const changed = id=>{
    const a=old.get(id), b=after.get(id);
    return !b || a.group!==b.group || a.shift!==b.shift || (a.arrived && !b.arrived);
  };
  for (const [id,r] of Object.entries(next.rests)) {
    const p = after.get(id);
    if (p && !changed(id) && !(r.cover && changed(r.cover))) {
      if (r.retained && !inactiveHistory(p,r,after)) delete r.retained;
      continue;
    }
    const separated = r.cover && after.get(r.cover)?.group!==p?.group;
    const who = old.get(id).name + '（接替：' + coverLabel(r,old) + '）';
    const stillValid=p && p.group===r.group && !separated && !inactiveHistory(p,r,after);
    if (!p || (!r.done && !stillValid)) {
      affected.push(who + (!p ? ' · 移除人員與紀錄' : ' · 解除未完成安排'));
      delete next.rests[id];
    } else {
      affected.push(who + (r.done ? ' · 已完成' : ' · 安排仍有效') + (!p.arrived ? '，不計入進度' : ''));
      optional.push(id);
      r.group=p.group;
      if (separated) {
        r.former=old.get(r.cover).name;
        r.cover=null;
      }
      if (inactiveHistory(p,r,after)) r.retained=true;
      else delete r.retained;
    }
  }
  if (affected.length) {
    const dlg = byId('restImpact');
    byId('restAffected').textContent = affected.join('\n');
    byId('keepRest').textContent = optional.length ? '保留可用紀錄並繼續' : '確認繼續';
    byId('clearRest').hidden = !optional.length;
    dlg.returnValue='';
    const choice = await new Promise(resolve=>{
      dlg.oncancel=()=>resolve('cancel');
      dlg.onsubmit=event=>{
        event.preventDefault();
        dlg.close();
        resolve(event.submitter?.value);
      };
      dlg.showModal();
    });
    if (!['keep','clear'].includes(choice)) return false;
    if (choice==='clear') for (const id of optional) delete next.rests[id];
  }
  if (checkDate() || next.day.date!==day.date) {
    message.textContent='日期已變更，請重新核對。';
    message.hidden=false;
    return false;
  }
  if (commitWorkspace(next)) return true;
  message.textContent=byId('warning').textContent;
  message.hidden=false;
  if (allowTemporary && protectedData && !affected.length) {activate(next);return true;}
  return false;
}

function coverSelect(id,record,index,busy,editing=false) {
  const select=element('select');
  select.setAttribute('aria-label',index.get(id).name + (editing?' 修改已完成接替':' 接替人員'));
  select.add(new Option('請選擇',''));
  select.add(new Option('無','none'));
  for (const p of people) {
    if (p.id===id || index.get(p.id).shift!=='B') continue;
    const reason=coverReason(id,p.id,index,state.rests,busy);
    const historical=editing && record.cover===p.id;
    const option=new Option(p.name+(reason && !historical?' · '+reason:''),p.id);
    option.disabled=!!reason;
    select.add(option);
  }
  if (record) {
    if (record.former || (record.cover && index.get(record.cover).shift!=='B')) {
      const former=new Option(coverLabel(record,index)+' · 原紀錄','former');
      former.disabled=true;
      select.add(former);
      select.value='former';
    } else select.value=record.cover ?? 'none';
    if (editing) select.options[0].disabled=true;
  }
  return select;
}

function saveRest(id,cover,done) {
  const next=cloneData(state);
  if (cover==='') delete next.rests[id];
  else next.rests[id]={group:state.active,cover:cover==='none'?null:cover,done};
  let error='';
  if (!validRests(next)) error='接替資格已變更，請重新選擇。';
  else if (!commitWorkspace(next)) error=byId('warning').textContent;
  renderRest();
  return error;
}

function restRow(p,index,busy) {
  const {id,name}=p;
  const record=state.rests[id];
  const row=element('div',undefined,'restRow');
  const label=element('label');
  const box=element('input');
  box.type='checkbox';
  box.checked=!!record?.done;
  const locked=busy.has(id);
  box.disabled=!p.arrived || locked;
  label.append(box,element('span',name));
  const select=coverSelect(id,record,index,busy,record?.done);
  select.disabled=!p.arrived || locked;
  const note=element('small');
  note.setAttribute('role','status');
  const notes=[];
  if (!p.arrived) notes.push('尚未到班'+(record?' · 保留已完成紀錄，不計入進度':''));
  if (locked) notes.push('正在接替 '+index.get(busy.get(id)).name);
  if (record?.done) {
    notes.push('已休息 · '+coverLabel(record,index)+(record.cover || record.former?'接替':''));
    if (record.former || (record.cover && (!index.get(record.cover).arrived || index.get(record.cover).shift!=='B'))) {
      notes.push('原接替者已不符資格，僅保留紀錄');
    }
  } else if (record) notes.push('已安排 · '+coverLabel(record,index)+(record.cover?'接替':'')+'，休息後請勾選');
  note.textContent=notes.join(' · ');
  function update(cover,done) {
    const error=saveRest(id,cover,done);
    if (error) {
      byId('restNotice').textContent=error;
      byId('restNotice').scrollIntoView({block:'center'});
    }
  }
  select.onchange=()=>{
    if (checkDate()) return;
    const choice=select.value;
    if (record?.done && !confirm('修正「'+name+'」已完成的接替紀錄？不會建立新鎖定。')) {
      renderRest(); return;
    }
    if (!checkDate()) update(choice,!!record?.done);
  };
  box.onchange=()=>{
    if (checkDate()) return;
    box.checked=!!record?.done;
    if (!record) {
      note.textContent='請先選擇接替人員或「無」。';
      select.focus();
      return;
    }
    const reason=record.former?'原接替者已離組':record.cover?coverReason(id,record.cover,index,state.rests,busy):'';
    if (record.done && reason) {
      const dialog=byId('reopenRest');
      byId('reopenReason').textContent=name+' 原接替者'+coverLabel(record,index)+' · '+reason+'。請重選或取消操作。';
      const replacement=coverSelect(id,null,index,busy);
      byId('newCover').replaceChildren(replacement);
      byId('reopenConfirm').disabled=true;
      replacement.onchange=()=>{byId('reopenConfirm').disabled=!replacement.value;};
      byId('reopenConfirm').onclick=()=>{
        dialog.close();
        if (!checkDate()) update(replacement.value,false);
      };
      dialog.showModal();
      return;
    }
    update(record.cover ?? 'none',!record.done);
  };
  row.append(label,select,note);
  return row;
}

function renderRest() {
  const group=current(), index=indexPeople(state), busy=locks(state.rests);
  byId('restDate').textContent=dateText(day.date,true)+' · 今日';
  byId('restHeading').textContent=group ? group.name+'｜休息管理' : '尚未建立組別';
  byId('restNotice').textContent=byId('restMessage').textContent='';
  const lines=[dateText(day.date).split('（')[0]+' '+(group?.name ?? '')+'休息回報'];
  const missing=[];
  let done=0, present=0;
  for (const shift of ['A','B']) {
    const list=people.map(p=>index.get(p.id)).filter(p=>p.shift===shift);
    const arrived=list.filter(p=>p.arrived);
    const count=arrived.filter(p=>state.rests[p.id]?.done).length;
    const progress=count+'/'+arrived.length;
    done+=count;
    present+=arrived.length;
    byId('restCount'+shift).textContent=progress;
    lines.push('',shift+'班（'+progress+'）');
    for (const p of list) {
      const r=state.rests[p.id];
      if (!p.arrived) missing.push(p.name);
      else lines.push(r?.done?'✓ '+p.name+'－'+coverLabel(r,index)+(r.cover||r.former?'接替':''):'✗ '+p.name+'－尚未休息');
    }
    const rows=list.map(p=>restRow(p,index,busy));
    byId('rest'+shift).replaceChildren(...(rows.length?rows:[element('p','尚無排班人員','none')]));
  }
  const excluded=people.filter(p=>!day.shifts[p.id] && state.rests[p.id]?.done);
  byId('excluded').textContent=excluded.length?'已取消排班，保留已完成紀錄但不計入進度：'+excluded.map(p=>p.name+'（接替：'+coverLabel(state.rests[p.id],index)+'）').join('、'):'';
  byId('restDone').textContent=done+' / '+present;
  byId('restLeft').textContent=present-done;
  byId('restAbsent').textContent=missing.length;
  byId('restTip').textContent=!group?'請先到管理頁新增組別。':!present?'請先在點名頁完成到班點名。':'先選接替人員或「無」，休息一小時後勾選。已完成可用選單修正接替紀錄。';
  lines.push('','尚未到班',...(missing.length?missing:['無']),'','休息進度：'+done+'/'+present);
  byId('restReport').value=lines.join('\n');
  byId('copyRest').disabled=!group;
  byId('copyRest').textContent='複製'+(group?.name ?? '')+'休息回報';
}

function setupRest() {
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
