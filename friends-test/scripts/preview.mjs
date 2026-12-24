import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {readFileSync} from 'node:fs';
const mf=new Miniflare(convertV4MiniflareOptions({cf:false,
  modules:true,scriptPath:'dist/worker.mjs',compatibilityDate:'2026-12-17',
  d1Databases:['DB'],host:'localhost',port:8787
}));
const db=await mf.getD1Database('DB');
for(const migration of ['0000_ride_groups','0001_passkeys', '0002_safety']){
  const sql=readFileSync('drizzle/'+migration+'.sql','utf8').replace(/^--.*$/gm,'');
  for(const statement of sql.split(';').filter(s=>s.trim()))await db.prepare(statement).run();
}
console.log('Carpool local test at '+await mf.ready);

