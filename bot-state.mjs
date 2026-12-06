import {normalizePhone,hasAccess} from './access.mjs';
import {telegramLinks} from './telegram-config.mjs';
import {createHash, randomBytes} from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');

export function issueInvitation(state, person, now = Date.now()) {
  const code = randomBytes(24).toString('base64url');
  const expires = now + 24 * 3600000;
  state.invitations ||= {};
  state.invitations[person.id] = {hash:digest(code), expires};
  return {url:telegramLinks().bot+'?start='+code, expires};
}

export function acceptUpdate(state, update) {
  const bot = state.bot ||= {};
  if (!Number.isSafeInteger(update.update_id) || update.update_id < (bot.offset || 0)) return;
  bot.offset = update.update_id + 1;
  const message = update.message;
  const id = message?.from?.id;
  if (message?.chat?.type !== 'private' || message.chat.id !== id || !Number.isSafeInteger(id) || id <= 0 || message.from.is_bot) return;
  const start = typeof message.text==='string' && message.text.match(/^\/start(?:@(\w+))?(?: (\S+))?$/i);
  const contact=message.contact;
  if ((!start&&!contact) || (start?.[1] && start[1].toLowerCase()!==telegramLinks().botName.toLowerCase())) return;
  const telegram=String(id);
  const existing=state.people.find(p=>p.telegram===telegram);
  let attached=hasAccess(existing);
  if (contact) {
    const raw=contact.phone_number;
    const phone=!message.forward_origin && !message.is_automatic_forward && contact.user_id===id && typeof raw==='string' ? normalizePhone(raw.startsWith('+')?raw:'+'+raw) : null;
    const owners=phone?state.people.filter(p=>p.phone===phone):[];
    const person=owners.length===1?owners[0]:null;
    attached=!!(person?.active && (!person.telegram||person.telegram===telegram) && (!existing||existing===person));
    if (attached) {
      Object.assign(person,{telegram,phoneVerified:phone,telegramVerified:telegram});
      if (state.invitations) delete state.invitations[person.id];
    }
  }
  const text=attached?'Номер подтверждён. Откройте расписание.':contact?'Доступ не открыт. Попроси администратора добавить твой номер в «Сотрудники».':'Подтвердите свой номер, чтобы открыть расписание.';
  bot.replies ||= [];
  bot.replies.push({id:'login-'+update.update_id,telegram,text,requestContact:!attached,status:'Ожидает отправки'});
}
