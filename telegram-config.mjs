export function sendTargets(env=process.env) {
  if (env.DEMO==='1' || env.TELEGRAM_SEND_ENABLED!=='1') return [];
  if (env.TELEGRAM_PILOT_CHAT_ID) return /^\d+$/.test(env.TELEGRAM_PILOT_CHAT_ID)?[env.TELEGRAM_PILOT_CHAT_ID]:[];
  return (env.TELEGRAM_ALLOWED_CHAT_IDS||'').split(',').map(id=>id.trim()).filter(id=>/^\d+$/.test(id));
}
