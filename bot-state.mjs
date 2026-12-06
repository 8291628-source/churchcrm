import {createHash, randomBytes} from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');

export function issueInvitation(state, person, now = Date.now()) {
  const code = randomBytes(24).toString('base64url');
  const expires = now + 24 * 3600000;
  state.invitations ||= {};
  state.invitations[person.id] = {hash:digest(code), expires};
  return {url:'https://t.me/brkcrmbot?start='+code, expires};
}

export function acceptUpdate(state, update, now = Date.now()) {
  const bot = state.bot ||= {};
  if (!Number.isSafeInteger(update.update_id) || update.update_id < (bot.offset || 0)) return;
  bot.offset = update.update_id + 1;
  const message = update.message;
  const id = message?.from?.id;
  if (message?.chat?.type !== 'private' || message.chat.id !== id || !Number.isSafeInteger(id) || id <= 0 || message.from.is_bot) return;
  const code = message.text?.match(/^\/start(?:@brkcrmbot)? ([\w-]{32})$/i)?.[1];
  if (!code) return;
  const hash = digest(code);
  const person = state.people.find(p => {
    const invitation = state.invitations?.[p.id];
    return p.active && !p.telegram && invitation?.expires > now && invitation.hash === hash;
  });
  const telegram = String(id);
  if (!person || state.people.some(p=>p.telegram===telegram)) return;
  person.telegram = telegram;
  delete state.invitations[person.id];
}
