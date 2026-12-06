export function normalizePhone(value) {
  if (typeof value!=='string' || !/^\+?[0-9 ()-]{10,30}$/.test(value.trim())) return null;
  let phone=value.trim().replace(/[ ()-]/g,'');
  if (/^8\d{10}$/.test(phone)) phone='+7'+phone.slice(1);
  else if (/^7\d{10}$/.test(phone)) phone='+'+phone;
  return /^\+[1-9]\d{9,14}$/.test(phone)?phone:null;
}

export function hasAccess(person) {
  return !!(person?.active && person.phone && person.phoneVerified===person.phone && person.telegram && person.telegramVerified===person.telegram);
}
