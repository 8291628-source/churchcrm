import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHmac} from 'node:crypto';

async function server(t,env) {
  const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,...env,PORT:'0',HOST:'127.0.0.1'},stdio:['ignore','pipe','inherit']});
  const stopped=once(child,'exit');
  let origin;
  try {
    origin=await Promise.race([
      once(child.stdout,'data').then(([data])=>{
        const port=String(data).match(/порт (\d+)/)?.[1];
        assert.ok(port);
        return 'http://127.0.0.1:'+port;
      }),
      stopped.then(()=>{throw new Error('Сервер завершился при запуске');})
    ]);
  } catch (error) {child.kill();throw error;}
  const close=async()=>{if(child.exitCode===null&&child.signalCode===null) child.kill();await stopped;};
  t.after(close);
  return {origin,close, async api(path,data,person,expected=200,extra={}) {
    const headers=new Headers(extra);
    if(person) headers.set('x-demo-person',person);
    if(data) headers.set('content-type','application/json');
    const response=await fetch(origin+path,{headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
    const result=await response.json();
    assert.equal(response.status,expected,JSON.stringify(result));
    return {result,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }};
}
const first='/api/weeks/2026-12-06';
const next='/api/weeks/2026-12-13';
async function temp(t) {
  const dir=await mkdtemp(join(tmpdir(),'churchcrm-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'test.sqlite');
}

function contact(update_id,id,phone,owner=id) {
  return {update_id,message:{from:{id},chat:{id,type:'private'},contact:{user_id:owner,phone_number:phone}}};
}
function sessionHeaders(token,id,age=0) {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)-age),user:JSON.stringify({id})});
  const key=createHmac('sha256','WebAppData').update(token).digest();
  params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
  return {'x-telegram-init':params.toString()};
}

test('черновик, публикация, отклик, ответ, замена, повтор и перезапуск',async t=>{
  const DB_PATH=await temp(t);
  const instance=await server(t,{DEMO:'1',DB_PATH});
  const {api}=instance;
  const participant='demo-1', closer='demo-5';
  const {result:{week:{draft}}}=await api(first);
  assert.deepEqual((await api(first,null,participant)).result.week.published,[]);
  await api(first+'/publish',{},null,409);
  await api(first+'/publish',{ack:true});
  await api(first+'/offer',{role:'close',active:true},participant,403);
  const publicWeek=await api(first,null,participant);
  assert.equal(publicWeek.result.week.published.find(r=>r.id==='close').checks,undefined);
  await api(first+'/offer',{role:'clean',active:true},participant);
  const afterOffer=(await api(first)).result.week;
  assert.deepEqual(afterOffer.offers.clean,[participant]);
  assert.deepEqual(afterOffer.published.find(r=>r.id==='clean').people,[]);
  await api(first+'/respond',{role:'clean',response:'confirmed'},participant,403);
  const invalid=draft.map(r=>r.id==='close'?{...r,people:[participant]}:r);
  await api(first+'/draft',{rows:invalid},null,400);
  const edited=draft.map(r=>r.id==='close'?{...r,people:[closer]}:r.id==='clean'?{...r,people:[participant],repeat:true}:r);
  await api(first+'/draft',{rows:edited});
  assert.deepEqual((await api(first,null,closer)).result.week.published.find(r=>r.id==='close').people,[]);
  await api(first+'/publish',{ack:true});
  await api(first+'/respond',{role:'clean',response:'confirmed'},'demo-2',403);
  await api(first+'/respond',{role:'clean',response:'confirmed'},participant);
  await api(first+'/respond',{role:'close',response:'confirmed'},closer);
  for(let index=0;index<4;index++) await api(first+'/check',{role:'close',index,done:true},closer);
  assert.equal(Object.keys((await api(first,null,closer)).result.week.published.find(r=>r.id==='close').checks).length,4);
  await api(first+'/check',{role:'close',index:4,done:true},closer);
  assert.equal(Object.keys((await api(first,null,closer)).result.week.published.find(r=>r.id==='close').checks).length,5);
  await api(first+'/respond',{role:'clean',response:'declined'},participant);
  await api(next+'/create',{});
  assert.deepEqual((await api(next)).result.week.draft.find(r=>r.id==='clean').people,[participant]);
  const replacement=edited.map(r=>r.id==='clean'?{...r,people:['demo-2'],repeat:false}:r);
  await api(first+'/draft',{rows:replacement});
  await api(first+'/publish',{ack:true});
  const before=(await api('/api/bootstrap')).result.notifications;
  assert.ok(before.some(n=>n.type==='Координатору'));
  assert.ok(before.some(n=>n.type==='Вас заменили'&&n.personId===participant));
  assert.ok(before.some(n=>n.type==='Назначение'&&n.role==='Уборка'&&n.personId==='demo-2'));
  assert.ok(before.some(n=>n.status==='Личная доставка недоступна'));
  await api(first+'/publish',{ack:true});
  assert.equal((await api('/api/bootstrap')).result.notifications.length,before.length);
  assert.deepEqual((await api(next)).result.week.draft.find(r=>r.id==='clean').people,[participant]);
  await api(first+'/respond',{role:'clean',response:'confirmed'},'demo-2');
  await instance.close();
  const resumed=await server(t,{DEMO:'1',DB_PATH});
  assert.equal((await resumed.api(first,null,'demo-2')).result.week.published.find(r=>r.id==='clean').ownResponse,'confirmed');
});

