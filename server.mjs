import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createHmac, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {mkdirSync, readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {scheduleTime,secondsOf,shiftPlan,roleStatus} from './public/schedule.js';
import {normalizePhone,hasAccess} from './access.mjs';
import {archiveEntries,archiveDocument,archiveDraft,pdfMaxBytes} from './archive.mjs';
import {normalizedName,planArchiveImport} from './archive-import.mjs';
import {sendTargets,telegramLinks,teamDelivery} from './telegram-config.mjs';
import {issueInvitation} from './bot-state.mjs';
import {addDays, checklist, eligible, initialState, isOccurrence, occurrences, roles} from './model.mjs';

const demo = process.env.DEMO === '1';
const targets=sendTargets();
const links=telegramLinks();
const password = process.env.ADMIN_PASSWORD;
const token = process.env.TELEGRAM_BOT_TOKEN;
const dbPath = process.env.DB_PATH || (demo ? 'data/demo.sqlite' : 'data/crm.sqlite');
mkdirSync(dirname(dbPath), {recursive:true, mode:0o700});
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
if (db.prepare('PRAGMA user_version').get().user_version === 0) {
  db.exec('BEGIN; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL); PRAGMA user_version=1; COMMIT');
}
db.prepare('INSERT OR IGNORE INTO state VALUES(1,?)').run(JSON.stringify(initialState(demo)));
const get = db.prepare('SELECT body FROM state WHERE id=1');
const save = db.prepare('UPDATE state SET body=? WHERE id=1');
db.exec('CREATE TABLE IF NOT EXISTS archive_pdf (date TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, content BLOB NOT NULL)');
const storedPdf=db.prepare('SELECT content FROM archive_pdf WHERE date=?');
const existingPdf=db.prepare('SELECT 1 FROM archive_pdf WHERE date=? OR hash=?');
const savePdf=db.prepare('INSERT INTO archive_pdf VALUES(?,?,?)');
const archivePdfDates=db.prepare('SELECT date, hash FROM archive_pdf');
const sessions = new Map();
const demoSignedOut = '00';

function fail(status, message) { throw Object.assign(new Error(message), {status}); }
function requireValue(ok, message) { if (!ok) fail(400,message); }
function equal(a,b) { return a.length === b.length && timingSafeEqual(a,b); }
function todayIrkutsk() {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Irkutsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}
function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && addDays(date,0) === date;
}
function validTime(time) { return typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time); }
function telegramIdentity(raw) {
  if (!token || typeof raw !== 'string') fail(401,'Откройте расписание из Telegram');
  const params = new URLSearchParams(raw);
  if (new Set(params.keys()).size !== [...params.keys()].length) fail(401,'Некорректные данные Telegram');
  const hash = params.get('hash') || '';
  params.delete('hash');
  const text = [...params.entries()].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v])=>k+'='+v).join('\n');
  const key = createHmac('sha256','WebAppData').update(token).digest();
  const expected = createHmac('sha256',key).update(text).digest();
  const age = Math.floor(Date.now()/1000)-Number(params.get('auth_date'));
  if (!/^[a-f0-9]{64}$/.test(hash) || !equal(expected,Buffer.from(hash,'hex')) || !Number.isInteger(age) || age < -30 || age > 3600) fail(401,'Сессия Telegram недействительна или устарела');
  let user;
  try { user = JSON.parse(params.get('user')); } catch { fail(401,'Нет пользователя Telegram'); }
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) fail(401,'Нет пользователя Telegram');
  return String(user.id);
}
function identity(req,state) {
  const sessionId = req.headers.cookie?.match(/(?:^|; )crm_session=([a-f0-9]+)/)?.[1];
  if (req.headers['x-telegram-init']) {
    const id = telegramIdentity(req.headers['x-telegram-init']);
    const person=state.people.find(p=>hasAccess(p) && p.telegram===id);
    if (!person) fail(403,'Доступ не открыт. Попроси администратора добавить твой номер в «Сотрудники».');
    return {person};
  }
  if (demo && req.headers['x-demo-person']) return {person:state.people.find(p=>p.active && p.id===req.headers['x-demo-person'])};
  if (req.headers['x-participant'] === '1') fail(401,'Откройте расписание из Telegram');
  if ((demo && sessionId!==demoSignedOut) || (sessions.get(sessionId) || 0) > Date.now()) return {admin:true};
  fail(401,'Войдите как администратор');
}
function newWeek(source, state) {
  return {draft:source.map(r=>({...r,people:r.people.filter(id=>eligible(state.people.find(p=>p.id===id),r.id))})),
    published:[],version:0,touched:{},responses:{},offers:{},checks:{},changes:[]};
}
function eventFields(input) {
  const title = String(input.title || '').trim().slice(0,120);
  requireValue(title && validDate(input.date) && ['youth','church'].includes(input.category),'Проверьте название, дату и категорию');
  requireValue(['time','all','tbd'].includes(input.mode),'Выберите режим времени');
  if (input.mode === 'time') requireValue(validTime(input.start) && validTime(input.end) && input.end > input.start,'Проверьте время начала и окончания');
  return {title,date:input.date,category:input.category,visible:input.visible!==false,mode:input.mode,start:input.mode==='time'?input.start:'',end:input.mode==='time'?input.end:''};
}
function notify(state,personId,type,date,role,time) {
  const person=state.people.find(p=>p.id===personId);
  state.notifications.push({id:randomUUID(),personId,type,date,role,time,telegram:person?.telegram||'',at:new Date().toISOString(),
    status: !hasAccess(person) && type !== 'Координатору' ? 'Личная доставка недоступна' : !targets.includes(person?.telegram) ? 'Тестовый журнал' : 'Ожидает отправки'});
}
function inbox(state) {
  const read=state.adminRead || {};
  const records=state.notifications.slice().reverse();
  return {through:records[0]?{id:records[0].id,at:records[0].at}:null,unread:records.filter(n=>!read[n.id]).length,items:records.slice(0,20).map(n=>({
    id:n.id,type:n.type,role:n.role,at:n.at,read:!!read[n.id]
  }))};
}
function recipients(state) {return state.people.filter(hasAccess);}
function queueTeam(state,week,date) {
  if (week.teamVersion===week.version) return;
  for (const row of state.notifications) {
    if (row.team && row.date===date && row.status==='Ожидает отправки') {
      row.status='Заменено новой версией';
      row.reason='Выпущена более свежая версия расписания';
    }
  }
  const {text}=shareWeek(state,week,date);
  const title=week.teamVersion?'Расписание обновлено':'Расписание служения';
  const parts=[''];
  for (const char of text) {
    if (parts.at(-1).length+char.length>3700) parts.push('');
    parts[parts.length-1]+=char;
  }
  for (const p of recipients(state)) {
    for (const [i,part] of parts.entries()) {
      state.notifications.push({id:randomUUID(),personId:p.id,telegram:p.telegram,team:true,teamPublication:true,type:title,
        date,role:'Версия '+week.version,version:week.version,at:new Date().toISOString(),
        text:title+' · версия '+week.version+(parts.length>1?` · ${i+1}/${parts.length}`:'')+'\n'+part,
        status:teamDelivery()||targets.includes(p.telegram)?'Ожидает отправки':'Тестовый журнал'});
    }
  }
  week.teamVersion=week.version;
}
function shareWeek(state,week,date) {
  const formatDate=new Intl.DateTimeFormat('ru',{dateStyle:'long',timeZone:'UTC'});
  const start=week.published.reduce((earliest,row)=>secondsOf(row.time)<secondsOf(earliest)?row.time:earliest,week.published[0].time);
  const items=[...week.published].sort((a,b)=>secondsOf(a.time)-secondsOf(b.time)).map(row=>{
    const people=row.people.map(id=>state.people.find(p=>p.id===id)?.groupName||'участник');
    return row.time+' · '+row.name+(people.length?' — '+people.join(', '):'');
  });
  const labels={empty:'без ответственного',pending:'ждёт ответа',declined:'нужна замена'};
  const gaps=week.published.filter(row=>row.required!==false).flatMap(row=>{
    const label=labels[roleStatus(row,week.responses[row.id])];
    return label?[row.name+' — '+label]:[];
  });
  const text=[`Служение · ${formatDate.format(new Date(date+'T12:00Z'))} · версия ${week.version}`,`Начало ${start}, Иркутск`,'',...items,
    ...(gaps.length?['','Открытые обязательные роли',...gaps]:[]),'',links.app+'?week='+date].join('\n');
  return {version:week.version,text};
}

