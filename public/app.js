import {secondsOf,shiftPlan,roleStatus} from '/schedule.js';
const mini=location.pathname==='/mini'||location.pathname==='/mini/';
document.body.classList.toggle('mini',mini);
if (mini) document.querySelector('.brand').href='/mini';
const main=document.querySelector('#main');
const nav=document.querySelector('#nav');
const dialog=document.querySelector('#dialog');
const panel=document.querySelector('#panel');
const menuButton=document.querySelector('#menu-button');
const account=document.querySelector('#account');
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
const linkedWeek=new URLSearchParams(location.search).get('week');
const requestedWeek=mini&&/^\d{4}-\d{2}-\d{2}$/.test(linkedWeek||'')&&Number.isFinite(Date.parse(linkedWeek))&&new Date(linkedWeek).getUTCDay()===0?linkedWeek:null;
let archiveView=false, archive;
let date=requestedWeek||currentSunday, recipientCount=0, month=today.slice(0,7), hasPrevious=false;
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
  try { await operation(); } catch(error) { message(error.message||'Не сохранилось, попробуйте ещё раз'); }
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
function dateAndDuration(row) {return `${esc(row.startLocal)} · ${durationText({duration:row.durationSeconds/60})}`;}
async function renderArchive() {
  archive=(await request('/api/archive')).entries;
  main.innerHTML=header('Архив расписаний','Прошлые планы для справки.','<button data-action="live-week">К текущей неделе</button>')+
    `<div class="stack">${archive.map(entry=>`<section class="card stack"><h2>${esc(entry.date.split('-').reverse().join('.'))}</h2>
      <p>${esc(entry.sourceFilename)} · ${esc(entry.items[0].startLocal)}–${esc(entry.endLocal)} · Иркутск</p>
      ${entry.sourceDateNote?`<p class="archive-warning">${esc(entry.sourceDateNote)}</p>`:''}
      <div class="actions"><button data-archive-detail="${entry.date}">Открыть расписание</button>
      <button data-archive-copy="${entry.date}">Создать черновик на основе</button>
      ${entry.hasDocument?`<a href="/api/archive/document?date=${entry.date}" target="_blank" rel="noopener">Оригинал PDF</a>`:
        `<button data-archive-upload="${entry.date}">Добавить PDF</button>`}</div></section>`).join('')}</div>`;
}
function archiveAction(button) {
  const {archiveDetail,archiveCopy,archiveUpload}=button.dataset;
  const entry=archive.find(e=>e.date===(archiveDetail||archiveCopy||archiveUpload));
  if (archiveDetail) return modal('Расписание · '+entry.date,
    (entry.sourceDateNote?`<p class="archive-warning">${esc(entry.sourceDateNote)}</p>`:'')+
    `<ul class="archive-timeline">${entry.items.map(row=>`<li><strong>${dateAndDuration(row)}</strong> · ${esc(row.title)}
      ${row.kind==='marker_or_parallel'?pill('Параллельный маркер'):''}</li>`).join('')}</ul>`,async()=>{},'Готово');
  if (archiveCopy) return modal('Создать черновик на основе '+entry.date,
    field('Будущее воскресенье','archiveDate',currentSunday>today?currentSunday:moveDate(currentSunday,7),'date',`min="${moveDate(today,1)}" required`),
    async form=>{
      const target=form.get('archiveDate');
      await request('/api/weeks/'+encodeURIComponent(target)+'/create',{archive:entry.date});
      date=target;
      archiveView=false;
    },'Создать черновик');
  return modal('Добавить оригинал PDF',
    `<p>${esc(entry.sourceFilename)} · до 2 МБ</p><label class="field">PDF<input name="pdf" type="file" accept="application/pdf,.pdf" required></label>`+
    (entry.sourceDateNote?`<p class="archive-warning">${esc(entry.sourceDateNote)}</p>`+check('Подтверждаю дату 06.12.2026','confirm',false):''),
    async form=>{
      const pdf=form.get('pdf');
      if (pdf.size>2*1024*1024) throw new Error('Файл превышает 2 МБ');
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(new Error('Файл не прочитан'));
        reader.readAsDataURL(pdf);
      });
      return request('/api/archive/document',{date:entry.date,filename:pdf.name,data,confirm:form.has('confirm')});
    },'Сохранить PDF');
}
function addItem() {
  modal('Добавить пункт',field('Название','name','','text','required maxlength="100"')+
    field('Время','time','15:00','time','required step="1"')+field('Длительность, секунд','duration',60,'number','min="1" required')+
    check('Нужен ответственный','required',false),
    form=>request(apiWeek('item'),{name:form.get('name'),time:form.get('time'),duration:Number(form.get('duration')),required:form.has('required')}));
}
function getPerson(id){return people.find(p=>p.id===id);}
function allowed(p,id){return p.active&&(id.startsWith('extra-')||p.roles.includes(id))&&(id!=='close'||p.closing);}
const readiness={empty:['Без ответственного','warn'],pending:['Ждёт ответа',''],declined:['Нужна замена','warn'],confirmed:['Подтверждён','ok'],optional:['Без назначения','']};
const displayTime=value=>value.slice(0,5);
const durationText=row=>{
  const seconds=Math.round(row.duration*60);
  if (!seconds) return 'Маркер';
  if (!(seconds%60)) return row.duration+' мин';
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
};
function responseAt(row,id) {
  const prior=week.published.find(role=>role.id===row.id && role.people.includes(id));
  return prior && prior.time===row.time && prior.duration===row.duration ? week.responses[row.id]?.[id] : undefined;
}
function readinessOf(row) {
  return roleStatus(row,Object.fromEntries(row.people.map(id=>[id,responseAt(row,id)])));
}
function deviation(actual) {
  return actual?.ended?secondsOf(actual.ended)-secondsOf(actual.plannedTime)-Math.round(actual.plannedDuration*60):0;
}
function deltaText(seconds) {
  const abs=Math.abs(seconds), duration=durationText({duration:abs/60});
  return (seconds>0?'+':'−')+duration;
}
function renderAdminWeek() {
  const actions=week ? '<button data-action="item">Добавить пункт</button><button data-action="shift">Сдвиг времени</button><button class="primary" data-action="publish">Опубликовать</button>'
     : '<button class="primary" data-action="blank">Создать расписание</button><button data-action="create">Из шаблона</button><button data-action="copy" '+(hasPrevious?'':'disabled')+'>Копировать прошлую неделю</button>';
  const changed=week&&JSON.stringify(week.draft)!==JSON.stringify(week.published);
  main.innerHTML=header('Расписание служения','Назначьте команду и проверьте ответы на воскресенье.',actions+'<button data-action="archive">Архив</button>')+weekBar(
    changed?pill('Черновик'+(week.version?' · опубликована версия '+week.version:'')):week?pill('Версия '+week.version,'ok'):'');
  if (!week) {
    main.innerHTML+=`<section class="card stack"><p>На это воскресенье расписания пока нет.</p>
      <details><summary>Посмотреть состав шаблона</summary>${model.roles.map(r=>`<div>${esc(r.time)} · ${esc(r.name)}</div>`).join('')}</details></section>`;
    return;
  }
  const groups=Object.fromEntries(Object.keys(readiness).map(key=>[key,week.draft.filter(row=>readinessOf(row)===key)]));
  const pending=week.draft.flatMap(row=>row.people.filter(id=>!responseAt(row,id)||responseAt(row,id)==='pending')
    .map(id=>`${esc(getPerson(id)?.name)} · ${esc(row.name)}`));
  const issues=[...groups.declined,...groups.pending,...groups.empty];
  const actuals=week.actual||{};
  const closing=week.draft.find(r=>r.id==='close');
  const closer=closing?.people[0];
  const checks=week.checks[closer]||{};
  function row(r) {
    const candidates=(week.offers[r.id]||[]).map(getPerson).filter(p=>p&&allowed(p,r.id));
    const actual=actuals[r.id];
    const delta=deviation(actual);
    const canMark=r.duration>0&&week.published.some(p=>p.id===r.id);
    const options=people.filter(p=>allowed(p,r.id)||r.people.includes(p.id)).map(p=>
      `<option value="${esc(p.id)}" ${r.people.includes(p.id)?'selected':''}>${esc(p.name)}</option>`).join('');
    return `<tr data-draft-row="${esc(r.id)}">
      <td>${field('Время','time',r.time,'time','step="1" required'+(actual?.started?' readonly':''))}</td>
      <td>${field('Этап','name',r.name,'text','required maxlength="100"')}<small>${durationText(r)}${r.parallel?' · параллельно':''}${r.fixed?' · фиксировано':''}</small>
      ${actual?.started?`<small class="row-note">Факт ${esc(actual.started)}${actual.ended?'–'+esc(actual.ended):''}</small>`:''}</td>
      <td><label class="field">Ответственный<select name="people" ${r.multiple&&r.people.length>1?'multiple size="3"':''}><option value="">Не назначен</option>${options}</select></label>
      ${r.people.map(id=>badge(responseAt(r,id)||'pending')).join('')}
      ${candidates.length?`<small>Отклики: ${candidates.map(p=>esc(p.name)).join(', ')}</small>`:''}</td>
      <td>${field('Заметка','note',r.note,'text','maxlength="200"')}</td>
      <td><div class="row-actions"><button type="button" data-role="${esc(r.id)}">${r.people.length||r.required===false?'Изменить':'Назначить'}</button>
      ${!actual?.started?`<button type="button" data-remove-draft aria-label="Удалить: ${esc(r.name)}">Удалить</button>`:''}
      ${canMark?`<button type="button" data-actual="${r.id}" data-mark="${actual?.started?'ended':'started'}">${actual?.ended?'Изменить факт':actual?.started?'Закончили':'Начали'}</button>`:''}
      ${delta>0?`<button type="button" data-suggest-shift="${r.id}">Предпросмотр сдвига</button>`:''}</div></td></tr>`;
  }
  main.innerHTML+=`<section class="card schedule"><h2>Расписание недели</h2>
    <form id="schedule-draft"><table><thead><tr><th>Время</th><th>Этап</th><th>Ответственный</th><th>Заметка</th><th>Действие</th></tr></thead>
    <tbody>${week.draft.map(row).join('')}</tbody></table>
    ${week.draft.length?'':'<p>Добавьте первый этап.</p>'}
    <div class="actions"><button type="button" data-action="item">Добавить строку</button><button class="primary">Сохранить черновик</button></div></form></section>`;
  main.innerHTML+=`<section class="card stack readiness"><h2>Готовность к воскресенью</h2><small>Ориентир для сборки · суббота, 20:00–20:30 · Иркутск</small>
  <div class="stat-row">${['confirmed','pending','empty','declined'].map(key=>`<div class="card stat"><small>${readiness[key][0]}</small><strong>${groups[key].length}</strong></div>`).join('')}</div>
  ${issues.length?`<details ${issues.length<=5?'open':''}><summary>На что обратить внимание · ${issues.length}</summary>${issues.map(row=>`<div class="item"><span>${esc(row.name)}</span>${pill(...readiness[readinessOf(row)])}</div>`).join('')}</details>`:'<p>Все обязательные роли подтверждены.</p>'}
  ${pending.length?`<details><summary>Участники без ответа · ${pending.length}</summary>${pending.map(text=>'<div>'+text+'</div>').join('')}</details>`:''}
  <div class="actions"><button class="primary" data-action="share" ${week.version?'':'disabled'}>Скопировать расписание</button>
    <small>${week.version?`Копируется опубликованная версия ${week.version}${changed?' · есть правки в черновике':''}`:'Доступно после первой публикации'}</small></div></section>
  ${closing?`<section class="card closing stack"><div><h2>Закрытие церкви</h2><small>${displayTime(closing.time)} · после уборки</small></div>
  <div>${closer?esc(getPerson(closer)?.name)+' '+badge(responseAt(closing,closer)||'pending'):badge()}</div>
  <div class="actions">${closer&&getPerson(closer)?.closing?pill('Допуск к закрытию','ok'):pill('Дежурный с допуском не выбран','warn')}
    ${week.completed?.[closer] && responseAt(closing,closer)==='confirmed'?pill('Обход завершён','ok'):pill('Обход не завершён')}</div>
  <div><h3>Чек-лист дежурного</h3>${model.checklist.map((text,i)=>`<div>${checks[i]?'✓':'□'} ${text}</div>`).join('')}</div>
  <button class="primary" data-role="close">Назначить ответственного</button></section>
  `:''}`;
}
async function saveScheduleDraft() {
  const form=document.querySelector('#schedule-draft');
  if (!form) return false;
  if (!form.reportValidity()) throw new Error('Проверьте поля расписания');
  const originals=new Map(week.draft.map(row=>[row.id,row]));
  const rows=Array.from(form.querySelectorAll('[data-draft-row]'),element=>{
    const row=originals.get(element.dataset.draftRow);
    return {...row,name:element.querySelector('[name="name"]').value.trim(),
      time:element.querySelector('[name="time"]').value,
      people:Array.from(element.querySelector('[name="people"]').selectedOptions,option=>option.value).filter(Boolean),
      note:element.querySelector('[name="note"]').value.trim()};
  });
  const comparable=items=>items.map(row=>({...row,time:secondsOf(row.time),note:row.note||''}));
  if (JSON.stringify(comparable(rows))===JSON.stringify(comparable(week.draft))) return false;
  await request(apiWeek('draft'),{rows});
  return true;
}