test('серия календаря и перенос отдельного события с разграничением прав',async t=>{
  const {api}=await server(t,{DEMO:'1',DB_PATH:await temp(t)});
  const query='/api/calendar?from=2026-12-12&to=2027-02-06';
  const prior=(await api(query,null,'demo-1')).result;
  assert.equal(prior.series,undefined);
  assert.ok(prior.events.some(e=>e.id==='alpha'&&e.date==='2027-01-23'&&e.cancelled));
  assert.ok(prior.events.some(e=>e.id==='alpha'&&e.date==='2027-01-30'&&!e.cancelled));
  assert.ok(!prior.events.some(e=>e.id==='alpha'&&e.date==='2026-12-19'));
  const change={id:'alpha',originalDate:'2027-01-30',date:'2027-01-31',title:'Альфа',category:'church',mode:'tbd'};
  await api('/api/calendar',change,'demo-1',403);
  await api('/api/calendar',change);
  const updated=(await api(query,null,'demo-1')).result.events;
  assert.ok(updated.some(e=>e.id==='alpha'&&e.date==='2027-01-31'&&e.mode==='tbd'));
  assert.ok(!updated.some(e=>e.id==='alpha'&&e.date==='2027-01-30'));
  assert.ok(updated.some(e=>e.id==='alpha'&&e.date==='2027-02-06'));
});

test('сессия администратора и проверка подписи и срока Telegram',async t=>{
  const token='synthetic-test-token', password='synthetic-test-password';
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'0',DB_PATH,TELEGRAM_BOT_TOKEN:token,ADMIN_PASSWORD:password});
  await api('/api/bootstrap',null,null,401);
  const {cookie}=await api('/api/login',{password});
  await api('/api/people',{name:'Тестовый участник',phone:'+79000000011',active:true,roles:[]},null,200,{cookie});
  const {botStore}=await import('./deliver.mjs');
  const {acceptUpdate}=await import('./bot-state.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>acceptUpdate(s,contact(1,12345,'+79000000011')));
  const signed=age=>{
    const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)-age),user:'{"id":12345}'});
    const data=[...params].map(([key,value])=>key+'='+value).join('\n');
    const key=createHmac('sha256','WebAppData').update(token).digest();
    params.set('hash',createHmac('sha256',key).update(data).digest('hex'));
    return params.toString();
  };
  const init=signed(10);
  const identity=await api('/api/bootstrap',null,null,200,{'x-telegram-init':init});
  assert.equal(identity.result.person,'Тестовый участник');
  assert.equal(identity.result.admin,false);
  await api('/api/bootstrap',null,null,401,{'x-telegram-init':signed(7200)});
  await api('/api/bootstrap',null,null,401,{'x-telegram-init':init.replace('12345','12346')});
});

test('скрытые события доступны только администратору',async t=>{
  const {api}=await server(t,{DEMO:'1',DB_PATH:await temp(t)});
  await api('/api/calendar',{title:'Скрытое событие',date:'2026-12-10',category:'youth',mode:'all',visible:false});
  const path='/api/calendar?from=2026-12-07&to=2026-12-13';
  assert.ok((await api(path)).result.events.some(e=>e.title==='Скрытое событие'));
  assert.ok(!(await api(path,null,'demo-1')).result.events.some(e=>e.title==='Скрытое событие'));
});

