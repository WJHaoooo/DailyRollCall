'use strict';

function exportModel() {
  const sheet=sheetAt(), rows=sheet?.rows ?? {}, stages=orderedStages(sheet);
  const items=planPeople().filter(p=>p.member && p.shift).map(p=>({p,row:rows[p.id] ?? blankPlan(p)}));
  const tasks=tasksFor(sheet).filter(t=>!t.cancel);
  const title=planDate()+'　'+(sheet?.name ?? current().name);

  const schedule=[], lines=[title+'｜人員配置'], progress=[title+'｜休息進度'];
  const known=!futurePlan() && !items.some(v=>v.p.arrived===null);
  const present=items.filter(v=>v.p.arrived);
  const done=present.filter(v=>allDone(v.row)).length;
  progress.push(known?'已到班 '+present.length+' · 已完成 '+done+' · 尚未完成 '+(present.length-done)+' · 尚未到班 '+(items.length-present.length):'此日沒有可核對的到班統計');
  for (const {p,row} of items) {
    const who=p.name+'／'+p.shift+'班';
    const stageValues=stages.map(s=>{
      const item=s.items[p.id];
      return [sheet.tasks[stageKey(s,p.id)]?.checked?'✓':'',postLabel(item?.post),item?.note].filter(Boolean).join(' ');
    });
    lines.push('',who+'｜初始 '+postLabel(row.initial)+(row.note?' · '+row.note:''));
    progress.push((p.arrived===false && known?'未到 · ':'')+(allDone(row)?'✓ ':'○ ')+who+'　'+
      row.breaks.filter(b=>b.done).length+'/'+row.breaks.length+' 次完成');
    row.breaks.forEach((b,i)=>{
      const status=(b.done?'✓ 已休':'未休')+(row.breaks.length>1?' 第'+(i+1)+'次':'');
      const cover=coverLabel(b), after=postLabel(afterPost(row,b));
      lines.push([status,breakTime(b),'接替 '+cover,'休後 '+after,b.note].filter(Boolean).join('｜'));
      schedule.push([who,postLabel(row.initial),status+'\n'+breakTime(b).replace(' – ','–'),cover,after,[row.note,b.note].filter(Boolean).join('\n') || '—',...stageValues]);
    });
    stages.forEach((s,i)=>lines.push(stageTitle(s,i)+'｜'+stageValues[i]));
  }
  const jobs=[title+'｜交接清單'], checklist=[];
  let last='';
  for (const t of tasks) {
    const label=timeLabel(t);
    if (last && last!==label) jobs.push('——以上'+last+'——','');
    last=label;
    const stage=stages.find(s=>t.id.startsWith('s'+s.id));
    const actual=t.actual?'實際 '+actualLabel(t):'';
    const note=[stage?.name,t.note,actual].filter(Boolean).join(' · ');
    jobs.push(taskTitle(t)+(t.checked?' ✅':'')+(note?'（'+note+'）':''));
    checklist.push([label,stage?.name || (t.kind==='start' && t.actor?'輪休接替':taskTypes[t.kind]),t.actor?.name ?? '—',t.target?.name ?? '—',
      postLabel(t.post),t.checked?'✓ 完成':'待確認',[t.note,actual].filter(Boolean).join(' · ') || '—']);
  }
  if (last) jobs.push('——以上'+last+'——');
  else jobs.push('尚無交接');
  return {texts:[lines,jobs,progress].map(v=>v.join('\n')),title,
    staff:{header:['人員／班別','初始崗位','輪休','接替','休後','備註',...stages.map(stageTitle)],rows:schedule},
    jobs:{header:['時間','類型','調動人員','接替對象','前往崗位','狀態','備註'],rows:checklist}};
}

function reportDialog() {
  const {form,error}=editDialog('文字與圖片');
  const model=exportModel();
  const select=picker([['0','人員配置'],['1','交接清單'],['2','休息進度']],restView==='jobs'?'1':'0','reportType');
  const area=element('textarea');
  area.id='linePreview';area.readOnly=true;
  const copy=action('複製 LINE 文字',async()=>{
    try {await navigator.clipboard.writeText(area.value);error.textContent='已複製文字';}
    catch {area.focus();area.select();area.setSelectionRange(0,area.value.length);error.textContent='請手動複製已選取的文字。';}
  },'primary');
  const images=element('div',undefined,'imagePages');
  const png=action('預覽並匯出 PNG',async()=>{
    png.disabled=true;
    try {await previewImages(model,select.value==='1',images,error);}
    catch {error.textContent='圖片產生失敗，請確認可用記憶體後再試。';}
    finally {png.disabled=false;}
  });
  png.id='makePng';
  select.onchange=()=>{
    area.value=model.texts[Number(select.value)];
    images.replaceChildren();error.textContent='';png.hidden=select.value==='2';
  };
  form.append(select,area,copy,png,images);
  form.onsubmit=e=>e.preventDefault();
  select.onchange();
}

