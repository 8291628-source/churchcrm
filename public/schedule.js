export const scheduleTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

export function secondsOf(time) {
  const [hours,minutes,seconds=0]=time.split(':').map(Number);
  return hours*3600+minutes*60+seconds;
}

export function formatClock(seconds, precise=false) {
  const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60];
  if (precise||seconds%60) parts.push(seconds%60);
  return parts.map(part=>String(part).padStart(2,'0')).join(':');
}

export function roleStatus(row, responses={}) {
  if (!row.people.length) return row.required===false?'optional':'empty';
  if (row.people.some(id=>responses[id]==='declined')) return 'declined';
  if (row.people.some(id=>responses[id]!=='confirmed')) return 'pending';
  return 'confirmed';
}

export function shiftPlan(rows, actual, selected, minutes) {
  if (!Number.isInteger(minutes)||Math.abs(minutes)>120) throw new RangeError('Укажите целое число минут от −120 до 120');
  return rows.map(row=>{
    if (!selected.includes(row.id)||row.fixed||actual[row.id]?.started) return row;
    const seconds=secondsOf(row.time)+minutes*60;
    if (seconds<0||seconds>=86400||seconds+Math.round(row.duration*60)>86400) {
      throw new RangeError('Пункт выходит за пределы суток');
    }
    return {...row,time:formatClock(seconds)};
  });
}