function readWeek(state, date, actor) {
  const week = state.weeks[date];
  if (actor.admin) return {recipientCount:recipients(state).length,week:week || null,template:roles,repeating:state.repeating,people:state.people,hasPrevious:!!state.weeks[addDays(date,-7)],firstWeek:Object.keys(state.weeks).length===0};
  return {week:week ? {
    version:week.version,
    personalChanges:(week.personalChanges?.[actor.person?.id] || []).filter(entry=>entry.role!=='close'||eligible(actor.person,'close')),
    changes:week.changes.filter(change=>change.role!=='close'||eligible(actor.person,'close')),
    published:week.published.map(({note,...r})=>{
      const assigned=r.people.includes(actor.person?.id)&&eligible(actor.person,r.id);
      const closing=assigned&&r.id==='close';
      return {...r,people:r.people.map(id=>state.people.find(p=>p.id===id)).filter(p=>p?.phone)
        .map(p=>({name:p.name,own:p.id===actor.person?.id})),
        candidates:assigned?state.people.filter(p=>p.id!==actor.person.id&&!r.people.includes(p.id)&&eligible(p,r.id)&&(demo?Boolean(p.phone):hasAccess(p))).map(({id,name})=>({id,name})):[],
        needsReplacement:r.people.some(id=>week.responses[r.id]?.[id]==='declined'),
        ownResponse:assigned?week.responses[r.id]?.[actor.person?.id]:undefined,
        offered:r.id!=='close'&&week.offers[r.id]?.includes(actor.person?.id),
        canOffer:r.id!=='close'&&eligible(actor.person,r.id)&&!(r.required===false&&!r.parallel),
        ...(closing?{completed:week.completed?.[actor.person.id]?.at||null,checks:week.checks[actor.person.id]||{},checklist}:{})
      };
    })
  }:null};
}
function api(state, actor, method, url, input) {
  const path = url.pathname;
  if (path === '/api/bootstrap' && method === 'GET') return {
    nextPublished: actor.person ? Object.keys(state.weeks).sort().find(date=>date>=url.searchParams.get('from') && state.weeks[date].version>0) : null,
    botUrl:links.bot,demo,admin:!!actor.admin,person:actor.person?.name || null,
    ...(actor.person?{profile:{linked:hasAccess(actor.person),phoneMask:actor.person.phone?'+• ••• ••• •• '+actor.person.phone.slice(-2):null}}:{}),roles:roles.map(({id,name,time})=>({id,name,time})),
    demoPeople:demo?state.people.filter(p=>p.active).map(({id,name})=>({id,name})):[],
    ...(actor.admin?{checklist,inbox:inbox(state),people:state.people.map(p=>({...p,invitationExpires:state.invitations?.[p.id]?.expires||null,deliveryUnavailable:state.notifications.findLast(n=>n.personId===p.id&&n.telegram===p.telegram&&n.type!=='Координатору')?.status==='Личная доставка недоступна'})),telegramState:{
      worker:state.bot?.worker==='Работает' && Date.now()-Date.parse(state.bot.lastSuccess)>120000?'Нет связи с процессом':state.bot?.worker||'Остановлен',
      mode:teamDelivery()?'Выпуск команде':targets.length?(process.env.TELEGRAM_PILOT_CHAT_ID?'Адресный пилот':'По списку получателей'):'Тестовый журнал',
      linked:state.people.filter(hasAccess).length,lastSuccess:state.bot?.lastSuccess||null
    },notifications:state.notifications.slice(-100).reverse().map(({telegram,text,...entry})=>entry)}:{}),
  };
  if (path === '/api/inbox/read' && method === 'POST') {
    if (!actor.admin) fail(403,'Только администратор');
    requireValue(Array.isArray(input.ids)&&input.ids.length<=1000,'Выберите уведомления');
    const ids=new Set(input.ids);
    state.adminRead ||= {};
    const through=state.notifications.findIndex(n=>n.id===input.through?.id);
    for (const [index,record] of state.notifications.entries()) {
      if (ids.has(record.id) || index<=through) {
        state.adminRead[record.id] ||= new Date().toISOString();
      }
    }
    return inbox(state);
  }
  if (path==='/api/archive/import-preview'&&method==='POST') {
    if (!actor.admin) fail(403,'Только администратор');
    const hashes=new Map(archivePdfDates.all().map(row=>[row.date,row.hash]));
    try {return {reports:planArchiveImport(state,input,hashes,{preview:true}).reports};}
    catch (error) {if (error instanceof TypeError) fail(400,error.message); throw error;}
  }
  if (path==='/api/archive' || path==='/api/archive/document') {
    if (!actor.admin) fail(403,'Только администратор');
    if (path==='/api/archive' && method==='GET') return {
      entries:archiveEntries.map(entry=>({...entry,hasDocument:archivePdfDates.all().some(row=>row.date===entry.date),
        items:entry.items.map((row,index)=>{
          const extra=state.archiveAssignments?.[entry.date]?.[index];
          return extra?{...row,section:extra.section,note:extra.note,assignments:extra.assignments.map(({personId,...credit})=>({
            ...credit,name:personId?state.people.find(person=>person.id===personId)?.name||credit.text:credit.text
          }))}:row;
        })}))
    };
    const entry=archiveEntries.find(e=>e.date===(method==='GET'?url.searchParams.get('date'):input.date));
    if (!entry || path!=='/api/archive/document') fail(404,'Архивная дата отсутствует');
    if (method==='GET') {
      const file=storedPdf.get(entry.date);
      if (!file) fail(404,'PDF ещё не добавлен');
      return {pdf:Buffer.from(file.content),filename:entry.sourceFilename};
    }
    requireValue(!entry.sourceDateNote||input.confirm===true,'Подтвердите дату внутри PDF');
    requireValue(input.filename===entry.sourceFilename,'Выберите PDF с исходным именем файла');
    const file=archiveDocument(input.data);
    requireValue(file,'Загрузите PDF размером до 2 МБ');
    if (existingPdf.get(entry.date,file.hash)) fail(409,'PDF или дата уже есть в архиве');
    savePdf.run(entry.date,file.hash,file.data);
    return {ok:true};
  }
  if (path === '/api/calendar' && method === 'GET') {
    const from=url.searchParams.get('from'), to=url.searchParams.get('to');
    requireValue(validDate(from)&&validDate(to)&&to>=from&&to<=addDays(from,92),'Выберите период до 93 дней');
    const events=occurrences(state.calendar,from,to);
    const published=Object.entries(state.weeks).filter(([date,week])=>date>=from&&date<=to&&week.version>0).map(([date])=>date);
    if (actor.admin) return {events,series:state.calendar,published,
      archived:archiveEntries.map(entry=>entry.date).filter(date=>date>=from&&date<=to)};
    return {events:events.filter(e=>e.visible!==false).map(({exceptions,...event})=>event),published};
  }
  if (method === 'POST' && ['/api/people','/api/calendar','/api/people/invitation'].includes(path) && !actor.admin) fail(403,'Только администратор');
  if (path === '/api/people/invitation' && method === 'POST') {
    const person=state.people.find(p=>p.id===input.id && p.active);
    requireValue(person?.phone && !person.telegram,'Выберите активного участника с номером и без привязки');
    if (input.revoke===true) {
      if (state.invitations) delete state.invitations[person.id];
      return {ok:true};
    }
    return issueInvitation(state,person);
  }
  if (path === '/api/people' && method === 'POST') {
    const existing=state.people.find(p=>p.id===input.id);
    const name=String(input.name||'').trim().slice(0,100);
    const groupName=String(input.groupName??existing?.groupName??'').trim();
    requireValue(!groupName || /^[\p{L}]{1,32}$/u.test(groupName),'Для группы укажите только имя без фамилии');
    const rawPhone=String(input.phone??existing?.phone??'').trim();
    const phone=rawPhone?normalizePhone(rawPhone):'';
    requireValue(phone!==null,'Укажите номер с кодом страны');
    requireValue(!phone || !state.people.some(p=>p!==existing&&p.phone===phone),'Этот номер уже есть в списке сотрудников');
    requireValue(existing || phone || !state.people.some(p=>normalizedName(p.name)===normalizedName(name)),'Карточка с таким именем уже есть. Выберите её в списке.');
    const revoke=input.unlink===true || (existing && existing.phone!==phone);
    const telegram=revoke?'':existing?.telegram||'';
    requireValue(name && (!telegram || /^\d{1,16}$/.test(telegram)), 'Укажите имя и числовой Telegram ID');
    requireValue(!telegram || !state.people.some(p=>p!==existing&&p.telegram===telegram),'Telegram ID уже привязан');
    const person={id:existing?.id || randomUUID(),name,groupName,phone,telegram,phoneVerified:revoke?null:existing?.phoneVerified||null,telegramVerified:revoke?null:existing?.telegramVerified||null,active:input.active!==false,closing:input.closing===true,
      roles:roles.filter(r=>input.roles?.includes(r.id)).map(r=>r.id)};
    if (existing) {
      if (existing.telegram && !person.telegram) state.history.push({type:'Telegram отвязан',personId:person.id,telegram:existing.telegram,at:new Date().toISOString()});
      Object.assign(existing,person);
    } else state.people.push(person);
    if ((telegram || !person.active) && state.invitations) delete state.invitations[person.id];
    return person;
  }
  if (path === '/api/calendar' && method === 'POST') {
    const existing=state.calendar.find(e=>e.id===input.id);
    if (input.originalDate) {
      requireValue(existing && validDate(input.originalDate) && isOccurrence(existing,input.originalDate), 'Событие отсутствует');
      existing.exceptions[input.originalDate]=input.cancelled?{cancelled:true,reason:String(input.reason||'').slice(0,200)}:eventFields(input);
      return existing;
    }
    const fields=eventFields(input);
    requireValue(!input.until || (validDate(input.until)&&input.until>=fields.date),'Проверьте дату окончания серии');
    const event={...fields,id:existing?.id||randomUUID(),weekly:input.weekly===true,until:input.until||'',exceptions:existing?.exceptions||{}};
    if (existing) Object.assign(existing,event); else state.calendar.push(event);
    return event;
  }
  const route=path.match(/^\/api\/weeks\/(\d{4}-\d{2}-\d{2})(?:\/(create|draft|publish|offer|respond|check|complete|late|remind|invite|suggest|actual|shift|share|item))?$/);
  if (!route) fail(404,'Маршрут не найден');
  const [,date,action]=route;
  requireValue(validDate(date) && new Date(date).getUTCDay()===0,'Выберите воскресенье');
  if (!action && method==='GET') return readWeek(state,date,actor);
  if (action==='share' && method==='GET') {
    if (!actor.admin) fail(403,'Только администратор');
    const week=state.weeks[date];
    requireValue(week?.version,'Сначала опубликуйте расписание');
    return shareWeek(state,week,date);
  }
  if (method!=='POST') fail(405,'Метод недоступен');
  if (['create','draft','publish','remind','invite','actual','shift','item'].includes(action) && !actor.admin) fail(403,'Только администратор');
  if (action==='create') {
    if (!state.weeks[date]) {
      const previous=state.weeks[addDays(date,-7)];
      if (input.copy && !previous) fail(400,'Предыдущая неделя отсутствует');
      const archived=archiveEntries.find(e=>e.date===input.archive);
      if (input.archive) requireValue(archived && date>todayIrkutsk(),'Для архива выберите будущее воскресенье');
      const source=archived?archiveDraft(archived):input.copy ? previous.draft : input.blank===true ? [] : roles.map(r=>({...r,people:state.repeating[r.id]||[]}));
      state.weeks[date]=newWeek(source,state);
      if (archived) state.weeks[date].archiveSource=archived.date;
    }
    else if (input.archive && state.weeks[date].archiveSource!==input.archive) fail(409,'На эту дату уже есть план');
    return readWeek(state,date,actor);
  }
  const week=state.weeks[date];
  if (!week) fail(404,'План отсутствует');
  if (action==='item') {
    const name=typeof input.name==='string'?input.name.trim().slice(0,100):'';
    const duration=input.duration;
    const type=input.type??'normal';
    requireValue(['normal','parallel','marker'].includes(type),'Выберите тип этапа');
    requireValue(name && typeof input.time==='string' && scheduleTime.test(input.time) && Number.isInteger(duration) &&
      (type==='marker'?duration===0:duration>=(type==='parallel'?0:1)) && secondsOf(input.time)+duration<=86400,'Проверьте название, время и длительность');
    requireValue(week.draft.length<100,'В плане уже 100 пунктов');
    const index=input.position===undefined?week.draft.length:input.position-1;
    requireValue(Number.isInteger(index)&&index>=0&&index<=week.draft.length,'Проверьте позицию этапа');
    requireValue(!week.draft.slice(index).some(row=>week.actual?.[row.id]?.started),'Нельзя изменить позиции начатых этапов');
    const id='extra-'+randomUUID();
    const people=input.people??[];
    const multiple=input.multiple!==false;
    requireValue(Array.isArray(people)&&new Set(people).size===people.length&&(multiple||people.length<=1)
      &&people.every(id=>eligible(state.people.find(p=>p.id===id),'extra-new')),'Проверьте состав назначения');
    const note=String(input.note??'').trim().slice(0,200);
    week.draft.splice(index,0,{id,name,time:input.time,duration:duration/60,people,multiple,
      fixed:false,required:input.required===true,...(type==='normal'?{}:type==='parallel'?{parallel:true}:{marker:true}),...(note?{note}:{})});
    if (input.repeat===true) week.touched[id]=people;
    return readWeek(state,date,actor);
  }
  if (action==='actual') {
    const row=week.published.find(r=>r.id===input.role);
    requireValue(row && row.duration>0 && ['started','ended'].includes(input.mark)
      && typeof input.time==='string' && scheduleTime.test(input.time),'Проверьте этап и фактическое время');
    week.actual ||= {};
    const actual=week.actual[row.id] ||= {plannedTime:row.time,plannedDuration:row.duration};
    const seconds=secondsOf(input.time);
    if (input.mark==='ended') requireValue(actual.started && seconds>=secondsOf(actual.started),'Окончание должно быть после начала');
    if (input.mark==='started' && actual.ended) requireValue(seconds<=secondsOf(actual.ended),'Начало должно быть до окончания');
    actual[input.mark]=input.time;
    return readWeek(state,date,actor);
  }
  if (action==='shift') {
    requireValue(Array.isArray(input.selected)&&input.selected.every(id=>week.draft.some(r=>r.id===id)),'Выберите пункты плана');
    try {week.draft=shiftPlan(week.draft,week.actual||{},input.selected,input.minutes);}
    catch (error) {if (error instanceof RangeError) fail(400,error.message); throw error;}
    return readWeek(state,date,actor);
  }
  if (action==='draft') {
    const existing=new Map(week.draft.map(r=>[r.id,r]));
    requireValue(Array.isArray(input.rows)&&input.rows.length<=existing.size&&new Set(input.rows.map(r=>r.id)).size===input.rows.length,'Некорректный список ролей');
    const retained=new Set(input.rows.map(row=>row.id));
    for (const id of existing.keys()) {
      if (retained.has(id)) continue;
      requireValue(!week.actual?.[id]?.started,'Начатый этап нельзя удалить');
      delete week.touched[id];
    }
    week.draft=input.rows.map((row,index)=>{
      const original=existing.get(row.id);
      const durationSeconds=Math.round(row.duration*60);
      const type=row.type??(original?.marker?'marker':original?.parallel?'parallel':'normal');
      requireValue(['normal','parallel','marker'].includes(type),'Выберите тип этапа');
      requireValue(original&&typeof row.time==='string'&&scheduleTime.test(row.time)
        &&typeof row.duration==='number'&&Math.abs(row.duration*60-durationSeconds)<1e-8
        &&(type==='marker'?durationSeconds===0:durationSeconds>=(type==='parallel'?0:1))&&secondsOf(row.time)+durationSeconds<=86400,'Проверьте время и длительность');
      const started=week.actual?.[row.id]?.started;
      requireValue(!started || (secondsOf(row.time)===secondsOf(original.time)&&row.duration===original.duration&&row.id===week.draft[index].id&&type===(original.marker?'marker':original.parallel?'parallel':'normal')),'Порядок и план начатого этапа защищены');
      requireValue(Array.isArray(row.people)&&new Set(row.people).size===row.people.length&&(original.multiple||row.people.length<=1),'Проверьте состав назначения');
      requireValue(row.people.every(id=>eligible(state.people.find(p=>p.id===id),row.id)),'У участника нет допуска к роли');
      if (row.stopRepeat === true) week.touched[row.id]=[];
      else if (typeof row.repeat === 'boolean') {
        if (row.repeat) week.touched[row.id]=row.people;
        else delete week.touched[row.id];
      }
      const note=String(row.note??original.note??'').trim().slice(0,200);
      const name=typeof row.name==='string'?row.name.trim().slice(0,100):original.name;
      requireValue(name,'Укажите название этапа');
      const next={...original,name,required:typeof row.required==='boolean'?row.required:original.required,time:secondsOf(row.time)===secondsOf(original.time)?original.time:row.time,duration:row.duration,people:row.people};
      if (type==='parallel') next.parallel=true;
      else if (original.parallel) delete next.parallel;
      if (type==='marker') next.marker=true;
      else if (original.marker) delete next.marker;
      if (note) next.note=note;
      else delete next.note;
      return next;
    });
    return readWeek(state,date,actor);
  }
  if (action==='publish') {
    if (JSON.stringify(week.published)===JSON.stringify(week.draft)) {
      Object.assign(state.repeating,week.touched);
      week.touched={};
      return readWeek(state,date,actor);
    }
    requireValue(week.draft.every(r=>r.people.every(id=>eligible(state.people.find(p=>p.id===id),r.id))),'Проверьте допуски назначенных участников');
    const waiting=week.draft.some(r=>{
      const old=week.published.find(p=>p.id===r.id);
      return roleStatus(r,week.responses[r.id])==='empty' || r.people.some(id=>old?.time!==r.time || old?.duration!==r.duration || week.responses[r.id]?.[id]!=='confirmed');
    });
    if (waiting && input.ack!==true) fail(409,'Есть роли без подтверждения. Подтвердите публикацию.');
    const changes=[];
    const priorCloser=week.published.find(row=>row.id==='close')?.people[0];
    const nextCloser=week.draft.find(row=>row.id==='close')?.people[0];
    if (priorCloser!==nextCloser) {
      for (const id of [priorCloser,nextCloser].filter(Boolean)) {
        delete week.checks[id];
        if (week.completed) delete week.completed[id];
      }
    }
    for (const role of week.draft) {
      const old=week.published.find(r=>r.id===role.id);
      const oldIds=old?.people||[];
      const timing=!!old&&(old.time!==role.time||old.duration!==role.duration);
      const responses=Object.create(null);
      for (const id of role.people) {
        const added=!oldIds.includes(id);
        const changed=added||timing;
        responses[id]=(role.id==='close'?!oldIds.includes(id):changed)?'pending':week.responses[role.id]?.[id]||'pending';
        if (changed && input.team!==true) notify(state,id,added?'Назначение':'Изменилось время',date,role.name,role.time);
      }
      week.personalChanges ||= {};
      for (const id of role.people) {
        if (week.personalChanges[id]) week.personalChanges[id]=week.personalChanges[id].filter(entry=>entry.role!==role.id);
      }
      for (const id of oldIds.filter(id=>!role.people.includes(id))) {
        const personal=week.personalChanges[id] ||= [];
        personal.push({role:role.id,name:role.name,
          text:role.people.length?'Назначение передано: '+role.people.map(pid=>state.people.find(p=>p.id===pid)?.name||'Участник').join(', '):'Назначение отменено'});
        if (input.team!==true) notify(state,id,role.people.length?'Вас заменили':'Назначение отменено',date,role.name);
      }
      if (!old||timing||old.note!==role.note||JSON.stringify(oldIds)!==JSON.stringify(role.people)) changes.push({role:role.id,text:role.name+' · '+role.time});
      week.responses[role.id]=responses;
    }
    Object.assign(state.repeating,week.touched);
    week.touched={};
    week.published=structuredClone(week.draft);
    week.version++;
    if (input.team===true) queueTeam(state,week,date);
    week.changes=changes;
    state.history.push({date,version:week.version,changes,at:new Date().toISOString()});
    return readWeek(state,date,actor);
  }
  const role=week.published.find(r=>r.id===input.role);
  if (!role) fail(404,'Опубликованная роль отсутствует');
  if (actor.admin && ['remind','invite'].includes(action)) {
    const person=state.people.find(p=>p.id===input.person);
    requireValue(eligible(person,role.id),'Нет допуска к роли');
    requireValue(action==='remind' ? week.responses[role.id]?.[person.id]==='pending' : (!role.people.length || role.people.some(id=>week.responses[role.id]?.[id]==='declined')) && !role.people.includes(person.id),
      'Действие недоступно для этого назначения');
    const type=action==='remind'?'Напоминание':'Приглашение откликнуться';
    if (!state.notifications.some(n=>n.personId===person.id&&n.type===type&&n.date===date&&n.role===role.name&&Date.now()-Date.parse(n.at)<60000)) notify(state,person.id,type,date,role.name);
    return {ok:true};
  }
  const person=actor.person;
  if (!eligible(person,role.id)) fail(403,'Нет допуска к роли');
  if (action==='offer') {
    requireValue(role.required!==false || role.parallel,'Пункт без назначения');
    const previous=week.offers[role.id]||[];
    requireValue(!input.active || ((!role.people.length||role.people.some(id=>week.responses[role.id]?.[id]==='declined'))&&!role.people.includes(person.id)),'Роль уже назначена');
    week.offers[role.id]=[...previous.filter(id=>id!==person.id),...(input.active===true?[person.id]:[])];
    return {ok:true};
  }
  if (!role.people.includes(person.id)) fail(403,'Можно ответить только за своё назначение');
  if (action==='respond') {
    requireValue(['confirmed','declined'].includes(input.response),'Выберите ответ');
    if (week.responses[role.id][person.id]!==input.response && input.response==='declined') notify(state,person.id,'Координатору',date,role.name+' · нужна замена');
    week.responses[role.id][person.id]=input.response;
  } else if (action==='complete') {
    requireValue(role.id==='close'&&checklist.every((_,i)=>week.checks[person.id]?.[i]),'Сначала отметьте все обязательные пункты');
    week.completed ||= {};
    if (!week.completed[person.id]) {
      const completed={at:new Date().toISOString(),personId:person.id};
      week.completed[person.id]=completed;
      state.history.push({...completed,date,type:'Обход завершён'});
    }
    return {ok:true,completed:week.completed[person.id]};
  } else if (action==='check') {
    requireValue(role.id==='close'&&Number.isInteger(input.index)&&input.index>=0&&input.index<checklist.length,'Чек-лист недоступен');
    requireValue(!week.completed?.[person.id],'Обход уже завершён');
    week.checks[person.id] ||= {};
    if (input.done===true) week.checks[person.id][input.index] ||= new Date().toISOString();
    else delete week.checks[person.id][input.index];
  } else if (action==='late' || action==='suggest') {
    const candidate=state.people.find(p=>p.id===input.person);
    if (action==='suggest') requireValue(candidate?.id!==person.id&&!role.people.includes(candidate?.id)&&eligible(candidate,role.id),'Нет допуска к роли');
    const message=role.name+(action==='late'?' · задерживается':' · предложена замена: '+candidate.name);
    if (!state.notifications.some(n=>n.personId===person.id&&n.date===date&&n.role===message)) notify(state,person.id,'Координатору',date,message);
  } else fail(403,'Действие недоступно');
  return {ok:true};
}