// 根據完整資料排版，先分欄再分頁。最多只保留正在預覽的一張畫布。
function imagePages(model,jobs) {
  const source=jobs?model.jobs:model.staff;
  const canvas=element('canvas'), ctx=canvas.getContext('2d');
  const font='600 23px "Microsoft JhengHei", "PingFang TC", sans-serif';
  ctx.font=font;
  function wrap(text,width) {
    const lines=[];
    for (const part of String(text).split('\n')) {
      let line='';
      for (const char of part) {
        if (line && ctx.measureText(line+char).width>width-24) {lines.push(line);line='';}
        line+=char;
      }
      lines.push(line);
    }
    return lines;
  }
  const pages=[];
  const title=wrap(model.title+'　｜　'+(jobs?'交接清單':'人員配置表'),1312);
  const height=row=>Math.max(...row.map(v=>v.length));
  const base=jobs?7:8;
  const cols=source.header.map((v,i)=>i);
  const groups=[cols.slice(0,base)];
  for (let i=base;i<cols.length;i+=5) groups.push([0,...cols.slice(i,i+5)]);
  for (const columns of groups) {
    const width=Math.floor(1312/columns.length);
    const cells=row=>columns.map(i=>wrap(row[i],width));
    const header=cells(source.header);
    const room=50-title.length-height(header);
    if (room<4) throw Error('表頭過長');
    let page;
    function addPage() {
      page={width,header,lines:0,rows:[]};
      pages.push(page);
    }
    addPage();
    for (const row of source.rows) {
      const fields=cells(row), length=height(fields);
      for (let i=0;i<length;i+=room-1) {
        const next=fields.map(v=>v.slice(i,i+room-1));
        if (height(next)+1+page.lines>room) addPage();
        page.lines+=height(next)+1;
        page.rows.push(next);
      }
    }
  }
  return {count:pages.length,draw(i) {
    const page=pages[i];
    const H=162+32*(title.length+height(page.header)+page.lines);
    canvas.width=1376;canvas.height=H;
    ctx.fillStyle='white';ctx.fillRect(0,0,1376,H);
    ctx.fillStyle='#075949';ctx.fillRect(0,0,1376,52+32*title.length);
    ctx.font=font;ctx.fillStyle='white';
    title.forEach((s,n)=>ctx.fillText(s,32,48+n*32));
    let y=72+32*title.length;
    function line(row,bg) {
      const h=(height(row)+1)*32;
      row.forEach((field,j)=>{
        const x=32+j*page.width;
        ctx.fillStyle=bg;ctx.fillRect(x,y,page.width,h);
        ctx.strokeStyle='#cbded8';ctx.strokeRect(x,y,page.width,h);
        ctx.fillStyle='#183934';
        field.forEach((s,n)=>ctx.fillText(s,x+12,y+38+n*32));
      });
      y+=h;
    }
    line(page.header,'#d7eee8');
    page.rows.forEach((row,n)=>line(row,n%2?'#f2f7f6':'#ffffff'));
    ctx.fillStyle='#466961';ctx.fillText('每日點名助手    '+(i+1)+' / '+pages.length,32,H-18);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG')),'image/png'));
  }};
}

async function previewImages(model,jobs,images,error) {
  const pages=imagePages(model,jobs);
  let at=0, url='';
  const root=element('div');
  images.replaceChildren(root);
  const release=()=>{if(url) URL.revokeObjectURL(url);url='';};
  byId('fieldDialog').addEventListener('close',release,{once:true});
  async function show(index) {
    at=index;release();root.replaceChildren(element('p','正在產生圖片…'));
    const blob=await pages.draw(index);
    if (!root.isConnected || !byId('fieldDialog').open) return;
    const name=planDate()+'-'+(jobs?'交接清單':'人員配置')+'-'+(at+1)+'.png';
    url=URL.createObjectURL(blob);
    const img=element('img');img.src=url;img.alt=name;
    const download=element('a','下載這張 PNG','downloadImage');download.download=name;download.href=url;
    const bar=element('div',undefined,'fieldBar');
    const next=n=>show(n).catch(()=>{error.textContent='無法產生圖片，請重試。';});
    if (at) bar.append(action('上一張',()=>next(at-1)));
    bar.append(element('b',(at+1)+' / '+pages.count+' 張'));
    if (at+1<pages.count) bar.append(action('下一張',()=>next(at+1)));
    root.replaceChildren(bar,img,download,element('small','請逐張下載。也可長按圖片儲存。'));
    if (typeof File==='function' && navigator.canShare && navigator.share) {
      const files=[new File([blob],name,{type:'image/png'})];
      if (navigator.canShare({files})) root.append(action('分享這張圖片',async()=>{
        try {await navigator.share({files});}
        catch {error.textContent='未分享，可改用下載。';}
      }));
    }
    bar.scrollIntoView({block:'center'});
  }
  await show(0);
}
