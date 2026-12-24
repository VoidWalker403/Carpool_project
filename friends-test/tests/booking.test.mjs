import {issueSession} from '../worker/auth.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import app from '../worker/index.js';
import {database} from '../scripts/local-db.mjs';
const token=()=>crypto.randomUUID().replaceAll('-','');
async function group(){
 const DB=database();
 const post=async(identity,action,fields={},origin='https://rides.test')=>{
  const request=new Request('https://rides.test/api',{method:'POST',headers:{origin,cookie:(await issueSession(DB,identity)).split(';')[0],'x-carpool':'1','content-type':'application/json'},body:JSON.stringify({action,...fields})});
  const res=await app.fetch(request,{DB});
  return {status:res.status,...await res.json()};
 };
 const host=token();
 const first=await post(host,'create',{title:'Friends',name:'Driver',sample:true});
 assert.equal(first.status,201);
 const {room,invite}=first;
 const cmd=(identity,action,fields={})=>post(identity,action,{room,...fields});
 const add=async name=>{
    const user=token();
    const joined=await cmd(user,'join',{invite,name});assert.equal(joined.status,200);
    assert(!joined.invite);assert(!JSON.stringify(joined).includes('who'));
    return user;
 };
 const a=await add("Maya"), b=await add("Jay");
 return {DB,post,cmd,host,first,room,invite,add,a,b,ride:first.rides[0].id};
}
test('two phones on the last seat, then a cancellation and rebooking',async()=>{
 const {cmd,host,a,b,ride,add}=await group();
 const c=await add('Jaya'),d=await add('Lee');
 await cmd(c,'book',{ride}); await cmd(d,'book',{ride});
 const results=await Promise.all([a,b].map(u=>cmd(u,'book',{ride})));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const snapshot=await cmd(host,'sync');
 assert.equal(snapshot.rides[0].available,0);
 assert.equal(new Set(snapshot.rides[0].passengers).size,3);
 const [winner,other]=results[0].status===200?[a,b]:[b,a];
 assert.equal((await cmd(other,'withdraw',{ride})).status,403);
 assert.equal((await cmd(winner,'withdraw',{ride})).rides[0].available,1);
 assert.equal((await cmd(other,'book',{ride})).rides[0].available,0);
});
test('repeat taps, driver restrictions and control of trip lifecycle',async()=>{
 const {cmd,host,a,b,ride}=await group();
 assert.equal((await cmd(host,'book',{ride})).status,403);
 const attempts=await Promise.all([1,2].map(()=>cmd(a,'book',{ride})));
 assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
 assert.equal((await cmd(b,'cancel',{ride})).status,403);
 assert.equal((await cmd(host,'start',{ride})).rides[0].status,'running');
 assert.equal((await cmd(a,'withdraw',{ride})).status,409);
 assert.equal((await cmd(b,'book',{ride})).status,409);
 assert.equal((await cmd(host,'complete',{ride})).rides[0].status,'completed');
});
test('credentials, rotated invite and group closure isolate groups',async()=>{
 const {post,cmd,room,host,a,invite,ride}=await group();
 assert.equal((await cmd(token(),'sync')).status,403);
 assert.equal((await post(host,'sync',{room},'https://elsewhere.test')).status,403);
 assert.equal((await cmd(a,'rotate')).status,403);
 const rotated=await cmd(host,'rotate');
 assert.notEqual(rotated.invite,invite);
 assert.equal((await cmd(token(),'join',{invite,name:'Dev'})).status,404);
 assert.equal((await cmd(a,'sync')).status,200);
 assert.equal((await cmd(a,'close')).status,403);
 assert.equal((await cmd(host,'close')).closed,true);
 assert.equal((await cmd(a,'book',{ride})).status,404);
});
test('passengers can publish their own rides and decline scheduling conflicts',async()=>{
 const {first,cmd,a,b,host,ride}=await group();
 const departure=first.rides[0].departure;
 const input={from:'Library',to:'Gate',departure,seats:1,fare:60};
 const trip=await cmd(a,'publish',input);
 const second=trip.rides[1].id;
 assert.equal((await cmd(a,'book',{ride})).status,409);
 assert.equal((await cmd(b,'book',{ride:second})).rides[1].available,0);
 assert.equal((await cmd(host,'cancel',{ride:second})).status,403);
 assert.equal((await cmd(a,'cancel',{ride:second})).rides[1].status,'cancelled');
 assert.equal((await cmd(b,'book',{ride})).status,200);
 assert.equal((await cmd(a,'publish',{...input,seats:10})).status,400);
});
test('chat restricted to trip participants at the time of a message',async()=>{
 const {cmd,host,a,b,ride}=await group();
 await cmd(a,'book',{ride});
 const message=await cmd(a,'message',{ride,text:'Near the tree'});
 assert.equal(message.status,200);
 assert.equal((await cmd(host,'sync')).rides[0].chat[0].text,'Near the tree');
 assert.equal((await cmd(b,'sync')).rides[0].chat,undefined);
 assert.equal((await cmd(b,'message',{ride,text:'Hey'})).status,403);
 assert.equal((await cmd(b,'book',{ride})).rides[0].chat.length,0);
 assert.equal((await cmd(a,'withdraw',{ride})).rides[0].chat,undefined);
});
test('expiry and revocation',async()=>{
 const {cmd,host,a,DB,room,invite}=await group();
 assert.equal((await cmd(a,'leave')).closed,true);
 assert.equal((await cmd(a,'sync')).status,403);
 await DB.prepare('UPDATE ride_groups SET expires_at=? WHERE id=?').bind(1,room).run();
 assert.equal((await cmd(host,'sync')).status,404);
 assert.equal((await cmd(token(),'join',{invite,name:'Dev'})).status,404);
});
test('anonymous visitors and device IDs cannot read or create groups, even with a link',async()=>{
 const {room,invite,DB}=await group();
 for (const action of ['peek','join','groups','create','sync','book','publish','close']){
   const r=await app.fetch(new Request('https://rides.test/api',{method:'POST',headers:{'x-ride-device':token(),'x-carpool':'1','content-type':'application/json'},body:JSON.stringify({action,room,invite})}),{DB});
   assert.equal(r.status,401);
 }
});
test('same account on another phone sees memberships but strangers cannot list them',async()=>{
 const {host,room,cmd,a}=await group();
 assert.equal((await cmd(host,'groups')).groups[0].id,room);
 assert.equal((await cmd(a,'groups')).groups[0].id,room);
 assert.deepEqual((await cmd(token(),'groups')).groups,[]);
});
