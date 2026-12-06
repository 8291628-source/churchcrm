export function sendTargets(env=process.env) {
  if (env.DEMO==='1' || env.TELEGRAM_SEND_ENABLED!=='1') return [];
  if (env.TELEGRAM_PILOT_CHAT_ID) return /^\d+$/.test(env.TELEGRAM_PILOT_CHAT_ID)?[env.TELEGRAM_PILOT_CHAT_ID]:[];
  return (env.TELEGRAM_ALLOWED_CHAT_IDS||'').split(',').map(id=>id.trim()).filter(id=>/^\d+$/.test(id));
}

export function telegramLinks(env=process.env) {
  const origin=new URL(env.CHURCHCRM_PUBLIC_URL || 'https://crm.shinebonus.ru');
  if (origin.protocol!=='https:'||origin.username||origin.password) throw new Error('CHURCHCRM_PUBLIC_URL должен быть адресом HTTPS');
  const botName=env.TELEGRAM_BOT_USERNAME || 'brkcrmbot';
  if (!/^[a-z][a-z0-9_]{4,31}$/i.test(botName)) throw new Error('Некорректный TELEGRAM_BOT_USERNAME');
  return {app:new URL('/mini',origin).href,bot:'https://t.me/'+botName,botName};
}

export function teamDelivery(env=process.env) {
  return env.DEMO!=='1' && env.TELEGRAM_SEND_ENABLED==='1' && env.TELEGRAM_TEAM_SEND_ENABLED==='1' && !env.TELEGRAM_PILOT_CHAT_ID;
}
