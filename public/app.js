import {secondsOf,formatClock,shiftPlan,roleStatus} from '/schedule.js';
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
const requestedWeek=/^\d{4}-\d{2}-\d{2}$/.test(linkedWeek||'')&&Number.isFinite(Date.parse(linkedWeek))&&new Date(linkedWeek).getUTCDay()===0?linkedWeek:null;
let archiveView=false, archive;
let historical=new URLSearchParams(location.search).get('source')==='archive';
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
function rememberWeek() {
  const url=new URL(location.href);
  url.searchParams.set('week',date);
  if (!mini&&historical) url.searchParams.set('source','archive');
  else url.searchParams.delete('source');
  history.replaceState(null,'',url);
}
function pickWeek(value) {
  date=moveDate(value,(7-new Date(value+'T12:00Z').getUTCDay())%7);
  historical=false;
  archiveView=false;
  stageFilter='';
  rememberWeek();
}
function weekBar(label='') {
  return `<div class="card bar"><div class="actions">
    <button data-go="-7" aria-label="Предыдущая неделя">‹</button><div><div class="week-label">${format(moveDate(date,-6))} – ${format(date)}</div><small>Воскресенье, ${format(date)} · Иркутск</small></div>
    <button data-go="7" aria-label="Следующая неделя">›</button><button data-action="current-week">Текущая неделя</button>
    <button data-action="week-date" aria-haspopup="dialog">Выбрать дату</button></div>${label}</div>`;
}
const dateAndDuration=row=>`${displayTime(row.startLocal)} · ${durationText({duration:row.durationSeconds/60})}`;
const creditTypes={person:'Ответственный',band:'Команда',audioVisual:'Звук / видео'};
function archiveRows(entry) {
  return `<ol class="archive-timeline">${entry.items.map(row=>`<li><strong>${dateAndDuration(row)}</strong> · ${esc(row.title)}
    ${row.kind==='marker_or_parallel'?pill('Параллельный маркер'):''}
    ${row.assignments?.length?`<div class="archive-credits">${row.assignments.map(credit=>`<small>${creditTypes[credit.function]}: ${credit.detail?esc(credit.detail)+' — ':''}${esc(credit.name)}${credit.kind==='unresolved'?' · уточнить':''}</small>`).join('')}</div>`:' <small>—</small>'}
    ${row.note?`<small class="row-note">${esc(row.note)}</small>`:''}</li>`).join('')}</ol>`;
}
function renderHistoricWeek(entry) {
  const switcher=week?'<button data-action="current-source">Черновик и публикация</button>':'';
  main.innerHTML=header('Расписание · '+format(entry.date),'Исторический план из закрытого архива',
    switcher+'<button data-action="archive">Все архивные планы</button>')+weekBar(pill('Архив'))+
    `<section class="card stack">${entry.sourceDateNote?`<p class="archive-warning">${esc(entry.sourceDateNote)}</p>`:''}
      ${entry.hasDocument?`<a href="/api/archive/document?date=${entry.date}" target="_blank" rel="noopener">Оригинал PDF</a>`:''}
      ${archiveRows(entry)}</section>`;
}
async function previewArchiveImport() {
  modal('Предпросмотр импорта назначений',
    '<label class="field">Локальный пакет JSON <input type="file" name="package" accept=".json,application/json" required></label><div id="archive-preview" role="status"></div>',
    async()=>{},'Закрыть');
  const input=dialog.querySelector('[name="package"]');
  input.onchange=()=>task(async()=>{
    const file=input.files[0];
    if (!file||file.size>256000) throw new Error('Выберите JSON размером до 256 КБ');
    const {reports}=await request('/api/archive/import-preview',JSON.parse(await file.text()));
    dialog.querySelector('#archive-preview').innerHTML=reports.map(r=>`<section class="card stack"><h3>${esc(r.date)}</h3>
      <p>Строк: ${r.rows} · совпало: ${r.matchedRows} · назначений: ${r.matchedAssignments} · новых карточек: ${r.newCards}</p>
      <p>Без имени: ${r.unnamedRows} · изменений черновика: ${r.filledDraftRows} · уже обработано: ${r.unchangedRows}</p>
      <p>${r.sourceVerified?'Оригинал проверен':'Оригинал не сверен с этой базой'} · конфликтов: ${r.conflicts.length}</p>
      ${r.conflicts.map(c=>`<small>Строка ${c.row}: ${esc(c.reason)}</small>`).join('')}</section>`).join('');
  });
  dialog.querySelector('form').onsubmit=event=>{event.preventDefault();dialog.close();};
}
async function renderArchive() {
  archive=(await request('/api/archive')).entries;
  main.innerHTML=header('Архив расписаний','Прошлые планы для справки.','<button data-action="live-week">К текущей неделе</button><button data-action="archive-preview">Предпросмотр импорта</button>')+
    `<div class="stack">${archive.map(entry=>`<section class="card stack"><h2>${esc(entry.date.split('-').reverse().join('.'))}</h2>
      <p>${esc(entry.sourceFilename)} · ${displayTime(entry.items[0].startLocal)}–${displayTime(entry.endLocal)} · Иркутск</p>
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
    (entry.sourceDateNote?`<p class="archive-warning">${esc(entry.sourceDateNote)}</p>`:'')+archiveRows(entry)+
    (entry.hasDocument?`<a href="/api/archive/document?date=${entry.date}" target="_blank" rel="noopener">Оригинал PDF</a>`:''),
    async()=>{},'Готово');
  if (archiveCopy) return modal('Создать черновик на основе '+entry.date,
    field('Будущее воскресенье','archiveDate',currentSunday>today?currentSunday:moveDate(currentSunday,7),'date',`min="${moveDate(today,1)}" required`),
    async form=>{
      const target=form.get('archiveDate');
      await request('/api/weeks/'+encodeURIComponent(target)+'/create',{archive:entry.date});
      pickWeek(target);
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
function addItem(after) {
  const index=after?week.draft.findIndex(row=>row.id===after):-1;
  const previous=week.draft[index];
  const next=previous?Math.floor(Math.min(86399,secondsOf(previous.time)+Math.round(previous.duration*60))/60)*60:15*3600;
  editRole(null,{time:formatClock(next,true),position:previous?index+2:week.draft.length+1});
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
const editorViewport=matchMedia('(min-width: 760px)');
let selectedStage=null, editorWeek=null, stageFilter='';
editorViewport.addEventListener('change',()=>{
  if (!mini&&section==='week'&&!archiveView&&week) renderAdminWeek();
});
function renderAdminWeek() {
  const hasArchive=archive?.some(entry=>entry.date===date);
  const actions=week ? '<button data-action="item">Добавить пункт</button><button data-action="shift">Сдвиг времени</button><button class="primary" data-action="publish">Опубликовать</button>'
     : '<button class="primary" data-action="blank">Создать расписание</button><button data-action="create">Из шаблона</button><button data-action="copy" '+(hasPrevious?'':'disabled')+'>Копировать прошлую неделю</button>';
  const changed=week&&JSON.stringify(week.draft)!==JSON.stringify(week.published);
  main.innerHTML=header('Расписание служения','Назначьте команду и проверьте ответы на воскресенье.',actions+(hasArchive?'<button data-action="historic-source">Архив этой даты</button>':'')+'<button data-action="archive">Архив</button>')+weekBar(
    changed?pill('Черновик'+(week.version?' · опубликована версия '+week.version:'')):week?pill('Версия '+week.version,'ok'):'');
  if (!week) {
    main.innerHTML+=`<section class="card stack"><p>На это воскресенье расписания пока нет.</p>
      <details><summary>Посмотреть состав шаблона</summary>${model.roles.map(r=>`<div>${esc(r.time)} · ${esc(r.name)}</div>`).join('')}</details></section>`;
    return;
  }
  const groups=Object.fromEntries(Object.keys(readiness).map(key=>[key,week.draft.filter(row=>readinessOf(row)===key)]));
  const actuals=week.actual||{};
  const stages=week.draft.filter(row=>!stageFilter||readinessOf(row)===stageFilter).sort((a,b)=>secondsOf(a.time)-secondsOf(b.time));
  if (editorWeek!==date || !stages.some(r=>r.id===selectedStage)) selectedStage=stages[0]?.id;
  editorWeek=date;
  main.innerHTML+=`<div class="readiness-bar actions" aria-label="Сводка назначений">
    ${[['confirmed','Подтвердили'],['pending','Ждут ответа'],['declined','Нужна замена'],['empty','Без назначения']].map(([key,title])=>
      `<button data-stage-filter="${key}" aria-pressed="${stageFilter===key}">${title} <strong>${groups[key].length}</strong></button>`).join('')}
    ${week.version?'<button data-action="share">Скопировать расписание</button>':''}</div>
    <div class="day-workspace">
    <section class="card stack"><div class="day-heading"><h2>Лента дня</h2><button type="button" data-action="item">Добавить этап</button></div>
    ${stages.length?`<ol class="day-timeline">${stages.map(r=>{
      const actual=actuals[r.id];
      const names=r.people.map(id=>getPerson(id)?.name).filter(Boolean);
      return `<li><button type="button" class="day-stage" data-role="${esc(r.id)}" aria-pressed="${editorViewport.matches&&r.id===selectedStage}">
        <time datetime="${esc(r.time)}">${displayTime(r.time)}</time><span class="day-stage-body"><strong>${esc(r.name)}</strong>
        <span class="day-person ${names.length?'':'day-open'}">${esc(names.join(', ')||(r.required===false?'—':'Нет ответственного'))}</span>
        ${r.id==='close'?pill('Задача · 5 подпунктов'):''}
        ${r.parallel||r.marker?`<small class="tag">${r.marker?'Маркер':'Параллельно'}</small>`:''}
        <small>${durationText(r)}</small>
        ${actual?.started?`<small>Факт ${esc(actual.started)}${actual.ended?'–'+esc(actual.ended):''}${deviation(actual)?' · '+deltaText(deviation(actual)):''}</small>`:''}</span>
      </button></li>`;
    }).join('')}</ol>`:stageFilter?'<p>Этапов с таким статусом нет.</p>':'<p>Добавьте первый этап.</p>'}</section>
    <section class="card stage-editor" id="stage-editor" aria-label="Редактор этапа">${stages.length?'':'<p>Нажмите «Добавить этап», чтобы заполнить расписание.</p>'}</section></div>`;
  if (selectedStage&&editorViewport.matches) editRole(selectedStage);
}

function modal(title,content,onSubmit,label='Сохранить',sheet=false) {
  dialog.setAttribute('aria-label',title);
  dialog.classList.remove('shift-editor','date-picker-dialog');
  dialog.classList.toggle('stage-sheet',sheet);
  dialog.innerHTML=`<form><h2>${esc(title)}</h2>${content}<div class="actions"><button type="button" data-close>Отмена</button><button class="primary">${label}</button></div></form>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  bindEditor(dialog,onSubmit);
  if (!dialog.open) dialog.showModal();
}
function bindEditor(container,onSubmit) {
  container.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const submit=event.submitter;
    if (submit) submit.disabled=true;
    task(async()=>{
      try {
        await onSubmit(form);
        if (container===dialog) dialog.close();
        await refresh();
      } finally { if (submit) submit.disabled=false; }
    });
  };
}
const field=(label,name,value='',type='text',extra='')=>`<label class="field">${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
const check=(label,name,checked,value='1')=>`<label><input type="checkbox" name="${name}" value="${esc(value)}" ${checked?'checked':''}> ${esc(label)}</label>`;
function editRole(id,newStage) {
  const adding=Boolean(newStage);
  const position=week.draft.findIndex(r=>r.id===id);
  const role=adding?{name:'',time:newStage.time,duration:1,people:[],multiple:true,required:false}:week.draft[position];
  if (!role) return;
  if (!adding) selectedStage=id;
  const actual=week.actual?.[id];
  const locked=actual?.started?' readonly':'';
  const datePath=apiWeek(adding?'item':'draft');
  const inline=editorViewport.matches&&main.querySelector('#stage-editor');
  main.querySelectorAll('.day-stage').forEach(button=>button.setAttribute('aria-pressed',String(Boolean(inline)&&button.dataset.role===id)));
  const candidates=people.filter(p=>allowed(p,id||'extra-new'));
  const options=candidates.map(p=>`<option value="${esc(p.id)}" ${role.people.includes(p.id)?'selected':''}>${esc(p.name)}${week.offers[id]?.includes(p.id)?' · откликнулся':''}</option>`).join('');
  const published=week.published.find(r=>r.id===id);
  const delivery=published?candidates.filter(p=>week.responses[id]?.[p.id]==='pending'||((!published.people.length||published.people.some(pid=>week.responses[id]?.[pid]==='declined'))&&!published.people.includes(p.id))).map(p=>{
    const action=week.responses[id]?.[p.id]==='pending'?'remind':'invite';
    return `<div class="item"><span>${esc(p.name)}${p.telegram?'':' · личная доставка недоступна'}</span><button type="button" data-delivery="${action}" data-id="${esc(p.id)}">${action==='remind'?'Напомнить':'Пригласить'}</button></div>`;
  }).join(''):'';
  const title=adding?'Новый этап':'Редактор этапа';
  const duration=Math.round(role.duration*60);
  const type=role.marker?'marker':role.parallel?'parallel':'normal';
  const typeField=select('Тип этапа','type',[['normal','Обычный'],['parallel','Параллельный'],['marker','Маркер']],type);
  const repeat=Object.hasOwn(week.touched,id)?(week.touched[id].length?'weekly':'stop'):'once';
  const content=field('Этап','name',role.name,'text','required maxlength="100"')+
    `<div class="stage-timing">${field('Начало','time',displayTime(role.time),'time','step="60" required'+locked)}
      ${field('Минуты','durationMinutes',Math.floor(duration/60),'number','min="0" max="1440" required'+locked)}
      ${field('Секунды','durationSeconds',duration%60,'number','min="0" max="59" required'+locked)}</div>`+
    check('Точное время','precise',false)+check('Нужен ответственный','required',role.required!==false)+
    `<label class="field">Ответственные<select name="people" ${role.multiple?'multiple size="4"':''}>${role.multiple?'':'<option value="">Не назначен</option>'}${options}</select></label>`+
    field('Заметка','note',role.note,'text','maxlength="200"')+
    `<details class="stage-options"><summary>Дополнительные настройки</summary>
      ${select('Повтор','repeat',[['once','Только на эту дату'],['weekly','Каждую неделю'],['stop','Снять постоянное назначение']],repeat)}
      ${locked?`<p>Тип начатого этапа защищён</p><input type="hidden" name="type" value="${type}">`:typeField}</details>`+
    (role.id==='close'?`<fieldset class="close-summary"><legend>Обход и закрытие</legend>
      ${published?.people?.length?`<p>Опубликовано: ${esc(getPerson(published.people[0])?.name||'Участник')}</p>`:'<p>Ответственный ещё не опубликован.</p>'}
      ${model.checklist.map((text,i)=>`<div>${week.checks[published?.people[0]]?.[i]?'✓':'□'} ${esc(text)}</div>`).join('')}
      ${week.completed?.[published?.people[0]]?`<small>Завершено ${esc(localTime(week.completed[published.people[0]].at))}</small>`:''}</fieldset>`:'')+
    (delivery?`<fieldset><legend>Личные уведомления</legend>${delivery}</fieldset>`:'')+
    `<div class="actions">
      ${!adding?`<button type="button" data-stage-add>Добавить после выбранного</button>`:''}
      ${published&&role.duration>0?`<button type="button" data-stage-actual>${actual?.ended?'Изменить факт':actual?.started?'Закончили':'Начали'}</button>`:''}
      ${deviation(actual)>0?'<button type="button" data-stage-shift>Предпросмотр сдвига</button>':''}
      ${!adding&&!actual?.started?'<button type="button" data-stage-remove>Удалить этап</button>':''}
    </div>`;
  const save=async form=>{
    const type=form.get('type');
    const duration=type==='marker'?0:Number(form.get('durationMinutes'))*60+Number(form.get('durationSeconds'));
    const timeValue=form.get('time');
    const exactStart=form.has('precise')?formatClock(secondsOf(timeValue),true):timeValue+':'+String(seconds).padStart(2,'0');
    const values={name:form.get('name'),time:exactStart,type,required:form.has('required'),duration,
      note:form.get('note'),people:form.getAll('people').filter(Boolean),repeat:form.get('repeat')==='weekly',stopRepeat:form.get('repeat')==='stop'};
    if (adding) {
      const existing=new Set(week.draft.map(row=>row.id));
      const result=await request(datePath,{...values,position:newStage.position});
      selectedStage=result.week.draft.find(row=>!existing.has(row.id))?.id;
    } else {
      const rows=structuredClone(week.draft);
      rows[position]={...role,...values,duration:duration/60};
      await request(datePath,{rows});
    }
    message('Черновик сохранён');
  };
  if (inline) {
    inline.innerHTML=`<form><h2>${title}</h2>${content}<div class="actions">${adding?'<button type="button" data-stage-cancel>Отмена</button>':''}<button class="primary">Сохранить черновик</button></div></form>`;
    bindEditor(inline,save);
  } else modal(title,content,save,'Сохранить черновик',true);
  const container=inline||dialog;
  const editorForm=container.querySelector('form');
  let seconds=secondsOf(role.time)%60;
  editorForm.elements.namedItem('precise').onchange=event=>{
    const time=editorForm.elements.namedItem('time');
    if (!time.value) return;
    if (!event.target.checked) seconds=secondsOf(time.value)%60;
    const value=displayTime(time.value);
    time.step=event.target.checked?'1':'60';
    time.value=event.target.checked?value+':'+String(seconds).padStart(2,'0'):value;
  };
  editorForm.oninput=()=>{
    editorForm.dataset.dirty='true';
    for (const name of ['durationMinutes','durationSeconds']) {
      const field=editorForm.elements.namedItem(name);
      field.readOnly=Boolean(locked)||editorForm.elements.namedItem('type').value==='marker';
    }
  };
  if (editorForm.elements.namedItem('type').value==='marker') {
    editorForm.oninput();
    delete editorForm.dataset.dirty;
  }
  const stageAdd=container.querySelector('[data-stage-add]');
  const stageCancel=container.querySelector('[data-stage-cancel]');
  const stageActual=container.querySelector('[data-stage-actual]');
  const stageShift=container.querySelector('[data-stage-shift]');
  const stageRemove=container.querySelector('[data-stage-remove]');
  if (stageAdd) stageAdd.onclick=()=>editorForm.dataset.dirty?message('Сохраните изменения этапа перед добавлением'):addItem(id);
  if (stageCancel) stageCancel.onclick=()=>selectedStage?editRole(selectedStage):refresh();
  if (stageActual) stageActual.onclick=()=>actualDialog(id,actual?.started?'ended':'started');
  if (stageShift) stageShift.onclick=()=>shiftDialog(id);
  if (stageRemove) stageRemove.onclick=()=>modal('Удалить этап?',
    `<p>${esc(role.name)} будет удалён из черновика.</p>`,
    async()=>{await request(datePath,{rows:week.draft.filter(row=>row.id!==id)});message('Этап удалён');},'Удалить этап',!inline);
  container.querySelectorAll('[data-delivery]').forEach(button=>button.onclick=()=>task(async()=>{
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
  modal('Сдвиг времени',
    `<div class="shift-grid"><fieldset><legend>Незапущенные этапы</legend>${eligible.map(r=>check(r.time+' · '+r.name,'role',!!source,r.id)).join('')||'<small>Подходящих этапов нет.</small>'}</fieldset>
      <section>${field('Сдвиг, минут','minutes',minutes,'number','min="-120" max="120" required')}
      <h3>Сейчас → После</h3><div id="shift-preview" aria-live="polite"></div></section></div>
      <small>Фиксированные, начатые и завершённые этапы сохранят время. Изменения попадут в черновик.</small>`,
    form=>request(apiWeek('shift'),plan(form)),'Применить к черновику');
  dialog.classList.add('shift-editor');
  const form=dialog.querySelector('form');
  const preview=()=>{
    const {selected,minutes}=plan(new FormData(form));
    const display=dialog.querySelector('#shift-preview');
    try {
      const proposed=shiftPlan(week.draft,actual,selected,minutes);
      const changed=proposed.filter((row,i)=>row.time!==week.draft[i].time);
      const overlaps=(a,b)=>a.id!==b.id&&!a.parallel&&!b.parallel&&!a.marker&&!b.marker&&a.duration>0&&b.duration>0
        &&secondsOf(a.time)<secondsOf(b.time)+Math.round(b.duration*60)
        &&secondsOf(b.time)<secondsOf(a.time)+Math.round(a.duration*60);
      const conflicts=changed.filter(row=>proposed.some(other=>overlaps(row,other)));
      display.innerHTML=(changed.map(row=>
        `<div>${esc(row.name)} · ${esc(week.draft.find(old=>old.id===row.id).time)} → ${esc(row.time)}</div>`).join('')||'<small>Выбранные этапы сохранят время.</small>')+
        (conflicts.length?`<p class="archive-warning">Пересечение этапов: ${conflicts.map(row=>esc(row.name)).join(', ')}.</p>`:'');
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
const miniButton=(r,operation,label,extra='')=>`<button data-mini="${operation}" data-id="${r.id}" ${extra}>${label}</button>`;
let closeDetail=mini&&new URLSearchParams(location.search).get('task')==='close';
if (closeDetail) section='mine';

function openCloseDetail(open) {
  closeDetail=open;
  const url=new URL(location.href);
  if (open) {
    url.searchParams.set('task','close');
    url.searchParams.set('week',date);
  } else url.searchParams.delete('task');
  history.replaceState(null,'',url);
}
function renderCloseTask(role) {
  const back='<button data-close-task="back">К моим задачам</button>';
  main.innerHTML=header('Обход и закрытие',format(date)+' · Иркутск',back)+
    (role?.checks? `<section class="card stack close-task">
      <div class="bar"><strong>Чек-лист закрытия</strong><span class="tag">${role.checklist.filter((_,i)=>role.checks[i]).length} из ${role.checklist.length}</span></div>
      <fieldset><legend>Обязательные пункты</legend>${role.checklist.map((text,i)=>`<label><input type="checkbox" data-check="${i}" data-id="${role.id}" ${role.checks[i]?'checked':''} ${role.completed?'disabled':''}> ${esc(text)}</label>`).join('')}</fieldset>
      ${role.completed?`<p>${pill('Обход завершён','ok')} <small>${esc(localTime(role.completed))}</small></p>`:
        miniButton(role,'complete','Завершить обход',role.checklist.every((_,i)=>role.checks[i])?'class="primary"':'disabled')}</section>`:
      '<section class="card"><p>Задача недоступна на эту неделю.</p></section>');
}
function renderMiniWeek() {
  const own=section==='mine';
  const roles=[...(week?.published||[])].sort((a,b)=>secondsOf(a.time)-secondsOf(b.time));
  const items=roles.filter(r=>!own||r.people.some(p=>p.own));
  if (own&&closeDetail) return renderCloseTask(items.find(r=>r.id==='close'));
  main.innerHTML=header(own?'Мои задачи':'Лента дня',own?'Ваши опубликованные назначения':'Опубликованное расписание команды')+weekBar(week?.version?pill((date<currentSunday?'Прошлая публикация · ': '')+'Версия '+week.version):'');
  if (!items.length) {
    main.innerHTML+=`<section class="card"><p>${own?'На эту неделю у вас нет назначений.':'Координатор ещё не опубликовал расписание.'}</p></section>`;
    return;
  }
  main.innerHTML+=`<ol class="mini-timeline">${items.map(r=>{
    const self=r.people.some(p=>p.own);
    const open=!r.people.length||r.needsReplacement;
    const names=r.people.map(p=>esc(p.name)).join(', ');
    return `<li class="card stack mini-stage"><div class="mini-stage-heading">
      <time datetime="${esc(r.time)}">${displayTime(r.time)}</time><div><h2>${esc(r.name)}</h2>
      ${!own&&r.id==='close'&&!r.checks?'':`<small>${durationText(r)}${r.parallel?' · параллельно':r.marker?' · маркер':''}</small>`}</div></div>
      ${(!own&&r.id==='close')?'':names?`<div>${names}</div>`:r.required!==false?'<small>Нет ответственного</small>':''}
      ${!own&&r.id==='close'&&r.checks?'<button data-close-task="open">Открыть задачу закрытия</button>':''}
      ${own&&self?`<div>${badge(r.ownResponse)}</div><div class="actions">
        ${r.ownResponse==='pending'?miniButton(r,'confirmed','Буду','class="primary"')+miniButton(r,'declined','Не смогу'):
          r.ownResponse==='declined'?'<small>Отказ передан координатору</small>':miniButton(r,'declined','Не смогу')+miniButton(r,'late','Задерживаюсь')}
        ${r.candidates.length?miniButton(r,'suggest','Предложить замену'):''}
        ${r.checks?'<button data-close-task="open">Чек-лист закрытия</button>':''}</div>`:
        !own&&r.canOffer&&(open||r.offered)?miniButton(r,'offer',r.offered?'Отозвать отклик':'Могу помочь',`data-active="${!r.offered}"`):''}
      </li>`;
  }).join('')}</ol>`;
}
function renderMiniProfile() {
  const profile=model.profile;
  main.innerHTML=header('Профиль','Данные для входа в расписание')+
    `<section class="card stack"><h2>${esc(model.person)}</h2>
      <div>Telegram · ${profile?.linked?'привязан':'номер не подтверждён'}</div>
      <div>Телефон · ${esc(profile?.phoneMask||'не указан')}</div>
      <div><button data-section="calendar">Календарь</button></div></section>`;
}

function renderPeople() {
  main.innerHTML=header('Сотрудники','Допуск по номеру телефона, роли и доступ к расписанию.','<button class="primary" data-person="new">Добавить сотрудника</button>')+
    (people.length?'<div class="search-bar">'+field('Поиск по имени','people-search','','search')+'</div>':'')+
    `<div class="card">${people.length?people.map(p=>{
      const authorized=p.phone&&p.phoneVerified===p.phone&&p.telegram&&p.telegramVerified===p.telegram;
      const phone=p.phone?p.phone.slice(0,2)+' ••• ••• •• '+p.phone.slice(-2):'Без телефона';
      return `<div class="item" data-name="${esc(p.name.toLowerCase())}">
      <div><strong>${esc(p.name)}</strong><br><small>${esc(phone)} · ${p.active?(authorized?'Авторизован':p.phone?'Ждёт входа':'Telegram не привязан'):'Отключён'}${p.deliveryUnavailable?' · Доставка недоступна':''}${p.closing?' · допуск к закрытию':''}</small>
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
    field('Номер телефона','phone',person.phone,'tel','placeholder="+7 900 000 00 01"')+
    field('Имя для сообщения в группу','groupName',person.groupName,'text','maxlength="32"')+
    check('Активен','active',person.active)+check('Допуск к закрытию','closing',person.closing)+
    (person.telegram?check('Отозвать подтверждение номера','unlink',false):'')+
    `<fieldset><legend>Разрешённые роли</legend>${model.roles.map(r=>check(r.name,'roles',person.roles.includes(r.id),r.id)).join('')}</fieldset>`,
    form=>request('/api/people',{id:person.id,name:form.get('name'),phone:form.get('phone'),groupName:form.get('groupName'),
      unlink:form.has('unlink'),active:form.has('active'),closing:form.has('closing'),roles:form.getAll('roles')}));
}
let calendar, journalFilter='';
const monthCaption=new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'UTC'});
function monthRange(value) {
  const first=value+'-01';
  const base=new Date(first+'T12:00Z');
  const next=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,1)).toISOString().slice(0,10);
  return {first,base,last:moveDate(next,-1)};
}
function weekDateGrid(value,data) {
  const {first,base,last}=monthRange(value);
  const lead=(base.getUTCDay()+6)%7;
  const length=Number(last.slice(-2));
  const size=Math.ceil((lead+length)/7)*7;
  return `<div class="date-grid">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=>`<small>${d}</small>`).join('')}
    ${Array.from({length:size},(_,i)=>{
      const day=i-lead+1, current=moveDate(first,day-1);
      const isPublished=data.published.includes(current), isArchive=data.archived?.includes(current);
      const status=[isArchive?'Архив':'',isPublished?'Опубликовано':''].filter(Boolean).join(', ');
      if (day<1||day>length) return `<span class="date-outside">${Number(current.slice(-2))}</span>`;
      return `<button class="date-cell" type="button" data-pick-date="${current}" aria-label="${format(current)}${status?', '+status:''}"
        aria-pressed="${current===date}" ${current===today?'aria-current="date"':''}
        ${mini&&!isPublished?'disabled':''}>${day}<span class="date-indicators" aria-hidden="true">
        ${isArchive?'<i class="date-archive"></i>':''}${isPublished?'<i class="date-published"></i>':''}</span></button>`;
    }).join('')}</div>
    <div class="date-legend"><small><i class="date-published"></i> Опубликовано</small>
    ${mini?'':'<small><i class="date-archive"></i> Архив</small>'}</div>`;
}
async function openWeekPicker(value) {
  const {first,base,last}=monthRange(value);
  const data=await request('/api/calendar?from='+first+'&to='+last);
  modal('Выбрать дату',`<div class="week-picker"><div class="date-month">
    <button type="button" data-picker-month="-1" aria-label="Месяц назад">‹</button>
    <strong>${monthCaption.format(base)}</strong>
    <button type="button" data-picker-month="1" aria-label="Месяц вперёд">›</button></div>
    ${weekDateGrid(value,data)}
    <button type="button" class="date-today" data-picker-month="today">Сегодня</button></div>`,async()=>{},'Закрыть');
  dialog.classList.add('date-picker-dialog');
  dialog.querySelector('form').onsubmit=event=>{event.preventDefault();dialog.close();};
  dialog.querySelectorAll('[data-picker-month]').forEach(button=>button.onclick=()=>task(async()=>{
    const shift=button.dataset.pickerMonth;
    const target=shift==='today'?today.slice(0,7):new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+Number(shift),1)).toISOString().slice(0,7);
    await openWeekPicker(target);
    dialog.querySelector('[data-picker-month="'+shift+'"]')?.focus();
  }));
  dialog.querySelectorAll('[data-pick-date]:not(:disabled)').forEach(button=>button.onclick=()=>task(async()=>{
    pickWeek(button.dataset.pickDate);
    section='week';
    dialog.close();
    await refresh();
    main.querySelector('[data-action="week-date"]')?.focus();
  }));
}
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
    <button data-month="1" aria-label="Месяц вперёд">›</button><button data-month="today">Сегодня</button></div>${controls}</div><section class="card schedule-calendar" aria-label="Календарь расписаний">${weekDateGrid(month,calendar)}</section>`+grid+`<div class="card stack calendar-list">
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
const miniSections=[
  ['week','Расписание','M5 5h14v15H5z M8 3v4m8-4v4M5 10h14'],
  ['mine','Мои задачи','M6 4h12v17H6z M9 12l2 2 4-5'],
  ['profile','Профиль','M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21a8 8 0 0 1 16 0']
];
const miniNav=()=>miniSections.map(([key,title,icon])=>`<button data-section="${key}" ${section===key||(section==='calendar'&&key==='profile')?'class="active" aria-current="page"':''}>
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="${icon}"/></svg>
  <span>${title}</span></button>`).join('');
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
  if (mini) {
    nav.innerHTML=miniNav();
    const back=window.Telegram?.WebApp?.BackButton;
    if (closeDetail) back?.show(); else back?.hide();
  }
  renderAccount();
  if (mini&&section==='profile') return renderMiniProfile();
  if (section==='calendar') return renderCalendar();
  if (section==='people') return renderPeople();
  if (section==='journal') return renderJournal();
  if (archiveView&&!mini) return renderArchive();
  const result=await request(apiWeek());
  recipientCount=result.recipientCount||0;
  week=result.week;
  if (!mini) {
    archive=(await request('/api/archive')).entries;
    const entry=archive.find(item=>item.date===date);
    if (entry&&(historical||!week)) return renderHistoricWeek(entry);
  }
  repeating=result.repeating||{};
  hasPrevious=result.hasPrevious;
  if (mini) renderMiniWeek(); else renderAdminWeek();
}

document.addEventListener('change',event=>{
  const target=event.target;
  if (target.id==='journal-filter') {
    journalFilter=target.value;
    renderJournal();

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
    if (mini&&button.dataset.closeTask) {
      section='mine';
      openCloseDetail(button.dataset.closeTask==='open');
      return refresh();
    }
    if (next) {
      if (mini&&closeDetail) openCloseDetail(false);
      section=next;
      archiveView=false;
      if (panel.open) {panelOpener=null; panel.close();}
      await refresh();
      const heading=main.querySelector('h1');
      heading?.setAttribute('tabindex','-1');
      heading?.focus();
      return;
    }
    else if (go) pickWeek(moveDate(date,Number(go)));
    else if (action==='current-week') pickWeek(currentSunday);
    else if (action==='week-date') return openWeekPicker(date.slice(0,7));
    else if (action==='archive-preview') return previewArchiveImport();
    else if (action==='historic-source'||action==='current-source') {
      historical=action==='historic-source';
      rememberWeek();
    } else if (button.dataset.pickDate) {
      pickWeek(button.dataset.pickDate);
      section='week';
    }
    else if (button.dataset.month) {
      const [y,m]=month.split('-').map(Number);
      month=button.dataset.month==='today'?today.slice(0,7):new Date(Date.UTC(y,m-1+Number(button.dataset.month),1)).toISOString().slice(0,7);
    } else if (action==='archive'||action==='live-week') {
      archiveView=action==='archive';
      if (!archiveView) pickWeek(currentSunday);
    } else if (button.dataset.archiveDetail || button.dataset.archiveCopy || button.dataset.archiveUpload) {
      return archiveAction(button);
    } else if (action==='item') return addItem();
    else if (button.dataset.stageFilter) {
      stageFilter=stageFilter===button.dataset.stageFilter?'':button.dataset.stageFilter;
      return renderAdminWeek();
    } else if (filter) category=filter;
    else if (action==='share') return shareDialog();
    else if (role) {
      if (main.querySelector('#stage-editor form[data-dirty]')) return message('Сохраните изменения этапа перед переключением');
      return editRole(role);
    }
    else if (person) return editPerson(person);
    else if (id) return editEvent(id,occurrence);
    else if (action==='shift') return shiftDialog();
    else if (action==='publish') {
      if (main.querySelector('#stage-editor form[data-dirty]')) return message('Сохраните черновик перед публикацией');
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
    if (telegram?.BackButton) {
      telegram.BackButton.onClick(()=>{if(closeDetail){openCloseDetail(false);task(refresh);}});
    }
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
      if (!requestedWeek&&!closeDetail&&session.nextPublished) date=session.nextPublished;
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
