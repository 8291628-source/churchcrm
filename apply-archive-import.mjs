import {DatabaseSync,backup} from 'node:sqlite';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {planArchiveImport} from './archive-import.mjs';

const [database,source,mode,snapshot]=process.argv.slice(2);
const apply=mode==='--apply';
if (!database||!existsSync(database)||!source||(!apply&&mode)|| (apply&&(!snapshot||existsSync(snapshot)||resolve(database)===resolve(snapshot)))) {
  throw new Error('Использование: node apply-archive-import.mjs БАЗА ПАКЕТ [--apply НОВАЯ_КОПИЯ]');
}
process.umask(0o077);
const input=JSON.parse(readFileSync(source,'utf8'));
if (apply) {
  const readonly=new DatabaseSync(database,{readOnly:true});
  try {await backup(readonly,snapshot);} finally {readonly.close();}
  const verified=new DatabaseSync(snapshot,{readOnly:true});
  try {
    if (verified.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw new Error('Копия SQLite не прошла проверку');
  } finally {verified.close();}
}
const db=new DatabaseSync(database,{readOnly:!apply});
try {
  if (apply) db.exec('BEGIN IMMEDIATE');
  const current=db.prepare('SELECT body FROM state WHERE id=1').get().body;
  const hashes=new Map(db.prepare('SELECT date, hash FROM archive_pdf').all().map(row=>[row.date,row.hash]));
  const result=planArchiveImport(JSON.parse(current),input,hashes,{preview:!apply});
  if (apply) {
    const snapshotDb=new DatabaseSync(snapshot,{readOnly:true});
    try {
      if (snapshotDb.prepare('SELECT body FROM state WHERE id=1').get().body!==current) throw new Error('База изменилась после создания копии. Остановите приложение и повторите.');
    } finally {snapshotDb.close();}
    db.prepare('UPDATE state SET body=? WHERE id=1').run(JSON.stringify(result.state));
    db.exec('COMMIT');
  }
  console.log(JSON.stringify({applied:apply,reports:result.reports},null,2));
} catch(error) {
  if (apply) db.exec('ROLLBACK');
  throw error;
} finally {db.close();}
