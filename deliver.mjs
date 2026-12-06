import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';

const token = process.env.TELEGRAM_BOT_TOKEN;
const path = process.env.DB_PATH || 'data/crm.sqlite';
if (process.env.DEMO === '1' || process.env.TELEGRAM_SEND_ENABLED !== '1' || !token || !existsSync(path)) {
  throw new Error('Для отправки нужны рабочая БД, TELEGRAM_BOT_TOKEN и явное включение TELEGRAM_SEND_ENABLED');
}
const db = new DatabaseSync(path);
db.exec('PRAGMA busy_timeout=5000');
const read = db.prepare('SELECT body FROM state WHERE id=1');
const write = db.prepare('UPDATE state SET body=? WHERE id=1');

function transaction(change) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(read.get().body);
    const result = change(state);
    write.run(JSON.stringify(state));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function claim() {
  return transaction(state => {
    for (const item of state.notifications) {
      if (item.type === 'Координатору' || item.status !== 'Ожидает отправки' || (item.retryAfter || 0) > Date.now()) continue;
      const person = state.people.find(p => p.id === item.personId && p.active);
      if (!person?.telegram || person.telegram !== item.telegram) {
        item.status = 'Личная доставка недоступна';
        continue;
      }
      item.status = 'Отправляется';
      item.claimedAt = new Date().toISOString();
      return {...item};
    }
    return null;
  });
}
async function send(item) {
  try {
    const response = await fetch('https://api.telegram.org/bot'+token+'/sendMessage', {
      method:'POST', redirect:'error', headers:{'content-type':'application/json'},
      body:JSON.stringify({chat_id:item.telegram,text:item.type+'\n'+item.date+' · '+item.role}),
      signal:AbortSignal.timeout(10000)
    });
    const result = await response.json();
    if (response.ok && result.ok === true) return {status:'Доставлено'};
    if ([400,403].includes(response.status)) return {status:'Личная доставка недоступна'};
    if (response.status === 401) return {status:'Ошибка авторизации бота'};
    if (response.status === 429) return {
      status:'Ожидает отправки',
      retryAfter:Date.now()+1000*Math.max(1,Number(result.parameters?.retry_after)||60)
    };
  } catch {
    // A timed-out request may have been accepted by Telegram.
  }
  return {status:'Доставка не подтверждена'};
}

try {
  let processed = 0;
  while (processed<100) {
    const item = claim();
    if (!item) break;
    processed++;
    const outcome = await send(item);
    transaction(state=>{
      const stored = state.notifications.find(n=>n.id===item.id);
      if (stored?.status==='Отправляется') Object.assign(stored,outcome);
    });
    if (outcome.retryAfter || outcome.status==='Ошибка авторизации бота') break;
  }
  console.log('Обработано уведомлений: '+processed);
} finally {
  db.close();
}
