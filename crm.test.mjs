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
  return {close, async api(path,data,person,expected=200,extra={}) {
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
  assert.equal(publicWeek.result.week.published.some(r=>r.id==='close'),false);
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
  await api(first+'/check',{role:'close',index:0,done:true},closer,400);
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
  const {api}=await server(t,{DEMO:'0',DB_PATH:await temp(t),TELEGRAM_BOT_TOKEN:token,ADMIN_PASSWORD:password});
  await api('/api/bootstrap',null,null,401);
  const {cookie}=await api('/api/login',{password});
  await api('/api/people',{name:'Тестовый участник',telegram:'12345',active:true,roles:[]},null,200,{cookie});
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
  await instance.api('/api/people',{name:'Первый участник'},null,200,headers);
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

test('привязка через /start, отзыв, истечение, offset и вход в Mini App',async t=>{
  const {botStore,poll,verifyBot}=await import('./deliver.mjs');
  const DB_PATH=await temp(t), token='123:fake_test_key', password='fake-admin';
  const {api}=await server(t,{DEMO:'0',DB_PATH,ADMIN_PASSWORD:password,TELEGRAM_BOT_TOKEN:token});
  const {cookie}=await api('/api/login',{password});
  const create=name=>api('/api/people',{name},null,200,{cookie}).then(x=>x.result.id);
  const invite=id=>api('/api/people/invitation',{id},null,200,{cookie}).then(x=>new URL(x.result.url).searchParams.get('start'));
  const person=await create('Первый'), other=await create('Второй');
  const revoked=await invite(person);
  await api('/api/people/invitation',{id:person,revoke:true},null,200,{cookie});
  const code=await invite(person), expired=await invite(other);
  const update=(update_id,id,key)=>({update_id,message:{from:{id},chat:{id,type:'private'},text:'/start '+key}});
  const signed=id=>{
    const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})});
    const key=createHmac('sha256','WebAppData').update(token).digest();
    params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
    return {'x-telegram-init':params.toString()};
  };
  await api('/api/bootstrap',null,null,403,signed(1234));
  let store=botStore(DB_PATH);
  await verifyBot(store,async(method,payload)=>{
    assert.equal(method,'getMe');
    assert.deepEqual(payload,{});
    return {status:200,data:{ok:true,result:{username:'brkcrmbot'}}};
  });
  assert.ok(store.read().bot.lastSuccess);
  assert.ok(!JSON.stringify(store.read()).includes(code));
  store.transaction(s=>{s.invitations[other].expires=0;});
  let updates=[update(1,1111,revoked),update(2,2000,expired),update(3,1234,code),update(4,1235,code)];
  await poll(store,async(method,payload)=>{
    assert.equal(method,'getUpdates');
    assert.equal(payload.offset,0);
    return {status:200,data:{ok:true,result:updates}};
  },0);
  store.close();
  store=botStore(DB_PATH);
  t.after(()=>store.close());
  await poll(store,async(_,payload)=>{
    assert.equal(payload.offset,5);
    return {status:200,data:{ok:true,result:updates}};
  },0);
  assert.equal((await api('/api/bootstrap',null,null,200,signed(1234))).result.person,'Первый');
  for (const id of [1111,2000,1235]) await api('/api/bootstrap',null,null,403,signed(id));
  await api('/api/calendar',{title:'Нет доступа'},null,403,signed(1234));
  await api('/api/people/invitation',{id:other},null,403,signed(1234));
  await assert.rejects(poll(store,async()=>({status:409,data:{}})),/Конфликт Telegram/);
});

test('доставка на имитации Telegram, 429, 403 и неоднозначный таймаут',async t=>{
  const {botStore,deliver}=await import('./deliver.mjs');
  const DB_PATH=await temp(t);
  await server(t,{DEMO:'0',DB_PATH});
  const store=botStore(DB_PATH);
  t.after(()=>store.close());
  store.transaction(s=>{
    s.people.push({id:'person',telegram:'1234',active:true});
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

test('сервер завершает обход один раз только для текущего дежурного',async t=>{
  const DB_PATH=await temp(t);
  const {api}=await server(t,{DEMO:'1',DB_PATH});
  const week=(await api(first)).result.week;
  const rows=week.draft.map(r=>r.id==='close'?{...r,people:['demo-5']}:r);
  await api(first+'/draft',{rows});
  await api(first+'/publish',{ack:true});
  await api(first+'/respond',{role:'close',response:'confirmed'},'demo-5');
  const complete=person=>api(first+'/complete',{role:'close'},person);
  await api(first+'/complete',{role:'close'},'demo-5',400);
  await api(first+'/complete',{role:'close'},'demo-1',403);
  for (let index=0;index<5;index++) await api(first+'/check',{role:'close',index,done:true},'demo-5');
  const done=await complete('demo-5');
  assert.equal(done.result.completed.personId,'demo-5');
  assert.deepEqual((await complete('demo-5')).result,done.result);
  await api(first+'/draft',{rows:rows.map(r=>r.id==='close'?{...r,people:[]}:r)});
  await api(first+'/publish',{ack:true});
  await api(first+'/complete',{role:'close'},'demo-5',403);
  assert.match((await api(first,null,'demo-5')).result.week.personalChanges[0].text,/отменено/);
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
  const call=async()=>({status:200,data:{ok:true,result:[{update_id:3,message:message(12345,'/start '+code)},{update_id:4,message:message(12346,'/start')}]}});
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
  assert.match(sent[0].text,/Аккаунт привязан/);
  assert.match(sent[1].text,/Попросите координатора/);
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,'https://crm.shinebonus.ru/mini');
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
  assert.match(share.text,/https:\/\/church.example.test\/mini$/);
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