test('чистая рабочая БД, однократное создание и сохранение заполненной БД',async t=>{
  const DB_PATH=await temp(t);
  const env={DEMO:'0',DB_PATH,ADMIN_PASSWORD:'fake-admin'};
  let instance=await server(t,env);
  let {cookie}=await instance.api('/api/login',{password:env.ADMIN_PASSWORD});
  let headers={cookie};
  const get=()=>instance.api(first,null,null,200,headers).then(x=>x.result);
  assert.deepEqual((await get()).people,[]);
  assert.equal((await get()).firstWeek,true);
  await instance.api(first+'/create',{copy:true},null,400,headers);
  const creates=await Promise.all([1,2].map(()=>instance.api(first+'/create',{},null,200,headers)));
  assert.deepEqual(creates[0].result,creates[1].result);
  assert.equal((await get()).week.version,0);
  assert.deepEqual((await get()).week.draft.flatMap(r=>r.people),[]);
  await instance.api('/api/people',{name:'Первый участник',phone:'+79000000012'},null,200,headers);
  await instance.close();
  instance=await server(t,env);
  ({cookie}=await instance.api('/api/login',{password:env.ADMIN_PASSWORD}));
  headers={cookie};
  assert.equal((await get()).people[0].name,'Первый участник');
  assert.equal((await get()).firstWeek,false);
  assert.equal((await instance.api(next,null,null,200,headers)).result.hasPrevious,true);
  const copied=(await instance.api(next+'/create',{copy:true},null,200,headers)).result.week;
  for (const key of ['responses','offers','checks']) assert.deepEqual(copied[key],{});
});

test('собственный контакт, отзыв, offset и вход в Mini App',async t=>{
  const {botStore,poll,verifyBot}=await import('./deliver.mjs');
  const DB_PATH=await temp(t), token='123:fake_test_key', password='fake-admin';
  const {api}=await server(t,{DEMO:'0',DB_PATH,ADMIN_PASSWORD:password,TELEGRAM_BOT_TOKEN:token});
  const {cookie}=await api('/api/login',{password});
  const add=async(name,phone,active=true)=> (await api('/api/people',{name,phone,active},null,200,{cookie})).result;
  const person=await add('Первый','8 (900) 000-00-21');
  await add('Второй','+79000000022');
  await add('Отключённый','+79000000023',false);
  await api('/api/people',{name:'Дубликат',phone:'+79000000021'},null,400,{cookie});
  const invitation=(await api('/api/people/invitation',{id:person.id},null,200,{cookie})).result;
  const code=new URL(invitation.url).searchParams.get('start');
  const signed=id=>sessionHeaders(token,id);
  await api('/api/bootstrap',null,null,403,signed(1234));
  let store=botStore(DB_PATH);
  await verifyBot(store,async(method,payload)=>{
    assert.equal(method,'getMe');
    assert.deepEqual(payload,{});
    return {status:200,data:{ok:true,result:{username:'brkcrmbot'}}};
  });
  assert.ok(store.read().bot.lastSuccess);
  assert.ok(!JSON.stringify(store.read()).includes(code));
  store.transaction(s=>{s.people.find(p=>p.id===person.id).telegram='1234';});
  await api('/api/bootstrap',null,null,403,signed(1234));
  const updates=[
    {update_id:1,message:{from:{id:1234},chat:{id:1234,type:'private'},text:'/start '+code}},
    contact(2,2000,'79000000022',1234),
    contact(3,1234,'79000000021'),
    contact(4,1235,'+79000000021'),
    contact(5,3333,'+79000000023'),
    contact(6,4444,'+79000000024')
  ];
  await poll(store,async(method,payload)=>{
    assert.equal(method,'getUpdates');
    assert.equal(payload.offset,0);
    return {status:200,data:{ok:true,result:updates}};
  },0);
  store.close();
  store=botStore(DB_PATH);
  t.after(()=>store.close());
  await poll(store,async(_,payload)=>{
    assert.equal(payload.offset,7);
    return {status:200,data:{ok:true,result:updates}};
  },0);
  const own=(await api('/api/bootstrap',null,null,200,signed(1234))).result;
  assert.equal(own.person,'Первый');
  assert.doesNotMatch(JSON.stringify(own),/79000000021/);
  for (const id of [2000,1235,3333,4444]) {
    await api(first,null,null,403,signed(id));
    await api('/api/calendar?from=2026-12-01&to=2026-12-30',null,null,403,signed(id));
  }
  await api('/api/calendar',{title:'Нет доступа'},null,403,signed(1234));
  await api('/api/people/invitation',{id:person.id},null,403,signed(1234));
  await api('/api/people',{id:person.id,name:person.name,phone:'+79000000025'},null,200,{cookie});
  await api('/api/bootstrap',null,null,403,signed(1234));
  await assert.rejects(poll(store,async()=>({status:409,data:{}})),/Конфликт Telegram/);
});

