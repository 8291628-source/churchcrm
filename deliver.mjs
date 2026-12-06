import {DatabaseSync} from 'node:sqlite';
import {existsSync, closeSync, openSync, unlinkSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {telegramTransport} from './telegram-transport.mjs';
import {hasAccess} from './access.mjs';
import {sendTargets,telegramLinks,teamDelivery} from './telegram-config.mjs';
import {acceptUpdate} from './bot-state.mjs';

export function botStore(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000');
  const read = db.prepare('SELECT body FROM state WHERE id=1');
  const write = db.prepare('UPDATE state SET body=? WHERE id=1');
  return {
    read:()=>JSON.parse(read.get().body),
    transaction(change) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const state = this.read();
        const result = change(state, state.bot ||= {});
        write.run(JSON.stringify(state));
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close:()=>db.close()
  };
}

const retrySeconds = data => Math.max(1, Number(data.parameters?.retry_after) || 60);
function appButton(date) {
  const url=new URL(telegramLinks().app);
  if (date) url.searchParams.set('week',date);
  return {inline_keyboard:[[{text:'Открыть расписание',web_app:{url:url.href}}]]};
}
const contactButton={keyboard:[[{text:'Подтвердить номер',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true};
const stamp = () => new Date().toISOString();
const conflict = () => Object.assign(new Error('Конфликт Telegram: остановите другой poller или согласуйте переключение с webhook'), {conflict:true});

export async function verifyBot(store, call) {
  const response=await call('getMe',{});
  if (!response.data.ok || response.data.result?.username?.toLowerCase()!==telegramLinks().botName.toLowerCase()) {
    throw new Error('getMe не подтвердил @brkcrmbot');
  }
  store.transaction((_,bot)=>{bot.lastSuccess=stamp();bot.worker='Подключается';});
}

export async function poll(store, call, timeout = 20) {
  const response = await call('getUpdates',{offset:store.read().bot?.offset || 0, timeout, allowed_updates:['message']});
  if (response.status===409) throw conflict();
  if (response.status===429) return retrySeconds(response.data)*1000;
  if (!response.data.ok || !Array.isArray(response.data.result)) throw new Error('Ошибка getUpdates');
  store.transaction((state,bot) => {
    for (const update of [...response.data.result].sort((a,b)=>a.update_id-b.update_id)) acceptUpdate(state,update);
    bot.lastSuccess=stamp();
    bot.worker='Работает';
  });
  return 0;
}

export async function deliver(store, call, {targets,team=false} = {}) {
  const item = store.transaction((state,bot) => {
    if ((bot.retryAfter || 0) > Date.now()) return null;
    const reply=bot.replies?.find(row=>row.status==='Ожидает отправки' && (row.retryAfter || 0)<=Date.now());
    if (reply) {
      reply.status='Отправляется';
      return {...reply,reply:true};
    }
    for (const row of state.notifications) {
      if (row.type==='Координатору' || row.status!=='Ожидает отправки' || (row.retryAfter || 0)>Date.now()) continue;
      if (row.team && !row.teamPublication) continue;
      if (targets && !targets.includes(row.telegram) && !(row.team&&team)) continue;
      const person = state.people.find(p=>p.id===row.personId && p.active);
      if (!hasAccess(person) || person.telegram!==row.telegram) {
        row.status='Личная доставка недоступна';
        row.reason='Доступ отозван или номер не подтверждён';
        continue;
      }
      row.status='Отправляется';
      row.claimedAt=stamp();
      return {...row};
    }
    return null;
  });
  if (!item) return false;

  let status='Доставка не подтверждена', retryAfter, reason, success=false;
  try {
    const text=item.text||item.type+'\n'+item.date+' · '+item.role+(item.time?' · '+item.time:'');
    const result = await call('sendMessage',{chat_id:item.telegram,text,reply_markup:item.requestContact?contactButton:appButton(item.team?item.date:null)});
    if (result.status===200 && result.data.ok===true) {
      status='Принято Telegram';
      success=true;
    } else if ([400,403].includes(result.status)) {
      status='Личная доставка недоступна';
      reason=result.status===403?'Бот заблокирован или личные сообщения отключены':'Откройте личный чат бота и нажмите Start';
    }
    else if (result.status===401) status='Ошибка авторизации бота';
    else if (result.status===429) {
      status='Ожидает отправки';
      retryAfter=Date.now()+1000*retrySeconds(result.data);
    }
  } catch {
    // Telegram may already have accepted the message.
  }
  store.transaction((state,bot) => {
    const rows=item.reply?bot.replies:state.notifications;
    const row=rows.find(n=>n.id===item.id);
    Object.assign(row,{status,retryAfter,reason});
    if (success) bot.lastSuccess=stamp();
    if (retryAfter) bot.retryAfter=retryAfter;
    if (item.reply && !retryAfter) bot.replies=rows.filter(n=>n!==row);
  });
  return !retryAfter;
}

async function run() {
  const path = resolve(process.env.DB_PATH || 'data/crm.sqlite');
  if (process.env.DEMO==='1' || process.env.TELEGRAM_POLLER_ENABLED!=='1' || !existsSync(path)) {
    throw new Error('Для poller нужны рабочая БД и TELEGRAM_POLLER_ENABLED=1');
  }
  const call = telegramTransport(process.env.TELEGRAM_BOT_TOKEN, Number(process.env.TELEGRAM_FORWARD_PORT));
  const lock=path+'.telegram.lock';
  const descriptor=openSync(lock,'wx',0o600);
  closeSync(descriptor);
  let store, stopped=false;
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{stopped=true;});
  try {
    store=botStore(path);
    await verifyBot(store,call);
    store.transaction((state,bot)=>{
      bot.replies=bot.replies?.filter(row=>row.status!=='Отправляется') || [];
      for (const row of state.notifications) if (row.status==='Отправляется') row.status='Доставка не подтверждена';
    });
    const targets=sendTargets();
    while (!stopped) {
      let pause=0;
      try {
        pause=await poll(store,call);
        if (!pause && !stopped) for (let i=0;i<30&&!stopped;i++) {if (!await deliver(store,call,{targets,team:teamDelivery()})) break;}
      } catch(error) {
        if (error.conflict) throw error;
        store.transaction((_,bot)=>{bot.worker='Связь недоступна';});
        pause=5000;
      }
      const resume=Date.now()+pause;
      while (!stopped && Date.now()<resume) await delay(Math.min(resume-Date.now(),1000));
    }
    store.transaction((_,bot)=>{bot.worker='Остановлен';});
  } catch(error) {
    store?.transaction((_,bot)=>{bot.worker=error.conflict?'Конфликт webhook / poller':'Ошибка запуска';});
    throw error;
  } finally {
    store?.close();
    unlinkSync(lock);
  }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  run().catch(error=>{
    console.error(error.conflict ? error.message : 'Процесс Telegram остановлен. Проверьте форвард, конфигурацию и блокировку.');
    process.exitCode=1;
  });
}