main.addEventListener('submit',event=>{
  if (event.target.id!=='schedule-draft') return;
  event.preventDefault();
  const submit=event.submitter;
  if (submit) submit.disabled=true;
  task(async()=>{
    try {
      await saveScheduleDraft();
      await refresh();
      message('Черновик сохранён');
    } finally { if (submit) submit.disabled=false; }
  });
});

function modal(title,content,onSubmit,label='Сохранить',drawer=false) {
  dialog.classList.toggle('assignment-panel',drawer);
  dialog.innerHTML=`<form><h2>${esc(title)}</h2>${content}<div class="actions"><button type="button" data-close>Отмена</button><button class="primary">${label}</button></div></form>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const submit=event.submitter;
    if (submit) submit.disabled=true;
    task(async()=>{
      try {
        await onSubmit(form);
        dialog.close();
        await refresh();
      } finally { if (submit) submit.disabled=false; }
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
  modal(role.name,field('Время','time',role.time,'time','step="1" required')+
    field('Длительность, секунд','duration',Math.round(role.duration*60),'number',`min="${role.parallel?0:1}" max="86400" required`)+
    field('Рабочее примечание','note',role.note,'text','maxlength="200"')+
    field('Позиция в расписании','position',position+1,'number',`min="1" max="${week.draft.length}" required`)+
    `<label class="field">Ответственные<select name="people" ${role.multiple?'multiple size="4"':''}>${role.multiple?'':'<option value="">Не назначен</option>'}${options}</select></label>`+
    select('Повтор', 'repeat', [['once','Только на эту дату'],['weekly','Каждую неделю'],['stop','Снять постоянное назначение']], Object.hasOwn(week.touched,id)?(week.touched[id].length?'weekly':'stop'):'once')+(repeating[id]?.length?'<small>Постоянное назначение применяется к новым неделям из шаблона.</small>':'')+(delivery?`<fieldset><legend>Личные уведомления</legend>${delivery}</fieldset>`:''),
    async form=>{
      const rows=structuredClone(week.draft);
      rows.splice(position,1);
      rows.splice(Number(form.get('position'))-1,0,{...role,time:form.get('time'),duration:Number(form.get('duration'))/60,note:form.get('note'),people:form.getAll('people').filter(Boolean),repeat:form.get('repeat')==='weekly',stopRepeat:form.get('repeat')==='stop'});
      await request(apiWeek('draft'),{rows});
    },'Сохранить',true);
  dialog.querySelectorAll('[data-delivery]').forEach(button=>button.onclick=()=>task(async()=>{
    await request(apiWeek(button.dataset.delivery),{role:id,person:button.dataset.id});
    button.disabled=true;
    message('Добавлено в журнал доставки');
  }));
}
function actualDialog(id,mark) {
  const row=week.published.find(item=>item.id===id);
  const actual=week.actual?.[id];
  const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Irkutsk',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());
  modal(row.name, `<p>План ${esc(row.time)} · ${durationText(row)}</p>`+
    (actual?.ended?select('Отметка','mark',[['started','Начали'],['ended','Закончили']],mark):field('Отметка','mark',mark,'hidden'))+
    field(mark==='started'?'Начали':'Фактическое время','time',actual?.[mark]||time,'time','step="1" required'),
    form=>request(apiWeek('actual'),{role:id,mark:form.get('mark'),time:form.get('time')}));
}
function shiftDialog(after) {
  const actual=week.actual||{};
  const source=week.draft.find(row=>row.id===after);
  const minutes=source?Math.min(120,Math.ceil(deviation(actual[after])/60)):5;
  const eligible=week.draft.filter(row=>!row.fixed&&!actual[row.id]?.started && (!source||secondsOf(row.time)>secondsOf(source.time)));
  const plan=form=>({
    selected:form.getAll('role'),minutes:Number(form.get('minutes'))
  });
  modal('Сдвиг времени',field('На сколько минут','minutes',minutes,'number','min="-120" max="120" required')+
    `<fieldset><legend>Незапущенные пункты для переноса</legend>${eligible.map(r=>check(r.time+' · '+r.name,'role',!!source,r.id)).join('')||'<small>Подходящих пунктов нет.</small>'}</fieldset>
    <div id="shift-preview" aria-live="polite"></div><small>Фиксированные, начатые и завершённые пункты сохранят своё время. Команда увидит изменения после публикации.</small>`,
    form=>request(apiWeek('shift'),plan(form)),'Применить к черновику');
  const form=dialog.querySelector('form');
  const preview=()=>{
    const {selected,minutes}=plan(new FormData(form));
    const display=dialog.querySelector('#shift-preview');
    try {
      const proposed=shiftPlan(week.draft,actual,selected,minutes);
      display.innerHTML=proposed.filter((row,i)=>row.time!==week.draft[i].time).map(row=>
        `<div>${esc(row.name)} · ${esc(week.draft.find(old=>old.id===row.id).time)} → ${esc(row.time)}</div>`).join('')||'<small>Выбранные пункты сохранят своё время.</small>';
    } catch (error) {display.textContent=error.message;}
  };
  form.oninput=preview;
  preview();
}
async function shareDialog() {
  const {text,version}=await request(apiWeek('share'));
  modal('Опубликованная версия '+version,'<label class="field">Сообщение для группы<textarea readonly rows="13">'+esc(text)+'</textarea></label>',
    async()=>{
      const area=dialog.querySelector('textarea');
      area.select();
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else if (!document.execCommand('copy')) throw new Error('Скопируйте выделенный текст вручную');
      message('Расписание скопировано');
    },'Скопировать текст');
}
function renderMiniWeek() {
  const own=section==='mine';
  const roles=week?.published||[];
  const items=roles.filter(r=>!own||r.people.some(p=>p.own));
  main.innerHTML=header(own?'Мои роли':'Неделя',own?'Ваши назначения и ответы':'Опубликованное расписание команды')+weekBar(week?.version?pill('Версия '+week.version):'');
  const personal=own?(week?.personalChanges || []):[];
  if (!items.length&&!personal.length) {
    main.innerHTML+=`<div class="card stack">${own?'На эту неделю у вас нет назначений.':'Координатор ещё не опубликовал расписание.'}
      <div><button data-section="calendar">Открыть календарь</button></div></div>`;
    return;
  }
  if (personal.length) main.innerHTML+=`<section class="card stack personal-changes">${personal.map(e=>`<div><strong>${esc(e.name)}</strong> · ${esc(e.text)}</div>`).join('')}</section>`;
  const button=(r,operation,label,extra='')=>`<button data-mini="${operation}" data-id="${r.id}" ${extra}>${label}</button>`;
  main.innerHTML+=`<div class="stack">${!own&&week.version>1&&week.changes.length?`<section class="card"><h2>Последние изменения</h2>${week.changes.map(c=>`<div>${esc(c.text)}</div>`).join('')}</section>`:''}
    ${items.map(r=>{
      const self=r.people.some(p=>p.own);
      const open=!r.people.length||r.needsReplacement;
      return `<article class="card stack"><div class="bar" style="margin:0"><h2>${esc(r.name)}</h2><small>${format(date)} · ${displayTime(r.time)} · ${durationText(r)}${r.parallel?' · параллельно':''}</small></div>
        <div>${r.people.map(p=>esc(p.name)).join(', ')||(r.required===false&&!r.parallel?'':'Открытая роль')} ${self?badge(r.ownResponse):r.needsReplacement?badge('declined'):''}</div>
        ${r.note?`<small>${esc(r.note)}</small>`:''}<div class="actions">${self?(r.ownResponse==='pending'?button(r,'confirmed','Буду','class="primary"')+button(r,'declined','Не смогу'):r.ownResponse==='declined'?'<small>Отказ передан координатору</small>':button(r,'declined','Не смогу')+button(r,'late','Задерживаюсь'))+(own&&r.candidates.length?button(r,'suggest','Предложить замену'):''):
          r.canOffer&&(open||r.offered)?button(r,'offer',r.offered?'Отозвать отклик':'Могу помочь',`data-active="${!r.offered}"`):''}</div>
        ${r.offered&&!self?'<small>Отклик отправлен</small>':''}
        ${own&&r.checks&&r.ownResponse==='confirmed'?`<fieldset><legend>Чек-лист закрытия</legend>${model.checklist.map((text,i)=>`<label><input type="checkbox" data-check="${i}" data-id="${r.id}" ${r.checks[i]?'checked':''} ${r.completed?'disabled':''}> ${text}</label>`).join('')}</fieldset>${r.completed?pill('Обход завершён','ok'):button(r,'complete','Завершить обход',model.checklist.every((_,i)=>r.checks[i])?'class="primary"':'disabled')}`:''}
        </article>`;
    }).join('')}</div>`;
}
function renderPeople() {
  main.innerHTML=header('Сотрудники','Допуск по номеру телефона, роли и доступ к расписанию.','<button class="primary" data-person="new">Добавить сотрудника</button>')+
    (people.length?'<div class="search-bar">'+field('Поиск по имени','people-search','','search')+'</div>':'')+
    `<div class="card">${people.length?people.map(p=>{
      const authorized=p.phone&&p.phoneVerified===p.phone&&p.telegram&&p.telegramVerified===p.telegram;
      const phone=p.phone?p.phone.slice(0,2)+' ••• ••• •• '+p.phone.slice(-2):'Номер не добавлен';
      return `<div class="item" data-name="${esc(p.name.toLowerCase())}">
      <div><strong>${esc(p.name)}</strong><br><small>${esc(phone)} · ${p.active?(authorized?'Авторизован':'Ждёт входа'):'Отключён'}${p.deliveryUnavailable?' · Доставка недоступна':''}${p.closing?' · допуск к закрытию':''}</small>
      <small>${model.roles.filter(r=>p.roles.includes(r.id)).map(r=>esc(r.name)).join(' · ')}</small></div>
      <button data-person="${esc(p.id)}">Изменить</button></div>`;
    }).join(''):'Список пока пуст. Добавьте имя и номер телефона сотрудника.'}</div>`;
  const search=main.querySelector('[name="people-search"]');
  if (search) search.oninput=()=>main.querySelectorAll('[data-name]').forEach(row=>{
    row.hidden=!row.dataset.name.includes(search.value.trim().toLowerCase());
  });
}
function editPerson(id) {
  const person=getPerson(id)||{active:true,roles:[]};
  modal(person.name||'Новый сотрудник',field('Имя','name',person.name,'text','required maxlength="100"')+
    field('Номер телефона','phone',person.phone,'tel','required placeholder="+7 900 000 00 01"')+
    field('Имя для сообщения в группу','groupName',person.groupName,'text','maxlength="32"')+
    check('Активен','active',person.active)+check('Допуск к закрытию','closing',person.closing)+
    (person.telegram?check('Отозвать подтверждение номера','unlink',false):'')+
    `<fieldset><legend>Разрешённые роли</legend>${model.roles.map(r=>check(r.name,'roles',person.roles.includes(r.id),r.id)).join('')}</fieldset>`,
    form=>request('/api/people',{id:person.id,name:form.get('name'),phone:form.get('phone'),groupName:form.get('groupName'),
      unlink:form.has('unlink'),active:form.has('active'),closing:form.has('closing'),roles:form.getAll('roles')}));
}
let calendar, journalFilter='';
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
  main.innerHTML=header('Календарь','Asia/Irkutsk',model.admin?`<button class="primary" data-event="new">${calendar.events.length?'Добавить событие':'Добавить первое событие'}</button>`:'')+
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
  const events=model.notifications.filter(n=>!journalFilter || n.status===journalFilter);
  main.innerHTML=header('Уведомления','Журнал адресных уведомлений и сообщений координатору.')+
    `<section class="card telegram-summary"><h2>Telegram · @brkcrmbot</h2><dl>
    <div><dt>Процесс</dt><dd>${esc(model.telegramState.worker)}</dd></div><div><dt>Режим доставки</dt><dd>${esc(model.telegramState.mode)}</dd></div>
    <div><dt>Привязано</dt><dd>${model.telegramState.linked}</dd></div><div><dt>Последнее успешное обращение</dt><dd>${model.telegramState.lastSuccess?new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Irkutsk'}).format(new Date(model.telegramState.lastSuccess)):'Нет данных'}</dd></div>
    </dl></section>`+`<div class="card stack"><label class="field">Статус доставки<select id="journal-filter"><option value="">Все статусы</option>${[...new Set(model.notifications.map(n=>n.status))].map(s=>`<option value="${esc(s)}" ${s===journalFilter?'selected':''}>${esc(s)}</option>`).join('')}</select></label>
    ${events.length?events.map(n=>`<div class="item"><div><strong>${esc(n.type)}</strong> · ${esc(n.role)}<br><small>${esc(getPerson(n.personId)?.name)} · ${format(n.date)} · ${localTime(n.at)}</small>${n.reason?`<small class="row-note">${esc(n.reason)}</small>`:''}</div>${pill(esc(n.status==='Доставлено'?'Принято Telegram':n.status),n.status.includes('недоступна')?'warn':'')}</div>`).join(''):'<p>Здесь появятся назначения, замены, отмены и ответы участников.</p>'}</div>`;
}
const adminSections=[['week','Расписание'],['people','Сотрудники'],['calendar','Календарь'],['journal','Уведомления']];
const miniSections=[['week','Неделя'],['mine','Мои роли'],['calendar','Календарь']];
const navLinks=sections=>sections.map(([key,title])=>`<button data-section="${key}" ${section===key?'class="active" aria-current="page"':''}>${title}</button>`).join('');
const localTime=at=>new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Irkutsk'}).format(new Date(at));
function renderAccount() {
  menuButton.hidden=mini||!model?.admin;
  account.innerHTML=mini ?
    model?.demo?`<select id="demo-person" aria-label="Тестовый участник">${model.demoPeople.map(p=>`<option value="${esc(p.id)}" ${p.id===demoPerson?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`:esc(model?.person||'') :
    model?.admin?`<button class="icon-button" data-panel="inbox" aria-label="Уведомления${model.inbox.unread?', непрочитанных '+model.inbox.unread:''}" aria-haspopup="dialog"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></svg>
      ${model.inbox.unread?`<span class="counter">${model.inbox.unread}</span>`:''}</button>
      <button class="icon-button" data-panel="profile" aria-label="Профиль" aria-haspopup="dialog"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></button>`:'';
}
let panelOpener;
function openPanel(kind, opener) {
  panelOpener=opener;
  panel.dataset.kind=kind;
  const title={menu:'Разделы',inbox:'Уведомления',profile:'Координатор'}[kind];
  panel.innerHTML=`<div class="bar"><h2 id="panel-title">${title}</h2><button class="icon-button" data-panel-close aria-label="Закрыть">×</button></div>
    ${kind==='menu'?'<nav aria-label="Разделы">'+navLinks(adminSections)+'</nav><button data-logout>Выйти</button>':
      kind==='profile'?'<button data-logout>Выйти</button>':'<div id="inbox-content"></div>'}`;
  if (kind==='inbox') renderInbox();
  if (!panel.open) panel.showModal();
}
function renderInbox(error='') {
  const content=panel.querySelector('#inbox-content');
  if (!content) return;
  const {items,unread}=model.inbox;
  content.innerHTML=(error?`<p role="alert">${esc(error)}</p><button data-inbox-retry>Повторить</button>`:'')+
    (!unread?'<p>Нет новых уведомлений. Здесь появятся назначения и ответы команды.</p>':'')+
    items.map(n=>`<div class="item"><div><strong>${esc(n.type)}</strong> · ${esc(n.role)}<br><small>${localTime(n.at)}</small>
      ${n.read?'':pill('Не прочитано')}</div>${n.read?'':`<button data-read="${esc(n.id)}">Прочитать</button>`}</div>`).join('')+
    `<div class="actions"><button data-section="journal">Открыть журнал</button>${unread?'<button data-read-all>Прочитать все</button>':''}</div>`;
}
panel.addEventListener('close',()=>{
  const target=panelOpener;
  panelOpener=null;
  if (target?.isConnected) target.focus();
});
panel.addEventListener('click',event=>{
  if (event.target===panel) {
    const rect=panel.getBoundingClientRect();
    if (event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom) panel.close();
  }
});
menuButton.onclick=()=>openPanel('menu',menuButton);
async function refresh() {
  model=await request('/api/bootstrap?from='+today);
  people=model.people||[];
  nav.hidden=!mini;
  if (mini) nav.innerHTML=navLinks(miniSections);
  renderAccount();
  if (section==='calendar') return renderCalendar();
  if (section==='people') return renderPeople();
  if (section==='journal') return renderJournal();
  if (archiveView&&!mini) return renderArchive();
  const result=await request(apiWeek());
  recipientCount=result.recipientCount||0;
  week=result.week;
  repeating=result.repeating||{};
  hasPrevious=result.hasPrevious;
  if (mini) renderMiniWeek(); else renderAdminWeek();
}

document.addEventListener('change',event=>{
  const target=event.target;
  if (target.id==='journal-filter') {
    journalFilter=target.value;
    renderJournal();
  } else if (target.id==='week-date' && target.value) {
    date=moveDate(target.value,(7-new Date(target.value+'T12:00Z').getUTCDay())%7);
    task(refresh);
  } else if (target.id==='demo-person') {
    demoPerson=target.value;
    task(refresh);
  } else if (target.hasAttribute('data-check')) task(async()=>{
    target.disabled=true;
    try {
      await request(apiWeek('check'),{role:target.dataset.id,index:Number(target.dataset.check),done:target.checked});
      await refresh();
    } catch (error) {
      target.checked=!target.checked;
      target.disabled=false;
      throw error;
    }
  });
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button||dialog.contains(button)||button.closest('#login')) return;
  if (button.dataset.panel) return openPanel(button.dataset.panel,button);
  if (button.hasAttribute('data-panel-close')) return panel.close();
  if (button.hasAttribute('data-logout')) return task(async()=>{
    await request('/api/logout',{});
    panel.close();
    model=null;
    people=[];
    showLogin();
  });
  if (button.dataset.read || button.hasAttribute('data-read-all') || button.hasAttribute('data-inbox-retry')) {
    button.disabled=true;
    task(async()=>{
      try {
        model.inbox=button.hasAttribute('data-inbox-retry')?(await request('/api/bootstrap')).inbox:
          await request('/api/inbox/read',{ids:button.dataset.read?[button.dataset.read]:[],through:button.hasAttribute('data-read-all')?model.inbox.through:null});
        renderAccount();
        panelOpener=account.querySelector('[data-panel="inbox"]');
        renderInbox();
        panel.querySelector('[data-panel-close]').focus();
      } catch(error) { renderInbox(error.message); }
    });
    return;
  }
  const {section:next,go,action,role,category:filter,person,event:id,date:occurrence,mini:operation,id:roleId,active}=button.dataset;
  task(async()=>{
    if (next) {
      section=next;
      archiveView=false;
      if (panel.open) {panelOpener=null; panel.close();}
      await refresh();
      const heading=main.querySelector('h1');
      heading?.setAttribute('tabindex','-1');
      heading?.focus();
      return;
    }
    else if (go) date=moveDate(date,Number(go));
    else if (action==='current-week') date=currentSunday;
    else if (button.dataset.month) {
      const [y,m]=month.split('-').map(Number);
      month=button.dataset.month==='today'?today.slice(0,7):new Date(Date.UTC(y,m-1+Number(button.dataset.month),1)).toISOString().slice(0,7);
    } else if (action==='archive'||action==='live-week') {
      archiveView=action==='archive';
    } else if (button.dataset.archiveDetail || button.dataset.archiveCopy || button.dataset.archiveUpload) {
      return archiveAction(button);
    } else if (button.hasAttribute('data-remove-draft')) {
      button.closest('[data-draft-row]').remove();
      return;
    } else if (action==='item') {
      if (await saveScheduleDraft()) await refresh();
      return addItem();
    }
    else if (filter) category=filter;
    else if (button.dataset.actual) return actualDialog(button.dataset.actual,button.dataset.mark);
    else if (button.dataset.suggestShift) return shiftDialog(button.dataset.suggestShift);
    else if (action==='share') return shareDialog();
    else if (role) {
      if (await saveScheduleDraft()) await refresh();
      return editRole(role);
    }
    else if (person) return editPerson(person);
    else if (id) return editEvent(id,occurrence);
    else if (action==='shift') {
      if (await saveScheduleDraft()) await refresh();
      return shiftDialog();
    }
    else if (action==='publish') {
      if (await saveScheduleDraft()) await refresh();
      const newVersion=JSON.stringify(week.draft)!==JSON.stringify(week.published);
      const differences=week.draft.filter(row=>{
        const old=week.published.find(r=>r.id===row.id);
        return !old||JSON.stringify(old)!==JSON.stringify(row);
      });
      const open=week.draft.filter(r=>{
        const old=week.published.find(p=>p.id===r.id);
        return (r.required!==false&&!r.people.length)||r.people.some(id=>old?.time!==r.time||old?.duration!==r.duration||week.responses[r.id]?.[id]!=='confirmed');
      });
      return modal('Публикация недели',
        (newVersion&&differences.length?`<details><summary>Изменения · ${differences.length}</summary>${differences.map(r=>{
          const old=week.published.find(p=>p.id===r.id);
          const names=ids=>ids.map(id=>getPerson(id)?.name).filter(Boolean).map(esc).join(', ')||'без назначения';
          return `<div>${r.time} · ${esc(r.name)} · ${names(old?.people||[])} → ${names(r.people)}</div>`;
        }).join('')}</details>`:newVersion?'<p>Удалённые этапы будут исключены из новой версии.</p>':'<p>План совпадает с опубликованной версией.</p>')+
        (open.length?`<details open><summary>Роли без подтверждения · ${open.length}</summary><p>${open.map(r=>esc(r.name)).join(', ')}</p></details>`:'')+
        `<p>${format(date)} · версия ${week.version+(newVersion?1:0)} · допущенных адресатов ${recipientCount}</p><small>Режим доставки · ${esc(model.telegramState.mode)}</small>`+
        (newVersion?check('Отправить опубликованный план всей допущенной команде','team',false):''),
        async form=>{await request(apiWeek('publish'),{ack:true,team:form.has('team')});message(newVersion?'План опубликован':'План уже опубликован');},
        open.length?'Опубликовать с пробелами':'Подтвердить публикацию');
    } else if (action==='create'||action==='copy'||action==='blank') await request(apiWeek('create'),{copy:action==='copy',blank:action==='blank'});
    else if (operation==='suggest') {
      const row=week.published.find(r=>r.id===roleId);
      return modal('Предложить замену',`<label class="field">Участник<select name="person">${row.candidates.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>`,
        async form=>{await request(apiWeek('suggest'),{role:roleId,person:form.get('person')});message('Предложение отправлено координатору');},'Предложить');
    } else if (operation) {
      const path=['offer','late','complete'].includes(operation)?operation:'respond';
      button.disabled=true;
      try {
        await request(apiWeek(path),{role:roleId,active:active==='true',response:operation});
        message(operation==='complete'?'Обход завершён':'Ответ сохранён');
      } finally { button.disabled=false; }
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
    if (telegram) {
      const safeArea=()=>{
        for (const edge of ['top','bottom']) {
          const value=Math.max(0,Number(telegram.safeAreaInset?.[edge]||0)+Number(telegram.contentSafeAreaInset?.[edge]||0));
          document.documentElement.style.setProperty('--tg-'+edge,value+'px');
        }
      };
      safeArea();
      telegram.onEvent?.('safeAreaChanged',safeArea);
      telegram.onEvent?.('contentSafeAreaChanged',safeArea);
    }
  }
  try {
    if (mini&&!demo) {
      const session=await request('/api/bootstrap?from='+today);
      if (!requestedWeek&&session.nextPublished) date=session.nextPublished;
    }
    await refresh();
  } catch(error) {
    if (mini) {
      main.innerHTML=header('Расписание команды','')+(error.status===401||error.status===403?
        '<section class="card stack"><h2>Подтвердить номер</h2><p>Доступ не открыт. Попроси администратора добавить твой номер в «Сотрудники».</p><button class="primary" id="confirm-phone">Подтвердить номер</button><button id="retry-mini">Попробовать ещё раз</button><a href="'+esc(config.botUrl)+'">Открыть бота</a><p role="status" id="phone-status"></p></section>':
        '<section class="card stack"><p role="alert">Расписание не загрузилось.</p><button id="retry-mini">Повторить</button></section>');
      const retry=main.querySelector('#retry-mini');
      if (retry) retry.onclick=()=>task(start);
      const confirm=main.querySelector('#confirm-phone');
      if (confirm) confirm.onclick=()=>{
        const status=main.querySelector('#phone-status');
        const telegram=window.Telegram?.WebApp;
        const openBot=()=>{location.href=config.botUrl;};
        if (!telegram?.requestContact || !init || (telegram.isVersionAtLeast && !telegram.isVersionAtLeast('6.9'))) return openBot();
        try {
          telegram.requestContact(sent=>{
            status.textContent=sent?'Номер отправлен. Когда бот подтвердит его, нажмите «Попробовать ещё раз».':'Без подтверждения номера войти нельзя.';
          });
        } catch {openBot();}
      };
      return;
    }
    if (error.status!==401) {main.textContent=error.message;return;}
    showLogin();
  }
}
function showLogin() {
  renderAccount();
  nav.hidden=true;
  main.innerHTML=header('Вход администратора','БХО')+
    '<form class="card" id="login">'+(demo?'':field('Пароль','password','','password','required autocomplete="current-password"'))+'<button class="primary">Войти</button></form>';
  document.querySelector('#login').onsubmit=event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    task(async()=>{await request('/api/login',{password:form.get('password')});await refresh();});
  };
}
start().catch(error=>{main.textContent=error.message;});