test('доставка на имитации Telegram, 429, 403 и неоднозначный таймаут',async t=>{
  const {botStore,deliver}=await import('./deliver.mjs');
  const DB_PATH=await temp(t);
  await server(t,{DEMO:'0',DB_PATH});
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>{
    s.people.push({id:'person',telegram:'1234',active:true,phone:'+79000000015',phoneVerified:'+79000000015',telegramVerified:'1234'});
    s.notifications.push(...['a','b','c'].map(id=>({id,personId:'person',telegram:'1234',status:'Ожидает отправки',date:'2026-12-06',role:'Звук',type:'Назначение'})));
  });
  const targets={targets:['1234']};
  const denied=async()=>({status:403,data:{}});
  await deliver(store,async()=>({status:429,data:{parameters:{retry_after:10}}}),targets);
  const snapshot=store.read();
  assert.ok(snapshot.bot.retryAfter>Date.now());
  assert.equal(await deliver(store,denied,targets),false);
  store.transaction((s,b)=>{b.retryAfter=0;s.notifications[0].retryAfter=0;});
  await deliver(store,async(method,body)=>{
    assert.equal(method,'sendMessage');
    assert.equal(body.chat_id,'1234');
    return {status:200,data:{ok:true}};
  },targets);
  await deliver(store,denied,targets);
  await deliver(store,async()=>{throw new Error('test timeout');},targets);
  assert.deepEqual(store.read().notifications.map(n=>n.status),['Принято Telegram','Личная доставка недоступна','Доставка не подтверждена']);
  assert.equal(await deliver(store,denied,targets),false);
});

test('TLS транспорта подключается к loopback и отклоняет неподтверждённый ответ',async t=>{
  const {createServer}=await import('node:net');
  const {telegramTransport}=await import('./telegram-transport.mjs');
  let connected=false;
  const proxy=createServer(socket=>{connected=true;socket.end('invalid TLS');});
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  t.after(()=>proxy.close());
  await assert.rejects(telegramTransport('123:fake',proxy.address().port)('getMe',{}),/форвард/);
  assert.equal(connected,true);
});

test('колокольчик, прочтение без изменения доставки и выход',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const get=()=>api('/api/bootstrap').then(x=>x.result);
  await api(first+'/publish',{ack:true});
  const before=await get();
  assert.ok(before.inbox.unread>=2);
  await api('/api/inbox/read',{ids:[]},'demo-1',403);
  const id=before.inbox.items[0].id;
  await api('/api/inbox/read',{ids:[id]});
  await api('/api/inbox/read',{ids:[id]});
  assert.equal((await get()).inbox.unread,before.inbox.unread-1);
  await api(first+'/late',{role:'sound'},'demo-1');
  await api('/api/inbox/read',{ids:[],through:before.inbox.through});
  const after=await get();
  assert.equal(after.inbox.unread,1);
  assert.deepEqual(after.notifications.slice(1),before.notifications);
  await api('/api/inbox/read',{ids:[],through:after.inbox.through});
  assert.equal((await get()).inbox.unread,0);
  const logout=await api('/api/logout',{});
  await api('/api/bootstrap',null,null,401,{cookie:logout.cookie});
});

test('общий план для всех и личный обход с сохранением прогресса и заменой',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const A='demo-5',B='demo-2',C='demo-6';
  const {botStore}=await import('./deliver.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>{
    const replacement=s.people.find(p=>p.id===B);
    replacement.closing=true;
    replacement.roles.push('close');
  });
  const published=async person=>(await api(first,null,person)).result.week.published;
  const close=async person=>(await published(person)).find(row=>row.id==='close');
  const mark=(person,index,status=200)=>api(first+'/check',{role:'close',index,done:true},person,status);
  const complete=(person,status=200)=>api(first+'/complete',{role:'close'},person,status);
  const rows=(await api(first)).result.week.draft.map(r=>({...r,people:r.id==='close'?[A]:r.id==='sound'?[B]:[],note:'Служебное примечание'}));
  await api(first+'/draft',{rows});
  assert.deepEqual(await published(A),[]);
  await api(first+'/publish',{ack:true});
  for (const person of [A,B,C]) {
    const plan=await published(person);
    assert.ok(plan.some(row=>row.id==='close'));
    assert.ok(plan.every(row=>!Object.hasOwn(row,'note')));
  }
  assert.equal((await close(A)).checklist.length,5);
  for (const person of [B,C]) {
    assert.equal((await close(person)).checks,undefined);
    assert.equal((await close(person)).checklist,undefined);
    await mark(person,0,403);
    await complete(person,403);
  }
  for(let i=0;i<3;i++) await mark(A,i);
  await complete(A,400);
  const cosmetic=rows.map(r=>r.id==='close'?{...r,note:'Обновление заметки'}:r);
  await api(first+'/draft',{rows:cosmetic});
  await api(first+'/publish',{ack:true});
  assert.equal(Object.keys((await close(A)).checks).length,3);
  for(let i=3;i<5;i++) await mark(A,i);
  const [done,repeat]=await Promise.all([complete(A),complete(A)]);
  assert.equal(done.result.completed.personId,A);
  assert.deepEqual(repeat.result,done.result);
  assert.equal(store.read().history.filter(row=>row.type==='Обход завершён').length,1);
  await api(first+'/draft',{rows:cosmetic.map(r=>r.id==='close'?{...r,people:[B]}:r)});
  assert.equal(Object.keys((await close(A)).checks).length,5);
  await api(first+'/publish',{ack:true});
  assert.equal((await close(A)).checks,undefined);
  await mark(A,1,403);
  await complete(A,403);
  assert.deepEqual((await close(B)).checks,{});
  assert.equal((await close(B)).completed,null);
  assert.equal(store.read().history.filter(row=>row.type==='Обход завершён').length,1);
});

