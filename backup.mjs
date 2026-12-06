import {DatabaseSync, backup} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';

const [source, destination] = process.argv.slice(2);
if (!source || !destination || !existsSync(source) || existsSync(destination) || resolve(source) === resolve(destination)) {
  throw new Error('Укажите существующую SQLite и путь к новому файлу резервной копии');
}
const db = new DatabaseSync(source, {readOnly: true});
try {
  await backup(db, destination);
} finally {
  db.close();
}
const copy = new DatabaseSync(destination, {readOnly:true});
try {
  const check = copy.prepare('PRAGMA integrity_check').get();
  if (check.integrity_check !== 'ok') throw new Error('Проверка целостности копии не пройдена');
  const state = JSON.parse(copy.prepare('SELECT body FROM state WHERE id=1').get().body);
  console.log('Копия проверена. Планов: '+Object.keys(state.weeks).length+'; участников: '+state.people.length);
} finally {
  copy.close();
}
