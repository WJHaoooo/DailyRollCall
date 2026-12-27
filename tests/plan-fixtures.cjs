'use strict';

// 依指定台灣日期建立純虛構 V1.2 工作區與 Schema V2 班表。
module.exports=function fixtures(date) {
  const gid=n=>String(n).padStart(32,'0');
  const tomorrow=new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  const [year,month]=date.split('-').map(Number);
  const days=Array.from({length:new Date(Date.UTC(year,month,0)).getUTCDate()},(_,i)=>i+1);
  const employees=[];
  const shifts={};
  const groups=['展覽組','餐飲組','簡易組'].map((name,i)=>{
    const people=[], rows={};
    for (const [j,s] of ['O','A','B','B','休','B'].entries()) {
      const id=gid(100+i*10+j);
      const employee=['員工','餐飲員','組員'][i]+'甲乙丙丁戊己'[j];
      people.push({id,name:employee});
      const values=Object.fromEntries(days.map(day=>[day,s]));
      employees.push({name:employee,group:name,shifts:values});
      rows[id]=values;
      if (s!=='休') shifts[id]={shift:s==='O'?'A':s,arrived:j!==5};
    }
    return {id:gid(i+1),name,color:['#71c6ed','#244680','#209466'][i],people,months:{[date.slice(0,7)]:{days,rows}}};
  });
  const future={};
  if (tomorrow.slice(0,7)===date.slice(0,7)) future[tomorrow]={[gid(100)]:{group:gid(1),shift:'B'}};
  shifts[gid(111)].shift='B';
  const rests={
    [gid(100)]:{group:gid(1),done:true,cover:gid(102)},
    [gid(101)]:{group:gid(1),done:false,cover:gid(103)},
    [gid(102)]:{group:gid(1),done:true,cover:null},
    [gid(110)]:{group:gid(2),done:true,cover:gid(115),retained:true},
    [gid(111)]:{group:gid(2),done:true,cover:null,former:'範例離組員'}
  };
  const data={version:2,revision:1,groups,active:gid(1),day:{date,report:date,shifts},future,rests};
  const backup={format:'DailyRollCall.backup',backupVersion:1,appVersion:'1.2.0',
    createdAt:new Date(date+'T00:00:00+08:00').toISOString(),data};
  return {backup,schedule:{schemaVersion:2,year,month,coveredDays:days,employees}};
};