test('бот подтверждает привязку и отправляет кнопку открытия один раз на update_id',async t=>{
  const {botStore,poll,deliver}=await import('./deliver.mjs');
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const invite=await api('/api/people/invitation',{id:'demo-1'});
  const code=new URL(invite.result.url).searchParams.get('start');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  const message=(id,text)=>({from:{id},chat:{id,type:'private'},text});
  const call=async()=>({status:200,data:{ok:true,result:[{update_id:3,message:message(12345,'/start '+code)},contact(4,12345,'79000000001')]}});
  await poll(store,call,0);
  await poll(store,call,0);
  const sent=[];
  const send=async(method,payload)=>{
    assert.equal(method,'sendMessage');
    sent.push(payload);
    return {status:200,data:{ok:true}};
  };
  await deliver(store,send,{targets:[]});
  await deliver(store,send,{targets:[]});
  assert.equal(await deliver(store,send,{targets:[]}),false);
  assert.equal(sent.length,2);
  assert.match(sent[0].text,/Подтвердите свой номер/);
  assert.equal(sent[0].reply_markup.keyboard[0][0].request_contact,true);
  assert.match(sent[1].text,/Номер подтверждён/);
  assert.equal(sent[1].reply_markup.inline_keyboard[0][0].web_app.url,'https://crm.shinebonus.ru/mini');
});

test('новый шаблон сохраняет секунды, параллельность и прежнюю опубликованную неделю',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const {botStore}=await import('./deliver.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>{
    const week=s.weeks['2026-12-06'];
    week.draft=[{id:'pulpit',time:'15:43',duration:10,name:'Вынос кафедры',people:['demo-1'],multiple:false,fixed:false}];
    week.published=structuredClone(week.draft);
    week.version=1;
    week.responses={pulpit:{'demo-1':'confirmed'}};
    s.repeating.pulpit=['demo-1'];
  });
  const old=(await api(first)).result.week;
  const fresh=(await api(next+'/create',{})).result.week;
  const find=id=>fresh.draft.find(row=>row.id===id);
  assert.equal(find('pulpit').duration,0.5);
  assert.deepEqual(find('pulpit').people,['demo-1']);
  assert.equal(find('camera').duration,0);
  assert.equal(find('camera').parallel,true);
  assert.equal(find('sermon').time,'15:43:30');
  assert.equal(find('tea').time,find('games').time);
  assert.notEqual(find('doors').time,find('opening').time);
  assert.equal(find('break').required,false);
  assert.deepEqual((await api(first)).result.week,old);
  await api(first+'/draft',{rows:old.draft.map(row=>({...row,note:'Рабочая запись'}))});
  assert.deepEqual((await api(first)).result.week.published,old.published);
});

test('текст для группы читает только опубликованный план и утверждённые имена',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH,CHURCHCRM_PUBLIC_URL:'https://church.example.test'});
  await api(first+'/share',null,null,400);
  const {result: before}=await api('/api/bootstrap');
  const person=before.people.find(p=>p.id==='demo-1');
  await api('/api/people',{...person,groupName:'Имя Фамилия'},null,400);
  await api(first+'/publish',{ack:true});
  await api(first+'/share',null,'demo-1',403);
  const {result: share}=await api(first+'/share');
  assert.match(share.text,/Мирон(?! Лесовой)/);
  assert.doesNotMatch(share.text,/Лесовой|Рабочая запись/);
  assert.match(share.text,/https:\/\/church.example.test\/mini\?week=2026-12-06$/);
  assert.match(share.text,/Открытые обязательные роли/);
  const {result:{week}}=await api(first);
  await api(first+'/draft',{rows:week.draft.map(row=>row.id==='sound'?{...row,time:'13:46',note:'Рабочая запись'}:row)});
  assert.deepEqual((await api(first+'/share')).result,share);
  assert.equal((await api(first,null,'demo-1')).result.week.published.find(row=>row.id==='sound').time,'13:45');
  const journal=(await api('/api/bootstrap')).result.notifications;
  await api(first+'/share');
  assert.deepEqual((await api('/api/bootstrap')).result.notifications,journal);
});

