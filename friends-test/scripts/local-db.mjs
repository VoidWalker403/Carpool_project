// Same SQL as hosted D1, in a disposable local SQLite database for development.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
export function database(){
 const sql = new DatabaseSync(':memory:');
 for(const file of ['0000_ride_groups.sql','0001_passkeys.sql','0002_safety.sql']){
    sql.exec(fs.readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
 }
 return {prepare(text){
    const s=sql.prepare(text);
    return {bind(...params){ return {
      async run(){await Promise.resolve();return {meta:s.run(...params)}},
      async all(){return {results:s.all(...params)}},
      async first(){await Promise.resolve();return s.get(...params)}
    } }};
 }};
}
