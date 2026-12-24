// Exercise the same UI script and Worker as the hosted site with isolated
// browser state and a simulated identity gateway. No real accounts or network.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import app from '../worker/index.js';
import {database} from '../scripts/local-db.mjs';
const origin='https://rides.test';
async function phone(DB,user,path='/',storage=new Map()){
  const url=new URL(path,origin);
  const identity=user?{'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.invalid'}:{};
  const load=(p,opts={})=>app.fetch(new Request(new URL(p,url),{...opts,headers:{...identity,...opts.headers,origin}}),{DB});
  const home=await load('/');
  const html=await home.text();
  assert.equal(home.headers.get('cache-control'),'no-store');
  assert(!html.includes('@example.invalid'));
  assert.match(html,user?/data-auth="yes"/:/data-auth="no"/);
  const source=await (await load('/ui.js')).text();
  const elements=new Map();
  const element=id=>{
    if(!elements.has(id))elements.set(id,{innerHTML:'',hidden:false,open:false,classList:{add(){}},
      close(){this.open=false},showModal(){this.open=true},setAttribute(){},addEventListener(){}});
    return elements.get(id);
  };
  const sessionStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)};
  const ctx=vm.createContext({
    document:{documentElement:{dataset:{auth:user?'yes':'no'}},getElementById:element,addEventListener(){}},
    navigator:{},sessionStorage,window:{scrollTo(){},addEventListener(){}},
    location:url,history:{replaceState(a,b,next){url.href=new URL(next,url).href}},
    setTimeout(){},clearTimeout(){},setInterval(){},AbortSignal,fetch:load
  });
  await vm.runInContext(source,ctx);
  return {url,element,storage,run:code=>vm.runInContext(code,ctx)};
}
test('invite survives sign-in, seat changes reach the host, and access follows the account',async()=>{
  const DB=database();
  const host=await phone(DB,'driver');
  assert.match(host.element('gate').innerHTML,/Create group/);
  await host.run("change('create',{title:'Gate <A>',name:'Sam',sample:true})");
  assert.match(host.element('inside').innerHTML,/Copy link/);
  const url=host.element('inside').innerHTML.match(/value="(https:\/\/rides.test\/#join=[a-f0-9]{32})"/)[1];
  const signedOut=await phone(DB,null,url);
  assert.match(signedOut.element('gate').innerHTML,/Sign in with ChatGPT/);
  assert(!signedOut.element('gate').innerHTML.includes('Gate'));
  const returnTo=new URL(signedOut.element('gate').innerHTML.match(/href="([^"]+)"/)[1],origin).searchParams.get('return_to');
  assert.equal(returnTo,'/?resume=1');
  const guest=await phone(DB,'guest',returnTo,signedOut.storage);
  assert.match(guest.element('gate').innerHTML,/Gate &lt;A&gt;/);
  assert.equal(guest.url.href,url);
  await guest.run("change('join',{invite:location.hash.slice(6),name:'Alex'})");
  assert.match(guest.element('board').innerHTML,/Book a seat/);
  assert(!guest.element('board').innerHTML.includes('Invite friends'));
  assert.equal(guest.url.href,host.url.href);
  await guest.run("change('book',{ride:state.rides[0].id})");
  assert.match(guest.element('board').innerHTML,/Your seat is booked/);
  await host.run('refresh()');
  assert.match(host.element('board').innerHTML,/2 of 3 seats left/);
  assert.match(host.element('board').innerHTML,/Passengers · Alex/);
  const anotherPhone=await phone(DB,'guest',guest.url.href);
  assert.match(anotherPhone.element('board').innerHTML,/Your seat is booked/);
  const stranger=await phone(DB,'outsider',guest.url.href);
  assert.equal(stranger.element('board').innerHTML,'');
  assert.match(stranger.element('gate').innerHTML,/Use the invite link/);
  await anotherPhone.run("change('withdraw',{ride:state.rides[0].id})");
  await host.run('refresh()');
  assert.match(host.element('board').innerHTML,/3 of 3 seats left/);
});
test('no group details before login and no sign-in redirect to another site',async()=>{
  const visitor=await phone(database(),null,'/?return_to=https://other.invalid/#other');
  assert.match(visitor.element('gate').innerHTML,/href="\/signin-with-chatgpt\?return_to=%2F"/);
  assert.equal(visitor.element('board').innerHTML,'');
  assert(!visitor.element('gate').innerHTML.includes('other.invalid'));
});