test('факт не меняет опубликованное время, сдвиг сохраняет секунды и защищает этапы',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  await api(first+'/publish',{ack:true});
  await api(first+'/actual',{role:'soundcheck',mark:'started',time:'14:00'},'demo-1',403);
  await api(first+'/actual',{role:'soundcheck',mark:'ended',time:'15:15'},null,400);
  await api(first+'/actual',{role:'soundcheck',mark:'started',time:'14:00'});
  await api(first+'/actual',{role:'soundcheck',mark:'ended',time:'15:15'});
  await api(first+'/actual',{role:'opening',mark:'started',time:'15:10'});
  const before=(await api(first)).result.week;
  const {secondsOf}=await import('./public/schedule.js');
  const fact=before.actual.soundcheck;
  assert.equal(secondsOf(fact.ended)-secondsOf(fact.plannedTime)-fact.plannedDuration*60,900);
  await api(first+'/shift',{selected:['soundcheck','doors','opening','sermon'],minutes:15});
  const after=(await api(first)).result.week;
  assert.deepEqual(after.actual,before.actual);
  assert.deepEqual(after.published,before.published);
  for (const id of ['soundcheck','doors','opening']) {
    assert.equal(after.draft.find(r=>r.id===id).time,before.draft.find(r=>r.id===id).time);
  }
  assert.equal(after.draft.find(r=>r.id==='sermon').time,'15:58:30');
  await api(first+'/draft',{rows:after.draft.map(r=>r.id==='soundcheck'?{...r,time:'14:15'}:r)},null,400);
  const series=(await api('/api/calendar?from=2026-12-01&to=2027-01-30',null,'demo-1')).result.events;
  const alpha=series.filter(e=>e.title==='Альфа');
  assert.ok(alpha.every(e=>e.category==='youth'));
  assert.ok(alpha.some(e=>e.date==='2027-01-23'&&e.cancelled));
  assert.ok(alpha.some(e=>e.date==='2027-01-30'&&!e.cancelled));
  assert.equal(series.find(e=>e.id==='main').category,'church');
});

test('URL выдаётся для новых кнопок Telegram и новых приглашений из конфигурации',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH,TELEGRAM_BOT_USERNAME:'TestAssemblyBot'});
  const invitation=(await api('/api/people/invitation',{id:'demo-1'})).result;
  assert.equal(new URL(invitation.url).pathname,'/TestAssemblyBot');
  const {botStore,deliver}=await import('./deliver.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction((_,bot)=>{bot.replies=[{id:'start-1',telegram:'123',text:'Откройте расписание',status:'Ожидает отправки'}];});
  const prior=process.env.CHURCHCRM_PUBLIC_URL;
  process.env.CHURCHCRM_PUBLIC_URL='https://pilot.example.test';
  try {
    await deliver(store,async(method,payload)=>{
      assert.equal(method,'sendMessage');
      assert.equal(payload.reply_markup.inline_keyboard[0][0].web_app.url,'https://pilot.example.test/mini');
      return {status:200,data:{ok:true}};
    },{targets:[]});
    assert.deepEqual(store.read().bot.replies,[]);
  } finally {
    if (prior===undefined) delete process.env.CHURCHCRM_PUBLIC_URL;
    else process.env.CHURCHCRM_PUBLIC_URL=prior;
  }
});

