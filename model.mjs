export const checklist = ['Проверить окна', 'Проверить двери во всех помещениях', 'Выключить свет', 'Вернуть ключ', 'Включить сигнализацию и проверить её'];
export const roles = [
  ['sound', '13:45', 15, 'Технический чек · звук'],
  ['soundcheck', '14:00', 60, 'Саундчек', true],
  ['opening', '15:00', 13, 'Открытие и молитва'],
  ['worship', '15:13', 30, 'Прославление', true],
  ['slides', '15:13', 30, 'Слайды'],
  ['pulpit', '15:43', 10, 'Вынос кафедры'],
  ['camera', '15:43', 32, 'Съёмка проповеди'],
  ['sermon', '15:43', 32, 'Проповедь'],
  ['announcements', '16:15', 15, 'Объявления и завершение', false, true],
  ['tea', '16:30', 60, 'Чаепитие и игры', true],
  ['clean', '17:30', 20, 'Уборка', true],
  ['close', '17:50', 10, 'Обход и закрытие', false, true],
].map(([id,time,duration,name,multiple,fixed]) => ({id,time,duration,name,multiple:!!multiple,fixed:!!fixed,people:[]}));
export const eligible = (person, id) => person?.active && person.roles.includes(id) && (id !== 'close' || person.closing);

export function addDays(date, n) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + n);
  return value.toISOString().slice(0,10);
}

export function initialState(demo) {
  const people = demo ? ['Мирон Лесовой','Ева Рощина','Лада Яснева','Ася Тихова','Лев Озёрный','Тимур Речной'].map((name,i) => ({
    id: 'demo-' + (i+1), name, active: true, closing: i === 4, roles: roles.filter(r => r.id !== 'close' || i === 4).map(r => r.id), telegram: ''
  })) : [];
  const week = '2026-12-06';
  const draft = roles.map((role,i) => ({...role,people: i < 9 ? [people[i%people.length]?.id].filter(Boolean) : []}));
  const calendar = demo ? [
    {id:'youth',title:'Молодёжка',date:week,category:'youth',mode:'time',start:'15:00',end:'16:30',weekly:true,exceptions:{}},
    {id:'main',title:'Основное служение',date:week,category:'church',mode:'time',start:'11:00',end:'12:30',weekly:true,exceptions:{}},
    {id:'alpha',title:'Альфа',date:'2026-12-12',category:'church',mode:'time',start:'18:00',end:'20:00',weekly:true,until:'2027-02-06',exceptions:{'2026-12-19':{hidden:true},'2026-12-26':{cancelled:true},'2027-01-02':{cancelled:true},'2027-01-23':{cancelled:true}}},
    {id:'trip',title:'Выезд «Альфа»',date:'2026-12-19',category:'church',mode:'all',exceptions:{}},
    {id:'christmas',title:'Рождество',date:'2026-12-27',category:'church',mode:'tbd',exceptions:{}},
    {id:'movie',title:'Киновечер',date:'2027-02-12',category:'youth',mode:'tbd',exceptions:{}}
  ] : [];
  return {people, weeks:demo ? {[week]:{draft,published:[],version:0,touched:{},responses:{},offers:{},checks:{},changes:[]}} : {}, repeating:{},calendar,notifications:[],history:[]};
}

export function occurrences(events, from, to) {
  const result = [];
  for (const event of events) {
    const baseTime = Date.parse(event.date);
    const startOffset = Math.max(0, Math.ceil((Date.parse(from)-baseTime)/(7*86400000)));
    const dates = new Set(Object.keys(event.exceptions));
    if (event.weekly) {
      for (let date=addDays(event.date,startOffset*7); date<=to && (!event.until || date<=event.until); date=addDays(date,7)) dates.add(date);
    } else dates.add(event.date);
    for (const date of dates) {
      if (!isOccurrence(event,date)) continue;
      const exception = event.exceptions[date];
      const occurrence = {...event,...exception,originalDate:date,date:exception?.date || date};
      if (!exception?.hidden && occurrence.date >= from && occurrence.date <= to) result.push(occurrence);
    }
  }
  return result.sort((a,b) => (a.date+(a.start||'')).localeCompare(b.date+(b.start||'')));
}


export function isOccurrence(event,date) {
  return date===event.date || (event.weekly && date>event.date &&
    (!event.until || date<=event.until) && (Date.parse(date)-Date.parse(event.date))%(7*86400000)===0);
}