async function body(req,limit=100000) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) fail(415,'Ожидается JSON');
  let raw='';
  for await (const chunk of req) {
    raw+=chunk;
    if (raw.length>limit) fail(413,'Запрос слишком большой');
  }
  try {
    const value=JSON.parse(raw);
    if (value && typeof value==='object' && !Array.isArray(value)) return value;
  } catch {}
  fail(400,'Некорректный JSON');
}
const staticFiles={'/':'index.html','/mini':'index.html','/mini/':'index.html','/app.js':'app.js','/schedule.js':'schedule.js','/style.css':'style.css'};
const mime={html:'text/html',js:'text/javascript',css:'text/css'};
const attempts=new Map();
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  try {
    const url=new URL(req.url,'http://localhost');
    if (Object.hasOwn(staticFiles,url.pathname) && req.method==='GET') {
      const file=staticFiles[url.pathname];
      res.setHeader('Content-Type',mime[file.split('.').at(-1)]+'; charset=utf-8');
      return res.end(readFileSync(new URL('./public/'+file,import.meta.url)));
    }
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    if (url.pathname==='/api/config' && req.method==='GET') return res.end(JSON.stringify({demo,botUrl:links.bot}));
    const input=req.method==='POST'?await body(req,url.pathname==='/api/archive/document'?Math.ceil(pdfMaxBytes/3)*4+1024:undefined):{};
    if (url.pathname==='/api/logout' && req.method==='POST') {
      const current=req.headers.cookie?.match(/(?:^|; )crm_session=([a-f0-9]+)/)?.[1];
      sessions.delete(current);
      const marker=demo?demoSignedOut:'';
      res.setHeader('Set-Cookie','crm_session='+marker+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ (demo?'28800':'0') +(process.env.SECURE_COOKIES==='1'?'; Secure':''));
      return res.end('{"ok":true}');
    }
    if (url.pathname==='/api/login' && req.method==='POST') {
      const key=req.socket.remoteAddress, now=Date.now();
      const last=attempts.get(key);
      if (last && last.until>now && last.count>=10) fail(429,'Попробуйте войти через минуту');
      if (!demo && (!password || typeof input.password!=='string' || !equal(Buffer.from(input.password),Buffer.from(password)))) {
        attempts.set(key,last?.until>now?{...last,count:last.count+1}:{until:now+60000,count:1});
        fail(401,'Неверный пароль');
      }
      attempts.delete(key);
      for (const [id,expiry] of sessions) if (expiry<=now) sessions.delete(id);
      const id=randomBytes(32).toString('hex');
      sessions.set(id,now+8*3600000);
      res.setHeader('Set-Cookie','crm_session='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'+(process.env.SECURE_COOKIES==='1'?'; Secure':''));
      return res.end('{"ok":true}');
    }
    if (!['GET','POST'].includes(req.method)) fail(405,'Метод недоступен');
    const write=req.method==='POST'&&url.pathname!=='/api/archive/import-preview';
    if (write) db.exec('BEGIN IMMEDIATE');
    let result;
    try {
      const state=JSON.parse(get.get().body);
      result=api(state,identity(req,state),req.method,url,input);
      if (write) {
        save.run(JSON.stringify(state));
        db.exec('COMMIT');
      }
    } catch (error) {
      if (write) db.exec('ROLLBACK');
      throw error;
    }
    if (url.pathname==='/api/archive/document' && req.method==='GET' && result.pdf) {
      res.setHeader('Content-Type','application/pdf');
      res.setHeader('Content-Security-Policy','sandbox');
      res.setHeader('Content-Disposition',`inline; filename="${result.filename}"`);
      return res.end(result.pdf);
    }
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode=error.status||500;
    if (!error.status) console.error(error);
    res.end(JSON.stringify({error:error.status?error.message:'Ошибка сервера'}));
  }
});
server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('CRM слушает порт '+server.address().port));
