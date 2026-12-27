'use strict';

const backupFormat='DailyRollCall.backup';
const appVersion='1.3.0-rc.1';
const taipeiTime=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});

function exactFields(obj,fields) {
  return isRecord(obj) && Object.keys(obj).length===fields.length &&
    fields.every(k=>Object.hasOwn(obj,k));
}

// 僅允許 App 使用的欄位。關聯、日期、班別、衝突與唯一性另由共用驗證器檢查。
function backupDataValid(data) {
  const extra=data?.version===2 ? ['rests'] : ['posts','plans'];
  if (data?.revision===2) {
    extra.push('templates');
    if (!validTemplates(data)) return false;
  }
  if (!exactFields(data,['version','revision','active','groups','day','future',...extra]) ||
      !validWorkspace(data) || !exactFields(data.day,['date','report','shifts'])) return false;
  for (const g of data.groups) {
    if (!exactFields(g,['id','name','color','people','months'])) return false;
    if (!g.people.every(p=>exactFields(p,['id','name']))) return false;
    for (const m of Object.values(g.months)) {
      if (!exactFields(m,['days','rows'])) return false;
    }
  }
  for (const s of Object.values(data.day.shifts)) if (!exactFields(s,['shift','arrived'])) return false;
  for (const rows of Object.values(data.future)) {
    for (const r of Object.values(rows)) if (!exactFields(r,['group','shift'])) return false;
  }
  for (const r of Object.values(data.rests ?? {})) {
    const fields=['group','done','cover'];
    if ('former' in r) fields.push('former');
    if ('retained' in r) fields.push('retained');
    if (!exactFields(r,fields)) return false;
  }
  return true;
}

function readBackup(text) {
  let file;
  try {file=JSON.parse(text);}
  catch {throw Error('無法解析 JSON，請選擇完整下載的備份檔。');}
  if (file?.schemaVersion!==undefined) throw Error('這是月班表，請改用「匯入月班表」。');
  if (file?.format!==backupFormat) throw Error('請選擇每日點名助手的完整備份。');
  if (!((file.backupVersion===1 && file.data?.version===2 && file.data.revision===1) ||
      (file.backupVersion===2 && file.data?.version===3 && file.data.revision===1) ||
      (file.backupVersion===3 && file.data?.version===3 && file.data.revision===2))) {
    throw Error('不支援這份備份的版本，請核對 App 與備份版本。');
  }
  if (!exactFields(file,['format','backupVersion','appVersion','createdAt','data']) ||
      !validName(file.appVersion) || typeof file.createdAt!=='string' ||
      !Number.isFinite(Date.parse(file.createdAt)) || new Date(file.createdAt).toISOString()!==file.createdAt) {
    throw Error('備份欄位或建立時間不完整。');
  }
  if (!backupDataValid(file.data)) throw Error('組別、人員、班表、調班、點名或休息關聯異常，無法還原。');
  const created=new Date(file.createdAt);
  const parts=Object.fromEntries(calendar.formatToParts(created).map(p=>[p.type,p.value]));
  if ([parts.year,parts.month,parts.day].join('-')!==file.data.day.date || file.data.day.date>today()) {
    throw Error('備份日期與當日資料不符，或晚於今天。請核對裝置日期。');
  }
  if (file.backupVersion===1) file.data=upgradeV2(file.data);
  if (file.backupVersion===2) file.data=upgradeAB(file.data);
  return file;
}

