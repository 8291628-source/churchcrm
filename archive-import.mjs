import {createHash,randomUUID} from 'node:crypto';
import {archiveDraft,archiveEntries} from './archive.mjs';
import {eligible,roles} from './model.mjs';
import {formatClock,secondsOf} from './public/schedule.js';

const functions=new Set(['person','band','audioVisual']);
const clean=value=>String(value??'').normalize('NFC').trim().replace(/\s+/gu,' ');
export const normalizedName=value=>clean(value).toLocaleLowerCase('ru');
const firstWord=name=>normalizedName(name).split(' ')[0];
const exactTime=value=>formatClock(secondsOf(value),true);

export function planArchiveImport(state,input,documentHashes,{preview=false}={}) {
  if (!Array.isArray(input?.documents)||!input.documents.length||input.documents.length>archiveEntries.length) {
    throw new TypeError('Выберите пакет архивных назначений');
  }
  const changes=structuredClone(state);
  changes.archiveAssignments ||= {};
  const reports=[];
  const sourceNames=input.documents.flatMap(document=>Array.isArray(document?.rows)?document.rows:[])
    .flatMap(row=>Array.isArray(row?.credits)?row.credits:[]).filter(credit=>credit?.kind==='person').map(credit=>clean(credit.text));
  const dates=new Set();
  for (const document of input.documents) {
    const entry=archiveEntries.find(item=>item.date===document.date);
    if (!entry||dates.has(entry.date)||!Array.isArray(document.rows)||document.rows.length!==entry.items.length
      ||!(/^[a-f0-9]{64}$/).test(document.sha256)) throw new TypeError('Неверная дата, контрольная сумма или число строк');
    const storedHash=documentHashes.get(entry.date);
    if ((!storedHash&&!preview)||(storedHash&&storedHash!==document.sha256)) throw new TypeError('Оригинал PDF не совпадает с архивом');
    dates.add(entry.date);
    const report={date:entry.date,sourceVerified:Boolean(storedHash),rows:entry.items.length,matchedRows:0,matchedAssignments:0,
      newCards:0,unnamedRows:0,filledDraftRows:0,unchangedRows:0,conflicts:[]};
    const stored=changes.archiveAssignments[entry.date] ||= {};
    const expected=archiveDraft(entry);
    document.rows.forEach((source,index)=>{
      const row=entry.items[index];
      const reference=expected[index];
      if (source.index!==index||clean(source.title)!==row.title||source.time!==row.startLocal||!Array.isArray(source.credits)||!clean(source.section)
        ||source.credits.length>24||source.credits.some(credit=>!functions.has(credit.function)||!['person','label','unresolved'].includes(credit.kind)
          ||!clean(credit.text)||clean(credit.text).length>120)) {
        report.conflicts.push({row:index+1,reason:'Не совпадают реквизиты строки с архивом'});
        return;
      }
      const signature=createHash('sha256').update(JSON.stringify(source)).digest('hex');
      if (stored[index]) {
        report.unchangedRows++;
        if (stored[index].signature!==signature) report.conflicts.push({row:index+1,reason:'Эта строка уже обработана с другими данными'});
        return;
      }
      report.matchedRows++;
      if (!source.credits.some(credit=>credit.kind==='person')) report.unnamedRows++;
      const assignments=[];
      const linked=new Map();
      for (const credit of source.credits) {
        const text=clean(credit.text);
        const base={function:credit.function,kind:credit.kind,text,...(credit.detail?{detail:clean(credit.detail).slice(0,120)}:{})};
        if (credit.kind!=='person') {
          assignments.push(base);
          if (credit.kind==='unresolved') report.conflicts.push({row:index+1,reason:'Имя требует уточнения по оригиналу'});
          continue;
        }
        const same=changes.people.filter(person=>normalizedName(person.name)===normalizedName(text));
        const variants=changes.people.filter(person=>firstWord(person.name)===firstWord(text));
        const ambiguousSource=sourceNames.some(name=>firstWord(name)===firstWord(text)&&normalizedName(name)!==normalizedName(text));
        if (same.length>1||(!same.length&&(variants.length||ambiguousSource))) {
          assignments.push({...base,kind:'unresolved'});
          report.conflicts.push({row:index+1,reason:'Неоднозначная карточка сотрудника'});
          continue;
        }
        const technicalRole=credit.function==='audioVisual'&&/^слайды(?:\s|$)/iu.test(base.detail||'')
          ?{worship:'slides',sermon:'topic-slides'}[reference.id]:null;
        const draftRole=credit.function==='audioVisual'?technicalRole:reference.id;
        let person=same[0];
        if (!person) {
          person={id:randomUUID(),name:text,groupName:'',phone:'',telegram:'',phoneVerified:null,telegramVerified:null,
            active:true,closing:false,roles:draftRole&&draftRole!=='close'?[draftRole]:[]};
          changes.people.push(person);
          report.newCards++;
        }
        assignments.push({...base,personId:person.id});
        report.matchedAssignments++;
        if (draftRole) {
          if (!linked.has(draftRole)) linked.set(draftRole,new Set());
          linked.get(draftRole).add(person.id);
        }
      }
      stored[index]={section:clean(source.section),sourceTitle:clean(source.sourceTitle||source.title),assignments,
        note:clean(source.note).slice(0,1000),signature};
      const draft=changes.weeks[entry.date]?.draft;
      if (!draft) return;
      for (const [roleId,ids] of linked) {
        const candidates=draft.filter(item=>item.id===roleId);
        if (!candidates.length&&roleId!==reference.id) continue;
        const target=candidates[0];
        const canonical=roles.find(role=>role.id===roleId)?.name;
        const names=roleId===reference.id?[row.title,canonical]:[canonical];
        if (candidates.length!==1||exactTime(target.time)!==row.startLocal||!names.includes(target.name)||target.people.length||
          (!target.multiple&&ids.size>1)||[...ids].some(id=>!eligible(changes.people.find(person=>person.id===id),target.id))) {
          report.conflicts.push({row:index+1,reason:'Рабочий черновик отличается или назначение защищено'});
          continue;
        }
        target.people=[...ids];
        report.filledDraftRows++;
      }
    });
    reports.push(report);
  }
  return {state:changes,reports};
}