test('выпуск версии всей допущенной команде, даже без назначений',async t=>{
  const DB_PATH=await temp(t), token='fake-test-token', password='fake-admin';
  const {api}=await server(t,{DEMO:'0',DB_PATH,TELEGRAM_BOT_TOKEN:token,ADMIN_PASSWORD:password,
    TELEGRAM_SEND_ENABLED:'1',TELEGRAM_TEAM_SEND_ENABLED:'1',TELEGRAM_PILOT_CHAT_ID:''});
  const {cookie}=await api('/api/login',{password});
  const admin={cookie};
  const add=async(name,phone,active=true)=>(await api('/api/people',{name,phone,active,roles:['sound']},null,200,admin)).result;
  const a=await add('Первый сотрудник','+79000000031');
  const b=await add('Второй сотрудник','+79000000032');
  await add('Отключён','+79000000033',false);
  const {botStore,deliver}=await import('./deliver.mjs');
  const {acceptUpdate}=await import('./bot-state.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction((s,bot)=>{
    for (let i=1;i<=4;i++) acceptUpdate(s,contact(i,1000+i,'7900000003'+i));
    bot.replies=[];
  });
  const created=(await api(first+'/create',{},null,200,admin)).result;
  assert.equal(created.recipientCount,2);
  const {draft}=created.week;
  await api(first+'/draft',{rows:draft.map(row=>row.id==='sound'?{...row,people:[a.id]}:row)},null,200,admin);
  assert.equal(store.read().notifications.length,0);
  const issue=()=>api(first+'/publish',{ack:true,team:true},null,200,admin);
  await api(first+'/publish',{ack:true},null,200,admin);
  const oldCount=store.read().notifications.length;
  await Promise.all([issue(),issue()]);
  assert.equal(store.read().notifications.length,oldCount);
  await api(first+'/draft',{rows:draft.map(row=>row.id==='sound'?{...row,time:'13:45:15',people:[a.id]}:row)},null,200,admin);
  const beforeRelease=store.read().notifications.length;
  await Promise.all([issue(),issue()]);
  const rows=store.read().notifications.slice(beforeRelease);
  assert.deepEqual(rows.map(row=>row.personId).sort(),[a.id,b.id].sort());
  assert.equal(rows[0].text,rows[1].text);
  assert.match(rows[0].text,/13:45/);
  assert.doesNotMatch(rows[0].text,/79000000031|Первый сотрудник/);
  const signed=sessionHeaders(token,1002);
  const week=(await api(first,null,null,200,signed)).result.week;
  assert.equal(week.version,2);
  assert.ok(week.published.every(row=>row.people.every(p=>!p.own)));
  await api('/api/people',{id:b.id,name:b.name,phone:b.phone,active:false},null,200,admin);
  await api(first,null,null,403,signed);
  const sent=[];
  const send=async(_,payload)=>{sent.push(payload);return {status:200,data:{ok:true}};};
  await deliver(store,send,{targets:[],team:true});
  await deliver(store,send,{targets:[],team:true});
  assert.equal(sent.length,1);
  assert.equal(sent[0].chat_id,'1001');
  assert.match(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,/week=2026-12-06/);
  assert.match(store.read().notifications.find(row=>row.teamPublication&&row.personId===b.id).reason,/отозван/);
  const changedRows=(await api(first,null,null,200,admin)).result.week.draft.map(row=>row.id==='sound'?{...row,time:'13:46',people:[]}:row);
  await api(first+'/draft',{rows:changedRows},null,200,admin);
  await issue();
  assert.equal(store.read().notifications.length,beforeRelease+3);
  assert.match(store.read().notifications.at(-1).text,/Расписание обновлено · версия 3/);
  store.transaction(s=>s.notifications.unshift({
    id:'legacy-team',team:true,status:'Ожидает отправки',personId:a.id,telegram:'1001',text:'Старое задание'
  }));
  await deliver(store,send,{targets:[],team:true});
  await deliver(store,send,{targets:[],team:true});
  assert.equal(sent.length,2);
  assert.equal(store.read().notifications[0].status,'Ожидает отправки');
});

test('архив изолирован, PDF требует подтверждения и копирует секунды без назначений',async t=>{
  const {api,origin}=await server(t,{DEMO:'1',DB_PATH:await temp(t)});
  const list=()=>api('/api/archive').then(response=>response.result.entries);
  await api('/api/archive',null,'demo-1',403);
  const archive=await list();
  assert.deepEqual(archive.map(e=>e.date),['2026-11-22','2026-11-29','2026-12-06']);
  assert.match(archive[2].sourceDateNote,/2027/);
  const pdf={date:'2026-12-06',filename:'6 December 2027.pdf',data:Buffer.from('%PDF-1.7\n%%EOF').toString('base64')};
  await api('/api/archive/document',pdf,null,400);
  await api('/api/archive/document',{...pdf,confirm:true,data:'bm90IFBERg=='},null,400);
  await api('/api/archive/document',{...pdf,confirm:true});
  await api('/api/archive/document',{...pdf,confirm:true},null,409);
  await api('/api/archive/document',{...pdf,date:'2026-11-22',filename:'22 November 2026.pdf'},null,409);
  await api('/api/archive/document?date=2026-12-06',null,'demo-1',403);
  const file=await fetch(origin+'/api/archive/document?date=2026-12-06');
  assert.equal(file.headers.get('content-type'),'application/pdf');
  assert.equal(await file.text(),'%PDF-1.7\n%%EOF');
  const path='/api/weeks/2099-12-06';
  const {result:{week}}=await api(path+'/create',{archive:'2026-12-06'});
  assert.equal(week.version,0);
  assert.ok(week.draft.every(row=>row.people.length===0));
  assert.equal(week.draft.find(row=>row.id==='pulpit').duration,0.5);
  assert.equal(week.draft.find(row=>row.id==='camera').parallel,true);
  assert.deepEqual((await list()).map(entry=>entry.items),archive.map(entry=>entry.items));
  assert.deepEqual((await api('/api/bootstrap')).result.notifications,[]);
});

