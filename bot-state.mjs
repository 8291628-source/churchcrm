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

export function acceptUpdate(state, update, now = Date.now()) {
  const bot = state.bot ||= {};
  if (!Number.isSafeInteger(update.update_id) || update.update_id < (bot.offset || 0)) return;
  bot.offset = update.update_id + 1;
  const message = update.message;
  const id = message?.from?.id;
  if (message?.chat?.type !== 'private' || message.chat.id !== id || !Number.isSafeInteger(id) || id <= 0 || message.from.is_bot) return;
  const start = typeof message.text==='string' && message.text.match(/^\/start(?:@(\w+))?(?: (\S+))?$/i);
  if (!start || (start[1] && start[1].toLowerCase()!==telegramLinks().botName.toLowerCase())) return;
  const telegram = String(id);
  const existing = state.people.find(p=>p.telegram===telegram);
  let attached=false;
  if (!existing && /^[\w-]{32}$/.test(start[2] || '')) {
    const hash = digest(start[2]);
    const person = state.people.find(p => {
      const invitation = state.invitations?.[p.id];
      return p.active && !p.telegram && invitation?.expires > now && invitation.hash === hash;
    });
    if (person) {
      person.telegram = telegram;
      delete state.invitations[person.id];
      attached=true;
    }
  }
  const text=attached?'Аккаунт привязан. Откройте расписание.':existing?.active?'Ваш аккаунт уже привязан.':'Попросите координатора выдать личную ссылку и нажмите Start по приглашению.';
  bot.replies ||= [];
  bot.replies.push({id:'start-'+update.update_id,telegram,text,status:'Ожидает отправки'});
}
