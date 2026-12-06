const mini=location.pathname==='/mini'||location.pathname==='/mini/';
document.body.classList.toggle('mini',mini);
const main=document.querySelector('#main');
const nav=document.querySelector('#nav');
const dialog=document.querySelector('#dialog');
const toast=document.querySelector('#toast');
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const format=date=>new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(date+'T12:00Z'));
function moveDate(date,days) {
  const value=new Date(date+'T12:00Z');
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Irkutsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const currentSunday=moveDate(today,(7-new Date(today+'T12:00Z').getUTCDay())%7);
let date=currentSunday, month=today.slice(0,7), hasPrevious=false, firstWeek=false;
let section='week', category='youth', demoPerson='demo-1', init='', model, week, people, demo=false, toastTimer, repeating={};
const apiWeek=(action='')=>'/api/weeks/'+date+(action?'/'+action:'');
function message(text) {
  toast.textContent=text;
  toast.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>toast.hidden=true,4300);
}
async function request(path,data) {
  const headers={};
  if (mini) {
    headers['X-Participant']='1';
    if (init) headers['X-Telegram-Init']=init;
    else if (demo) headers['X-Demo-Person']=demoPerson;
  }
  if (data) headers['Content-Type']='application/json';
  const response=await fetch(path,{headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
  const result=await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
  return result;
}
async function task(operation) {
  try { await operation(); } catch(error) { message(error.message); }
}
function header(title,subtitle,actions='') {
  return `<div class="heading"><div><h1>${title}</h1><p class="muted">${subtitle}</p></div><div class="actions">${actions}</div></div>`;
}
const pill=(label,type='')=>`<span class="tag ${type}">${label}</span>`;
const status={pending:['Ждёт ответа',''],confirmed:['Подтверждён','ok'],declined:['Нужна замена','warn']};
const badge=value=>pill(...(status[value]||['Не назначен','warn']));
function weekBar(label='') {
  return `<div class="card bar"><div class="actions">
    <button data-go="-7" aria-label="Предыдущая неделя">‹</button><div><div class="week-label">${format(moveDate(date,-6))} – ${format(date)}</div><small>Воскресенье, ${format(date)} · Иркутск</small></div>
    <button data-go="7" aria-label="Следующая неделя">›</button><button data-action="current-week">Текущая неделя</button>
    <label class="date-picker">Дата <input aria-label="Дата недели" id="week-date" type="date" value="${date}"></label></div>${label}</div>`;
}
function getPerson(id){return people.find(p=>p.id===id);}
function allowed(p,id){return p.active&&p.roles.includes(id)&&(id!=='close'||p.closing);}
function renderAdminWeek() {
  const actions=week ? '<button data-action="shift">Сдвиг времени</button><button class="primary" data-action="publish">Опубликовать</button>'
    : '';
  const changed=week&&JSON.stringify(week.draft)!==JSON.stringify(week.published);
  main.innerHTML=header('Расписание служения','Назначьте команду и проверьте ответы на воскресенье.',actions)+weekBar(
    changed?pill('Черновик'+(week.version?' · опубликована версия '+week.version:'')):week?pill('Версия '+week.version,'ok'):'');
  if (!week) {
    main.innerHTML+=`<section class="card stack setup"><h2>${firstWeek?'Подготовьте первое воскресенье':'Подготовьте воскресенье'}</h2>
      <p>${format(date)} · Иркутск</p><p class="muted">Создать план → Добавить людей → Опубликовать</p>
      <div class="actions"><button class="primary" data-action="create">Создать черновик из шаблона</button>
      <button data-action="copy" ${hasPrevious?'':'disabled'}>Копировать прошлую неделю</button></div>
      ${hasPrevious?'':'<small>Копирование доступно после создания плана на предыдущее воскресенье.</small>'}</section>`;
    return;
  }
  const assigned=week.draft.filter(r=>r.people.length).length;
  const waiting=week.draft.filter(r=>r.people.some(id=>(!week.responses[r.id]?.[id] || week.responses[r.id][id]==='pending'))).length;
  const closing=week.draft.find(r=>r.id==='close');
  const closer=closing.people[0];
  const checks=week.checks[closer]||{};
  function row(r) {
    const candidates=(week.offers[r.id]||[]).map(getPerson).filter(p=>p&&allowed(p,r.id));
    return `<tr><td>${r.time}</td><td><strong>${esc(r.name)}</strong><br><small>${r.duration} мин${r.fixed?' · фиксировано':''}</small></td>
      <td>${r.people.length?r.people.map(id=>`<div>${esc(getPerson(id)?.name)} ${badge(week.responses[r.id]?.[id]||'pending')}</div>`).join(''):badge()}
      ${candidates.length?`<small>Отклики: ${candidates.map(p=>esc(p.name)).join(', ')}</small>`:''}</td>
      <td><button data-role="${r.id}">${r.people.length?'Изменить':'Назначить'}</button></td></tr>`;
  }
  main.innerHTML+=`<div class="stat-row">${[['Назначено',assigned],['Ждёт ответа',waiting],['Без ответственного',week.draft.length-assigned]].map(([label,n])=>`<div class="card stat"><small>${label}</small><strong>${n}</strong></div>`).join('')}</div>
  <div class="layout"><section class="card closing stack"><div><h2>Закрытие церкви</h2><small>${closing.time} · после уборки</small></div>
  <div>${closer?esc(getPerson(closer)?.name)+' '+badge(week.responses.close?.[closer]||'pending'):badge()} ${Object.keys(checks).length===model.checklist.length && week.responses.close?.[closer]==='confirmed'?pill('Закрыто','ok'):''}</div>
  <div><h3>Чек-лист дежурного</h3>${model.checklist.map((text,i)=>`<div>${checks[i]?'✓':'□'} ${text}</div>`).join('')}</div>
  <button class="primary" data-role="close">Назначить ответственного</button></section>
  <section class="card schedule"><h2>Назначения</h2><table><thead><tr><th>Время</th><th>Роль</th><th>Ответственный</th><th>Действие</th></tr></thead><tbody>${week.draft.map(row).join('')}</tbody></table></section></div>`;
}
function modal(title,content,onSubmit,label='Сохранить') {
  dialog.innerHTML=`<form><h2>${esc(title)}</h2>${content}<div class="actions"><button type="button" data-close>Отмена</button><button class="primary">${label}</button></div></form>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    task(async()=>{
      await onSubmit(form);
      dialog.close();
      await refresh();
    });
  };
  if (!dialog.open) dialog.showModal();
}
const field=(label,name,value='',type='text',extra='')=>`<label class="field">${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
const check=(label,name,checked,value='1')=>`<label><input type="checkbox" name="${name}" value="${esc(value)}" ${checked?'checked':''}> ${esc(label)}</label>`;
function editRole(id) {
  const role=week.draft.find(r=>r.id===id);
  const position=week.draft.indexOf(role);
  const candidates=people.filter(p=>allowed(p,id));
  const options=candidates.map(p=>`<option value="${esc(p.id)}" ${role.people.includes(p.id)?'selected':''}>${esc(p.name)}${week.offers[id]?.includes(p.id)?' · откликнулся':''}</option>`).join('');
  const published=week.published.find(r=>r.id===id);
  const delivery=published?candidates.filter(p=>week.responses[id]?.[p.id]==='pending'||((!published.people.length||published.people.some(pid=>week.responses[id]?.[pid]==='declined'))&&!published.people.includes(p.id))).map(p=>{
    const action=week.responses[id]?.[p.id]==='pending'?'remind':'invite';
    return `<div class="item"><span>${esc(p.name)}${p.telegram?'':' · личная доставка недоступна'}</span><button type="button" data-delivery="${action}" data-id="${p.id}">${action==='remind'?'Напомнить':'Пригласить'}</button></div>`;
  }).join(''):'';
  modal(role.name,field('Время','time',role.time,'time','required')+field('Длительность, мин','duration',role.duration,'number','min="1" max="1440" required')+
    field('Позиция в расписании','position',position+1,'number',`min="1" max="${week.draft.length}" required`)+
    `<label class="field">Ответственные<select name="people" ${role.multiple?'multiple size="4"':''}>${role.multiple?'':'<option value="">Не назначен</option>'}${options}</select></label>`+
    select('Повтор', 'repeat', [['once','Только на эту дату'],['weekly','Каждую неделю'],['stop','Снять постоянное назначение']], Object.hasOwn(week.touched,id)?(week.touched[id].length?'weekly':'stop'):'once')+(repeating[id]?.length?'<small>Постоянное назначение применяется к новым неделям из шаблона.</small>':'')+(delivery?`<fieldset><legend>Личные уведомления</legend>${delivery}</fieldset>`:''),
    async form=>{
      const rows=structuredClone(week.draft);
      rows.splice(position,1);
      rows.splice(Number(form.get('position'))-1,0,{...role,time:form.get('time'),duration:Number(form.get('duration')),people:form.getAll('people').filter(Boolean),repeat:form.get('repeat')==='weekly',stopRepeat:form.get('repeat')==='stop'});
      await request(apiWeek('draft'),{rows});
    });
  dialog.querySelectorAll('[data-delivery]').forEach(button=>button.onclick=()=>task(async()=>{
    await request(apiWeek(button.dataset.delivery),{role:id,person:button.dataset.id});
    button.disabled=true;
    message('Добавлено в журнал доставки');
  }));
}
function shiftDialog() {
  modal('Сдвиг времени',field('На сколько минут','minutes',5,'number','min="-120" max="120" required')+
    `<fieldset><legend>Пункты для переноса</legend>${week.draft.filter(r=>!r.fixed).map(r=>check(r.time+' · '+r.name,'role',false,r.id)).join('')}</fieldset><div id="shift-preview" aria-live="polite"></div>`,
    async form=>{
      const rows=shiftRows(form);
      if (!rows) throw new Error('Время должно оставаться в пределах суток');
      await request(apiWeek('draft'),{rows});
    },'Сохранить в черновик');
  function shiftRows(form) {
    const ids=form.getAll('role');
    let valid=true;
    const rows=week.draft.map(r=>{
      if (r.fixed||!ids.includes(r.id)) return r;
      const [h,m]=r.time.split(':').map(Number);
      const time=h*60+m+Number(form.get('minutes'));
      if (time<0||time>=1440) {valid=false;return r;}
      return {...r,time:[Math.floor(time/60),time%60].map(n=>String(n).padStart(2,'0')).join(':')};
    });
    return valid?rows:null;
  }
  const form=dialog.querySelector('form');
  form.oninput=()=>{
    const rows=shiftRows(new FormData(form));
    dialog.querySelector('#shift-preview').innerHTML=rows?rows.filter((r,i)=>r.time!==week.draft[i].time).map(r=>`<div>${esc(r.name)} → ${r.time}</div>`).join(''):'Время выходит за пределы суток.';
  };
}
function renderMiniWeek() {
  const own=section==='mine';
  const roles=week?.published||[];
  const items=roles.filter(r=>!own||r.people.some(p=>p.own));
  main.innerHTML=header(own?'Мои роли':'Неделя',own?'Ваши назначения и ответы':'Опубликованное расписание команды')+weekBar(week?.version?pill('Версия '+week.version):'');
  if (!items.length) {main.innerHTML+=`<div class="card">${own?'На эту неделю у вас нет назначений.':'План ещё не опубликован.'}</div>`;return;}
  const button=(r,operation,label,extra='')=>`<button data-mini="${operation}" data-id="${r.id}" ${extra}>${label}</button>`;
  main.innerHTML+=`<div class="stack">${!own&&week.version>1&&week.changes.length?`<section class="card"><h2>Последние изменения</h2>${week.changes.map(c=>`<div>${esc(c.text)}</div>`).join('')}</section>`:''}
    ${items.map(r=>{
      const self=r.people.some(p=>p.own);
      const open=!r.people.length||r.needsReplacement;
      return `<article class="card stack"><div class="bar" style="margin:0"><h2>${esc(r.name)}</h2><small>${r.time} · ${r.duration} мин</small></div>
        <div>${r.people.map(p=>esc(p.name)).join(', ')||'Открытая роль'} ${self?badge(r.ownResponse):r.needsReplacement?badge('declined'):''}</div>
        <div class="actions">${self?button(r,'confirmed','Буду','class="primary"')+button(r,'declined','Не смогу')+button(r,'late','Задерживаюсь')+(own&&r.candidates.length?button(r,'suggest','Предложить замену'):''):
          r.canOffer&&(open||r.offered)?button(r,'offer',r.offered?'Отозвать отклик':'Могу помочь',`data-active="${!r.offered}"`):''}</div>
        ${own&&r.checks&&r.ownResponse==='confirmed'?`<fieldset><legend>Чек-лист закрытия</legend>${model.checklist.map((text,i)=>`<label><input type="checkbox" data-check="${i}" data-id="${r.id}" ${r.checks[i]?'checked':''}> ${text}</label>`).join('')}</fieldset>${Object.keys(r.checks).length===model.checklist.length?pill('Закрыто','ok'):pill('Обход не завершён','warn')}`:''}
        </article>`;
    }).join('')}</div>`;
}
function renderPeople() {
  const title=people.length?'Добавить человека':'Добавить первого человека';
  main.innerHTML=header('Люди','Участники, допуски и привязка Telegram.',`<button class="primary" data-person="new">${title}</button>`)+
    (people.length?'<div class="search-bar">'+field('Поиск по имени','people-search','','search')+'</div>':'')+
    `<div class="card">${people.length?people.map(p=>`<div class="item" data-name="${esc(p.name.toLowerCase())}">
      <div><strong>${esc(p.name)}</strong><br><small>${p.active?'Активен':'Неактивен'} · ${p.telegram?'Telegram привязан':'Telegram не привязан'}${p.closing?' · допуск к закрытию':''}</small>
      <small>${model.roles.filter(r=>p.roles.includes(r.id)).map(r=>esc(r.name)).join(' · ')}</small></div>
      <div class="actions"><button data-person="${esc(p.id)}">Изменить</button>
      ${p.active&&!p.telegram?`<button data-invite="${esc(p.id)}">Создать ссылку</button>
      ${p.invitationExpires>Date.now()?`<button data-revoke="${esc(p.id)}">Отозвать ссылку</button>`:''}`:''}</div></div>`).join(''):'Справочник пока пуст.'}</div>`;
  const search=main.querySelector('[name="people-search"]');
  if (search) search.oninput=()=>main.querySelectorAll('[data-name]').forEach(row=>{
    row.hidden=!row.dataset.name.includes(search.value.trim().toLowerCase());
  });
}
function editPerson(id) {
  const person=getPerson(id)||{active:true,roles:[]};
  modal(person.name||'Новый участник',field('Имя','name',person.name,'text','required maxlength="100"')+
    check('Активен','active',person.active)+check('Допуск к закрытию','closing',person.closing)+
    `<fieldset><legend>Разрешённые роли</legend>${model.roles.map(r=>check(r.name,'roles',person.roles.includes(r.id),r.id)).join('')}</fieldset>`,
    form=>request('/api/people',{id:person.id,name:form.get('name'),active:form.has('active'),closing:form.has('closing'),roles:form.getAll('roles')}));
}
let calendar;
async function renderCalendar() {
  const first=month+'-01';
  const base=new Date(first+'T12:00Z');
  const next=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,1)).toISOString().slice(0,10);
  calendar=await request('/api/calendar?from='+first+'&to='+moveDate(next,-1));
  const controls=`<div class="actions"><button data-category="youth" ${category==='youth'?'class="primary"':''}>Молодёжь</button><button data-category="church" ${category==='church'?'class="primary"':''}>Вся церковь</button></div>`;
  const events=calendar.events.filter(e=>category==='church'||e.category==='youth');
  const lead=(base.getUTCDay()+6)%7;
  const length=Number(moveDate(next,-1).slice(-2));
  const cells=Math.ceil((lead+length)/7)*7;
  const title=new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'UTC'}).format(base);
  const eventTime=e=>e.mode==='all'?'Весь день':e.mode==='tbd'?'Время уточняется':esc(e.start)+'–'+esc(e.end);
  const grid=`<section class="card month-grid" aria-label="Сетка месяца">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=>'<strong>'+d+'</strong>').join('')}
    ${Array.from({length:cells},(_,i)=>{
      const day=i-lead+1, dayDate=moveDate(first,day-1);
      if (day<1||day>length) return '<div class="month-day empty"></div>';
      return `<div class="month-day ${dayDate===today?'today':''}"><strong>${day}</strong>${events.filter(e=>e.date===dayDate).map(e=>
        `<span class="calendar-label ${e.cancelled?'warn':''}">${esc(e.title)}<small>${e.cancelled?'Отменено':eventTime(e)}</small></span>`).join('')}</div>`;
    }).join('')}</section>`;
  main.innerHTML=header('Календарь','Asia/Irkutsk',model.admin?'<button class="primary" data-event="new">Добавить событие</button>':'')+
    `<div class="card bar"><div class="actions"><button data-month="-1" aria-label="Месяц назад">‹</button><strong>${title}</strong>
    <button data-month="1" aria-label="Месяц вперёд">›</button><button data-month="today">Сегодня</button></div>${controls}</div>`+grid+`<div class="card stack calendar-list">
    ${events.length?events.map(e=>{
      const timing=e.mode==='all'?'Весь день':e.mode==='tbd'?'Время уточняется':esc(e.start)+'–'+esc(e.end);
      return `<div class="item"><div><strong>${esc(e.title)}</strong> ${e.visible===false?pill('Скрыто'):''} ${e.cancelled?pill('Отменено','warn'):''}<br><small>${format(e.date)} · ${timing}${e.weekly?' · еженедельно':''}</small>
      ${e.reason?`<p>${esc(e.reason)}</p>`:''}</div>${model.admin?`<div class="actions"><button data-event="${esc(e.id)}" data-date="${e.originalDate}">Изменить дату</button>${e.weekly?`<button data-event="${esc(e.id)}">Серия</button>`:''}</div>`:''}</div>`;
    }).join(''):'<p>В этом периоде нет событий.</p>'}</div>`;
}
function select(label,name,options,current) {
  return `<label class="field">${label}<select name="${name}">${options.map(([value,text])=>`<option value="${value}" ${value===current?'selected':''}>${text}</option>`).join('')}</select></label>`;
}
function editEvent(id,originalDate) {
  const series=calendar.series.find(e=>e.id===id);
  const occurrence=calendar.events.find(e=>e.id===id&&e.originalDate===originalDate);
  const event=occurrence||series||{};
  modal(originalDate?'Отдельная дата':series?'Редактировать событие':'Новое событие',
    field('Название','title',event.title,'text','required')+field('Дата','date',event.date||(month===today.slice(0,7)?today:month+'-01'),'date','required')+
    select('Категория','category',[['youth','Молодёжь'],['church','Вся церковь']],event.category||category)+
    select('Время','mode',[['time','Указать часы'],['all','Весь день'],['tbd','Время уточняется']],event.mode||'time')+
    field('Начало','start',event.start||'15:00','time')+field('Окончание','end',event.end||'16:30','time')+check('Видно участникам','visible',event.visible!==false)+
    (originalDate?check('Отменить эту дату','cancelled',event.cancelled)+field('Причина отмены','reason',event.reason):
      check('Повторять еженедельно','weekly',event.weekly)+field('Последняя дата серии','until',event.until,'date')),
    form=>request('/api/calendar',{...Object.fromEntries(form),id:series?.id,originalDate,weekly:originalDate?series?.weekly:form.has('weekly'),cancelled:form.has('cancelled'),visible:form.has('visible')}));
}
function renderJournal() {
  main.innerHTML=header('Уведомления','Журнал адресных уведомлений и сообщений координатору.')+
    `<section class="card telegram-summary"><h2>Telegram · @brkcrmbot</h2><dl>
    <div><dt>Процесс</dt><dd>${esc(model.telegramState.worker)}</dd></div><div><dt>Режим доставки</dt><dd>${esc(model.telegramState.mode)}</dd></div>
    <div><dt>Привязано</dt><dd>${model.telegramState.linked}</dd></div><div><dt>Последнее успешное обращение</dt><dd>${model.telegramState.lastSuccess?new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Irkutsk'}).format(new Date(model.telegramState.lastSuccess)):'Нет данных'}</dd></div>
    </dl></section>`+`<div class="card stack"><small>Если личная доставка недоступна, попросите участника открыть бота и нажать Start.</small>${model.notifications.length?model.notifications.map(n=>`<div class="item"><div><strong>${esc(n.type)}</strong> · ${esc(n.role)}<br><small>${esc(getPerson(n.personId)?.name)} · ${format(n.date)}</small></div>${pill(esc(n.status==='Доставлено'?'Принято Telegram':n.status),n.status.includes('недоступна')?'warn':'')}</div>`).join(''):'<p>Журнал пока пуст.</p>'}</div>`;
}
async function refresh() {
  model=await request('/api/bootstrap');
  people=model.people||[];
  const sections=mini?[['week','Неделя'],['mine','Мои роли'],['calendar','Календарь']]:[['week','Расписание'],['people','Люди'],['calendar','Календарь'],['journal','Уведомления']];
  nav.innerHTML=sections.map(([key,title])=>`<button data-section="${key}" ${section===key?'class="active" aria-current="page"':''}>${title}</button>`).join('');
  document.querySelector('#account').innerHTML=mini ?
    model.demo?`<select id="demo-person" aria-label="Тестовый участник">${model.demoPeople.map(p=>`<option value="${esc(p.id)}" ${p.id===demoPerson?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`:esc(model.person||'Участник') :
    `<strong>Координатор</strong><small>${model.demo?'Тестовая среда':'Администратор'}</small>`;
  if (section==='calendar') return renderCalendar();
  if (section==='people') return renderPeople();
  if (section==='journal') return renderJournal();
  const result=await request(apiWeek());
  week=result.week;
  firstWeek=result.firstWeek;
  hasPrevious=result.hasPrevious;
  repeating=result.repeating||{};
  if (mini) renderMiniWeek(); else renderAdminWeek();
}

document.addEventListener('change',event=>{
  const target=event.target;
  if (target.id==='week-date' && target.value) {
    date=moveDate(target.value,(7-new Date(target.value+'T12:00Z').getUTCDay())%7);
    task(refresh);
  } else if (target.id==='demo-person') {
    demoPerson=target.value;
    task(refresh);
  } else if (target.hasAttribute('data-check')) task(async()=>{
    await request(apiWeek('check'),{role:target.dataset.id,index:Number(target.dataset.check),done:target.checked});
    await refresh();
  });
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button||dialog.contains(button)||button.closest('#login')) return;
  const {section:next,go,action,role,category:filter,person,event:id,date:occurrence,mini:operation,id:roleId,active}=button.dataset;
  task(async()=>{
    if (next) section=next;
    else if (go) date=moveDate(date,Number(go));
    else if (action==='current-week') date=currentSunday;
    else if (button.dataset.month) {
      const [y,m]=month.split('-').map(Number);
      month=button.dataset.month==='today'?today.slice(0,7):new Date(Date.UTC(y,m-1+Number(button.dataset.month),1)).toISOString().slice(0,7);
    } else if (button.dataset.invite) {
      const result=await request('/api/people/invitation',{id:button.dataset.invite});
      await refresh();
      return modal('Приглашение в Telegram',field('Одноразовая ссылка на 24 часа','url',result.url,'url','readonly')+
        '<p>Передайте ссылку лично участнику. Она погасится после /start.</p>',async()=>{},'Готово');
    } else if (button.dataset.revoke) {
      await request('/api/people/invitation',{id:button.dataset.revoke,revoke:true});
    }
    else if (filter) category=filter;
    else if (role) return editRole(role);
    else if (person) return editPerson(person);
    else if (id) return editEvent(id,occurrence);
    else if (action==='shift') return shiftDialog();
    else if (action==='publish') {
      const differences=week.draft.filter(row=>{
        const old=week.published.find(r=>r.id===row.id);
        return !old||JSON.stringify(old)!==JSON.stringify(row);
      });
      const open=week.draft.filter(r=>{
        const old=week.published.find(p=>p.id===r.id);
        return !r.people.length||r.people.some(id=>old?.time!==r.time||old?.duration!==r.duration||week.responses[r.id]?.[id]!=='confirmed');
      });
      return modal('Публикация недели',
        (differences.length?`<div><h3>Изменения</h3>${differences.map(r=>{
          const old=week.published.find(p=>p.id===r.id);
          const names=ids=>ids.map(id=>getPerson(id)?.name).filter(Boolean).map(esc).join(', ')||'без назначения';
          return `<div>${r.time} · ${esc(r.name)} · ${names(old?.people||[])} → ${names(r.people)}</div>`;
        }).join('')}</div>`:'<p>План совпадает с опубликованной версией.</p>')+
        (open.length?`<div><h3>Роли без подтверждения</h3>${open.map(r=>esc(r.name)).join(', ')}</div>`:''),
        async()=>{await request(apiWeek('publish'),{ack:true});message(differences.length?'План опубликован':'План уже опубликован');},'Опубликовать');
    } else if (action==='create'||action==='copy') await request(apiWeek('create'),{copy:action==='copy'});
    else if (operation==='suggest') {
      const row=week.published.find(r=>r.id===roleId);
      return modal('Предложить замену',`<label class="field">Участник<select name="person">${row.candidates.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>`,
        async form=>{await request(apiWeek('suggest'),{role:roleId,person:form.get('person')});message('Предложение отправлено координатору');},'Предложить');
    } else if (operation) {
      const path=operation==='offer'||operation==='late'?operation:'respond';
      await request(apiWeek(path),{role:roleId,active:active==='true',response:operation});
      message('Ответ сохранён');
    } else return;
    await refresh();
  });
});

async function start() {
  const config=await fetch('/api/config').then(r=>r.json());
  demo=config.demo;

  if (mini&&!demo) {
    init=new URLSearchParams(location.hash.slice(1)).get('tgWebAppData')||'';
    await new Promise(resolve=>{
      const script=document.createElement('script');
      script.src='https://telegram.org/js/telegram-web-app.js';
      script.onload=resolve;
      script.onerror=resolve;
      setTimeout(resolve,1500);
      document.head.append(script);
    });
    const telegram=window.Telegram?.WebApp;
    init=telegram?.initData||init;
    telegram?.ready();
    telegram?.expand();
  }
  try { await refresh(); } catch(error) {
    if (error.status!==401||mini) {main.textContent=error.message;return;}
    main.innerHTML=header('Вход администратора','Молодёжное служение')+
      '<form class="card" id="login">'+field('Пароль','password','','password','required autocomplete="current-password"')+'<button class="primary">Войти</button></form>';
    document.querySelector('#login').onsubmit=event=>{
      event.preventDefault();
      const form=new FormData(event.currentTarget);
      task(async()=>{await request('/api/login',{password:form.get('password')});await refresh();});
    };
  }
}
start().catch(error=>{main.textContent=error.message;});