function downloadBackup(status) {
  try {
    checkDate();
    if (protectedData || !backupDataValid(state)) {
      status.textContent='本機資料異常，無法產生有效完整備份。請先核對資料。';
      return;
    }
    const now=new Date();
    const file={format:backupFormat,backupVersion:3,appVersion,createdAt:now.toISOString(),data:state};
    const blob=new Blob([JSON.stringify(file,null,2)],{type:'application/json;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const link=element('a');
    link.href=url;
    link.download='DailyRollCall-backup-'+day.date+'-'+taipeiTime.format(now).replaceAll(':','')+'.json';
    status.parentElement.append(link);
    try {link.click();}
    finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
    status.textContent='已請瀏覽器下載。請至下載項目確認檔案，未出現時請檢查下載權限與可用空間。';
  } catch {
    status.textContent='無法開始下載，請檢查瀏覽器下載權限與裝置空間。';
  }
}

function setupBackup() {
  const dlg=byId('restoreDialog'), input=byId('restoreFile');
  const summary=byId('backupSummary'), status=byId('backupStatus'), error=byId('restoreError');
  const preview=byId('restorePreview'), ack=byId('replaceAck'), apply=byId('restoreApply');
  let pending=null, revision=0;
  function clearPreview() {
    revision++;
    pending=null;
    error.textContent=byId('preStatus').textContent='';
    preview.hidden=true;
    apply.disabled=true;
    ack.checked=false;
  }
  byId('downloadFull').onclick=()=>downloadBackup(status);
  byId('downloadBefore').onclick=()=>downloadBackup(byId('preStatus'));
  byId('openRestore').onclick=()=>{
    checkDate();
    clearPreview();
    input.value='';
    status.textContent='';
    dlg.showModal();
  };
  byId('cancelRestore').onclick=()=>dlg.close();
  dlg.onclose=()=>{clearPreview();input.value='';};
  input.onchange=async ()=>{
    clearPreview();
    const selected=input.files[0], seq=revision;
    if (!selected) return;
    try {
      const bytes=await selected.arrayBuffer();
      if (seq!==revision || !dlg.open) return;
      const file=readBackup(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      const candidate=cloneData(file.data);
      const date=today(), same=candidate.day.date===date;
      if (!same) {advanceDay(candidate,date);refreshSheets(candidate);}
      const staff=candidate.groups.reduce((sum,g)=>sum+g.people.length,0);
      const months=candidate.groups.reduce((sum,g)=>sum+Object.keys(g.months).length,0);
      const future=Object.values(candidate.future).reduce((sum,rows)=>sum+Object.keys(rows).length,0);
      const present=Object.values(candidate.day.shifts).filter(s=>s.arrived).length;
      const manual=candidate.groups.reduce((sum,g)=>sum+g.people.filter(({id})=>
        (candidate.day.shifts[id]?.shift ?? '')!==operational(rawAt(g,date,id))).length,0);
      const items=[
        '備份時間（台灣） '+file.data.day.date+' '+taipeiTime.format(new Date(file.createdAt)),
        '組別 '+candidate.groups.length+' 組 · 人員 '+staff+' 人',
        '月班表 '+months+' 份（按組別計）',
        '有效提前調班 '+future+' 筆 · 今日調班 '+manual+' 筆',
        '名單 '+candidate.groups.map(g=>g.name).join('、'),
        '範本 '+Object.values(candidate.templates).flat().length+' 份 · 保存日期 '+(Object.keys(candidate.plans).sort().join('、') || '無'),
        '備份 V'+file.backupVersion+' · 崗位 '+Object.values(candidate.posts).flat().length+' 個 · 配置 '+Object.keys(candidate.plans).length+' 天',
        same ? '含今日資料 · 已到 '+present+' 人 · 休息安排及完成 '+candidate.groups.reduce((n,g)=>n+Object.values(rowsFor(candidate,g.id)).reduce((a,r)=>a+r.breaks.length,0),0)+' 筆' :
          '不含今日操作。將按今天的班表重新開始，不會帶入前日點名、休息進度。'
      ];
      summary.replaceChildren(...items.map(item=>element('p',item)));
      pending=candidate;
      preview.hidden=false;
    } catch (err) {
      if (seq===revision) error.textContent=err instanceof TypeError?'請選擇有效的 UTF-8 完整備份檔。':err.message;
    }
  };
  ack.onchange=()=>{apply.disabled=!pending || !ack.checked;};
  apply.onclick=()=>{
    if (!pending || !ack.checked) return;
    if (!confirm('確定以這份備份完整替換所有組別、名單、班表、崗位、歷日配置與今日資料？此操作無法復原。')) return;
    if (pending.day.date!==today() || checkDate()) {
      clearPreview();input.value='';
      error.textContent='日期已變更，請重新選擇備份檔並核對。';
      return;
    }
    if (!backupDataValid(pending) || !commitWorkspace(pending,true)) {
      error.textContent='還原失敗，現有資料未替換。'+byId('warning').textContent;
      return;
    }
    dlg.close();
    go('admin');
    status.textContent='已完整還原 '+state.groups.length+' 組資料。請核對日期、名單及今日進度。';
    status.scrollIntoView({block:'center'});
  };
}
