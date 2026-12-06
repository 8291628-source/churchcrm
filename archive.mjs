import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {roles} from './model.mjs';

export const archiveEntries=JSON.parse(readFileSync(new URL('./archive-reference.json',import.meta.url),'utf8')).entries;
export const pdfMaxBytes=2*1024*1024;

const ids=['sound','soundcheck','doors','opening','worship','pulpit','camera','sermon','sermon-prayer','prayer-cards','announcements','break','games','clean','intercessory','close'];
const roleIds={
  '22':ids,
  '29':ids.filter(id=>id!=='intercessory').map(id=>id==='games'?'tea':id),
  '06':ids.filter(id=>id!=='intercessory').map(id=>id==='games'?'tea':id)
};
export function archiveDraft(entry) {
  const keys=roleIds[entry.date.slice(-2)];
  return entry.items.map((row,index)=>{
    const id=keys[index]==='intercessory'?'extra-intercessory':keys[index];
    const role=roles.find(role=>role.id===id);
    return {...role,id,name:row.title,time:row.startLocal,duration:row.durationSeconds/60,people:[],
      ...(row.durationSeconds===0?{parallel:true,required:false}:{})};
  });
}
export function archiveDocument(value) {
  if (typeof value!=='string'||value.length>Math.ceil(pdfMaxBytes/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const data=Buffer.from(value,'base64');
  if (data.length>pdfMaxBytes||data.subarray(0,5).toString()!=='%PDF-'||!data.subarray(-1024).includes(Buffer.from('%%EOF'))) return null;
  return {data,hash:createHash('sha256').update(data).digest('hex')};
}