test('длинный командный выпуск содержит полный план в нумерованных частях',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const {botStore}=await import('./deliver.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>{
    const recipient=s.people[0];
    Object.assign(recipient,{telegram:'12345',telegramVerified:'12345',phoneVerified:recipient.phone});
    for (let i=0;i<60;i++) s.weeks['2026-12-06'].draft.push({
      id:'extra-'+i,time:'15:45',duration:1,people:[],name:'Пункт '+i+' '+ 'а'.repeat(90),required:false
    });
  });
  await api(first+'/publish',{ack:true,team:true});
  const messages=store.read().notifications;
  assert.ok(messages.length>1);
  assert.ok(messages.every((row,i)=>row.text.length<4096&&row.text.includes(`версия 1 · ${i+1}/${messages.length}`)));
  assert.match(messages.map(row=>row.text.split('\n').slice(1).join('\n')).join(''),/Пункт 59/);
});

test('архивные назначения закрыты, повтор не создаёт дубликаты и не трогает ручной черновик',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const {botStore}=await import('./deliver.mjs');
  const {archiveEntries,archiveDraft}=await import('./archive.mjs');
  const {planArchiveImport}=await import('./archive-import.mjs');
  const {roles}=await import('./model.mjs');
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  const entry=archiveEntries.find(row=>row.date==='2026-12-06');
  const sha256='a'.repeat(64);
  const worship=archiveDraft(entry).findIndex(row=>row.id==='worship');
  const documents=[{date:entry.date,sha256,rows:entry.items.map((row,index)=>({
    index,title:row.title,time:row.startLocal,section:'Синтетический раздел',credits:index===0?[
      {function:'person',kind:'person',text:'Зоя Примерова'}, {function:'band',kind:'label',text:'Музыкальная команда'},
      {function:'audioVisual',kind:'person',text:'Платон Примеров',detail:'Слайды'}]:index===worship?[{function:'audioVisual',kind:'person',text:'Инна Локальная',detail:'Слайды песен'}]:[]
  }))}];
  store.transaction(s=>{
    const draft=archiveDraft(entry);
    draft[0].people=['demo-1'];
    draft.push({...roles.find(row=>row.id==='slides'),time:entry.items[worship].startLocal});
    s.weeks[entry.date].draft=draft;
  });
  const state=store.read();
  await api('/api/archive/import-preview',{documents},'demo-2',403);
  const preview=await api('/api/archive/import-preview',{documents});
  assert.equal(preview.result.reports[0].matchedAssignments,3);
  assert.deepEqual(store.read(),state);
  const hashes=new Map([[entry.date,sha256]]);
  const imported=planArchiveImport(state,{documents},hashes);
  assert.equal(imported.reports[0].newCards,3);
  assert.equal(imported.reports[0].conflicts.length,1);
  const updated=imported.state.weeks[entry.date];
  assert.deepEqual(updated.published,state.weeks[entry.date].published);
  assert.deepEqual(updated.draft[0],state.weeks[entry.date].draft[0]);
  assert.equal(updated.draft.find(row=>row.id==='slides').people.length,1);
  assert.deepEqual(updated.draft.find(row=>row.id==='worship').people,[]);
  assert.deepEqual(imported.state.notifications,state.notifications);
  assert.deepEqual(imported.state.history,state.history);
  const replay=planArchiveImport(imported.state,{documents},hashes);
  assert.equal(replay.reports[0].newCards,0);
  assert.deepEqual(replay.state,imported.state);
  assert.throws(()=>planArchiveImport(state,{documents},new Map([[entry.date,'b'.repeat(64)]])),/Оригинал PDF/);
  assert.equal(imported.state.archiveAssignments[entry.date][0].assignments[2].detail,'Слайды');
});

test('карточка без телефона назначается, остаётся вне доступа, номер добавляется той же карточке',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const {hasAccess}=await import('./access.mjs');
  const create={name:'Марк Тестовый',phone:'',roles:['sound']};
  const {result:person}=await api('/api/people',create);
  assert.equal(person.phone,'');
  assert.equal(hasAccess(person),false);
  await api('/api/people/invitation',{id:person.id},null,400);
  await api('/api/people',create,null,400);
  const {result:{week}}=await api(first);
  await api(first+'/draft',{rows:week.draft.map(row=>row.id==='sound'?{...row,people:[person.id]}:row)});
  await api('/api/people',{...create,id:person.id,phone:'+79000000001'},null,400);
  const {result:updated}=await api('/api/people',{...create,id:person.id,phone:'8 999 000 00 51'});
  assert.equal(updated.id,person.id);
  assert.equal(updated.phone,'+79990000051');
  assert.equal(hasAccess(updated),false);
  assert.deepEqual((await api(first)).result.week.draft.find(row=>row.id==='sound').people,[person.id]);
});
