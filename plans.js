'use strict';

function indexPeople(data) {
  const index = new Map();
  for (const g of data.groups) {
    for (const p of g.people) index.set(p.id,{...p,group:g.id,...data.day.shifts[p.id]});
  }
  return index;
}

// 僅在讀入 V1.2 時核對舊格式。新版不使用資格鎖定。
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

// 只有實際填過的員工才需保存。空白列由當日有效班表產生。
function newBreak() {
  return {id:newId(),start:'',minutes:60,cover:null,coverName:'',after:'follow',
    done:false,completedAt:null,note:''};
}

function blankPlan(person) {
  return {name:person.name,shift:person.shift ?? '',initial:null,note:'',breaks:[newBreak()]};
}

function rowsFor(data,gid=data.active) {
  return data.plans[data.day.date]?.[gid]?.rows ?? {};
}

function planFor(data,group,person) {
  const sheet=data.revision===2?ensureSheet(data,group):((data.plans[data.day.date] ??= {})[group.id] ??= {name:group.name,rows:{}});
  return sheet.rows[person.id] ??= blankPlan(person);
}

function upgradeV2(data) {
  if (!backupDataValid(data)) throw new SyntaxError();
  const {rests,...common}=data;
  const next={...common,version:3,posts:{},plans:{}};
  const index=indexPeople(data);
  for (const [id,old] of Object.entries(rests)) {
    const row=planFor(next,findGroup(old.group,next),index.get(id));
    Object.assign(row.breaks[0],{
      done:old.done,cover:old.former ? null : old.cover ?? 'none',
      coverName:old.former ?? index.get(old.cover)?.name ?? ''
    });
  }
  if (!backupDataValid(next)) throw new SyntaxError();
  return upgradeAB(next);
}

const validId=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
const validTime=value=>typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const minutesOf=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
function endTime(start) {
  const end=minutesOf(start)+60;
  return (end>=1440?'次日 ':'')+String(Math.floor(end/60)%24).padStart(2,'0')+start.slice(2);
}

function validPlans(data) {
  if (!isRecord(data.posts) || !isRecord(data.plans)) return false;
  const posts=new Map(), ids=new Set(), roster=indexPeople(data);
  for (const [gid,list] of Object.entries(data.posts)) {
    if (!findGroup(gid,data) || !Array.isArray(list)) return false;
    const names=new Set();
    for (const post of list) {
      if (!exactFields(post,['id','name','active']) || !validId(post.id) || posts.has(post.id) ||
          !validName(post.name) || post.name.trim()!==post.name || typeof post.active!=='boolean' ||
          (post.active && names.has(post.name))) return false;
      if (post.active) names.add(post.name);
      posts.set(post.id,gid);
    }
  }
  for (const [date,teams] of Object.entries(data.plans)) {
    if (!validDate(date) || !isRecord(teams)) return false;
    for (const [gid,sheet] of Object.entries(teams)) {
      if (!validId(gid) || !exactFields(sheet,data.revision===1?['name','rows']:['name','rows','roster','tasks','stages','drafts']) || !validName(sheet.name) || !isRecord(sheet.rows)) return false;
      const attached=!!findGroup(gid,data);
      const validPost=v=>v===null || (exactFields(v,['id','name']) && validId(v.id) &&
        validName(v.name) && (attached ? posts.get(v.id)===gid : !posts.has(v.id)));
      if (data.revision===2 && !validOperations(sheet,validPost,date>data.day.date)) return false;
      for (const [id,row] of Object.entries(sheet.rows)) {
        if (data.revision===2 && !sheet.roster[id]) return false;
        if (!validId(id) || !exactFields(row,['name','shift','note','initial','breaks']) || !validName(row.name) ||
            !['','A','B'].includes(row.shift) || typeof row.note!=='string' || !validPost(row.initial) ||
            !Array.isArray(row.breaks) || !row.breaks.length) return false;
        for (const b of row.breaks) {
          if (!exactFields(b,['id','start','minutes','cover','coverName','after','done','completedAt','note']) ||
              !validId(b.id) || ids.has(b.id) || (b.start!=='' && !validTime(b.start)) || b.minutes!==60 ||
              typeof b.note!=='string' || typeof b.done!=='boolean' || (b.after!=='follow' && !validPost(b.after))) return false;
          ids.add(b.id);
          if (date>data.day.date && b.done) return false;
          if (b.completedAt!==null && (!b.done || typeof b.completedAt!=='string' ||
              !Number.isFinite(Date.parse(b.completedAt)) || new Date(b.completedAt).toISOString()!==b.completedAt)) return false;
          if (b.cover==='none') {
            if (b.coverName!=='') return false;
          } else if (b.cover===null) {
            if (b.coverName!=='' && !validName(b.coverName)) return false;
          } else if (!validId(b.cover) || b.cover===id || !validName(b.coverName) ||
              (date>=data.day.date && attached && roster.get(b.cover)?.group!==gid)) return false;
        }
      }
    }
  }
  return true;
}

// 只更新今天仍屬於本組的有效班別。離組接替者保留原姓名，解除可操作的 ID。
function syncPlans(next) {
  const roster=indexPeople(next);
  for (const group of next.groups) {
    const sheet=next.plans[next.day.date]?.[group.id];
    if (!sheet) continue;
    sheet.name=group.name;
    for (const [id,row] of Object.entries(sheet.rows)) {
      const p=roster.get(id);
      if (p?.group===group.id) {
        row.name=p.name;
        if (p.shift) row.shift=p.shift;
      }
      for (const b of row.breaks) {
        if (!validId(b.cover)) continue;
        const other=roster.get(b.cover);
        if (other?.group!==group.id) b.cover=null;
        else if (!b.done) b.coverName=other.name;
      }
    }
  }
}

async function saveWithRests(next,message,allowTemporary=false) {
  if (checkDate() || next.day.date!==day.date) {
    message.textContent='日期已變更，請重新核對。';
    message.hidden=false;
    return false;
  }
  syncPlans(next);
  if (commitWorkspace(next)) return true;
  message.textContent=byId('warning').textContent;
  message.hidden=false;
  if (allowTemporary && protectedData) {activate(next);return true;}
  return false;
}
