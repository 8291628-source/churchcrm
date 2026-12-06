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
