export const checklist = ['Проверить окна', 'Проверить двери во всех помещениях', 'Выключить свет', 'Вернуть ключ', 'Включить сигнализацию и проверить её'];
// Keep role IDs from earlier weeks so recurring assignments carry into the new template.
export const roles = [
  {id:'sound',time:'13:45',duration:15,name:'Технический чек · звук'},
  {id:'soundcheck',time:'14:00',duration:60,name:'Саундчек',multiple:true},
  {id:'doors',time:'15:00',duration:10,name:'Открытие дверей и приглашение молодёжи',multiple:true,fixed:true},
  {id:'opening',time:'15:10',duration:3,name:'Открытие служения и молитва'},
  {id:'worship',time:'15:13',duration:30,name:'Прославление',multiple:true},
  {id:'slides',time:'15:13',duration:30,name:'Слайды с текстами песен',parallel:true},
  {id:'pulpit',time:'15:43',duration:0.5,name:'Вынос кафедры'},
  {id:'camera',time:'15:43:30',duration:0,name:'Съёмка проповеди',parallel:true,required:false},
  {id:'sermon',time:'15:43:30',duration:30,name:'Проповедь'},
  {id:'topic-slides',time:'15:43:30',duration:30,name:'Слайды с темой',parallel:true},
  {id:'sermon-prayer',time:'16:13:30',duration:2,name:'Молитва проповедника'},
  {id:'prayer-cards',time:'16:15:30',duration:2,name:'Молитвенные карточки',multiple:true},
  {id:'announcements',time:'16:17:30',duration:3,name:'Завершение официальной части',required:false,fixed:true},
  {id:'break',time:'16:20:30',duration:10,name:'Перерыв',required:false},
  {id:'tea',time:'16:30:30',duration:60,name:'Чаепитие',multiple:true},
  {id:'games',time:'16:30:30',duration:60,name:'Игры',multiple:true,parallel:true},
  {id:'clean',time:'17:30:30',duration:20,name:'Уборка',multiple:true},
  {id:'close',time:'17:50:30',duration:10,name:'Обход и закрытие',fixed:true},
].map(role=>({multiple:false,fixed:false,required:true,...role,people:[]}));
export const eligible = (person, id) => person?.active && (id.startsWith('extra-')||person.roles.includes(id)) && (id !== 'close' || person.closing);

export function addDays(date, n) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + n);
  return value.toISOString().slice(0,10);
}

export function initialState(demo) {
  const people = demo ? ['Мирон Лесовой','Ева Рощина','Лада Яснева','Ася Тихова','Лев Озёрный','Тимур Речной'].map((name,i) => ({
    id: 'demo-' + (i+1), name, groupName:name.split(' ')[0], phone:'+7900000000'+(i+1), active: true, closing: i === 4, roles: roles.filter(r => r.id !== 'close' || i === 4).map(r => r.id), telegram: ''
  })) : [];
  const week = '2026-12-06';
  const draft = roles.map((role,i) => ({...role,people: i < 9 ? [people[i%people.length]?.id].filter(Boolean) : []}));
  const calendar = demo ? [
    {id:'youth',title:'Молодёжка',date:week,category:'youth',mode:'time',start:'15:00',end:'16:30',weekly:true,exceptions:{}},
    {id:'main',title:'Основное служение',date:week,category:'church',mode:'time',start:'11:00',end:'12:30',weekly:true,exceptions:{}},
    {id:'alpha',title:'Альфа',date:'2026-12-12',category:'youth',mode:'time',start:'18:00',end:'20:00',weekly:true,until:'2027-02-06',exceptions:{'2026-12-19':{hidden:true},'2026-12-26':{cancelled:true},'2027-01-02':{cancelled:true},'2027-01-23':{cancelled:true}}},
    {id:'trip',title:'Выезд «Альфа»',date:'2026-12-19',category:'youth',mode:'all',exceptions:{}},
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
