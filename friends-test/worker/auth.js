import {
  generateRegistrationOptions, generateAuthenticationOptions,
  verifyRegistrationResponse, verifyAuthenticationResponse
} from '@simplewebauthn/server';

const sessionName='__Host-carpool';
const flowName='__Host-carpool-flow';
const lifetime=7*86400;
const nonce=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const digest=async s=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))));
const cookie=(name,key,seconds)=>name+'='+key+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+seconds;
function getCookie(req,name){
  const part=(req.headers.get('Cookie')||'').split(';').map(k=>k.trim()).find(k=>k.startsWith(name+'='));
  const token=part?.slice(name.length+1);
  return /^[0-9a-f]{64}$/.test(token||'')?token:null;
}
function json(status,data,cookies=[]){
  const h=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  for(const c of cookies)h.append('Set-Cookie',c);
  return Response.json(data,{status,headers:h});
}
const failure=(status,error)=>json(status,{error});
export async function session(req,db){
  const key=getCookie(req,sessionName);
  if(!key)return null;
  return (await db.prepare('SELECT account FROM sessions WHERE id=? AND expires>?').bind(await digest(key),Date.now()).first())?.account||null;
}
export async function issueSession(db,account){
  const token=nonce(),now=Date.now();
  await db.prepare('DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires<=? LIMIT 50)').bind(now).run();
  await db.prepare('INSERT INTO sessions(id,account,expires) VALUES(?,?,?)').bind(await digest(token),account,now+lifetime*1000).run();
  return cookie(sessionName,token,lifetime);
}
async function retire(req,db){
  const current=getCookie(req,sessionName);
  if(current)await db.prepare('DELETE FROM sessions WHERE id=?').bind(await digest(current)).run();
}
async function begin(mode,db,rpID){
  const account=crypto.randomUUID();
  const register=mode==='register';
  const options=register?await generateRegistrationOptions({
    rpID,rpName:'Carpool Together',userName:'Carpool '+account.slice(0,6),
    userID:new TextEncoder().encode(account),attestationType:'none',
    supportedAlgorithmIDs:[-7,-257],timeout:120000,
    authenticatorSelection:{residentKey:'required',userVerification:'required'}
  }):await generateAuthenticationOptions({rpID,userVerification:'required',timeout:120000});
  const token=nonce(),now=Date.now();
  await db.prepare('DELETE FROM challenges WHERE id IN (SELECT id FROM challenges WHERE expires<=? LIMIT 50)').bind(now).run();
  const result=await db.prepare('INSERT INTO challenges(id,challenge,mode,account,expires) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM challenges)<2000')
      .bind(await digest(token),options.challenge,mode,account,now+180000).run();
  if(!result.meta.changes)return failure(429,'Please try again in a few minutes.');
  return json(200,{options},[cookie(flowName,token,180)]);
}
const denied=()=>failure(401,'Passkey verification failed. Try again in your usual browser.');
async function finish(req,db,url,response){
  const key=getCookie(req,flowName);
  if(!key||!response||typeof response.id!=='string'||response.id.length>2048)return denied();
  // DELETE RETURNING consumes the challenge only once, including on verification failure.
  const flow=await db.prepare('DELETE FROM challenges WHERE id=? AND expires>? RETURNING challenge,mode,account')
    .bind(await digest(key),Date.now()).first();
  if(!flow)return denied();
  const expected={response,expectedOrigin:url.origin,expectedRPID:url.hostname,
    expectedChallenge:flow.challenge,requireUserVerification:true};
  let account;
  if(flow.mode==='register'){
    const check=await verifyRegistrationResponse({...expected,supportedAlgorithmIDs:[-7,-257]}).catch(()=>null);
    if(!check?.verified||!check.registrationInfo.userVerified)return denied();
    const c=check.registrationInfo.credential;
    if(c.id!==response.id)return denied();
    account=flow.account;
    const inserted=await db.prepare('INSERT OR IGNORE INTO accounts(credential,account,public_key,counter,registered_at) VALUES(?,?,?,?,?)')
      .bind(c.id,account,btoa(String.fromCharCode(...c.publicKey)),c.counter,Date.now()).run();
    if(!inserted.meta.changes)return denied();
  }else{
    const saved=await db.prepare('SELECT account,public_key,counter FROM accounts WHERE credential=?').bind(response.id).first();
    if(!saved)return denied();
    account=saved.account;
    if(response.response?.userHandle&&response.response.userHandle!==btoa(account))return denied();
    const credential={id:response.id,publicKey:Uint8Array.from(atob(saved.public_key),x=>x.charCodeAt(0)),counter:saved.counter};
    const check=await verifyAuthenticationResponse({...expected,credential}).catch(()=>null);
    if(!check?.verified||!check.authenticationInfo.userVerified)return denied();
    const count=check.authenticationInfo.newCounter;
    if(count!==saved.counter){
      const result=await db.prepare('UPDATE accounts SET counter=? WHERE credential=? AND counter=?')
        .bind(count,response.id,saved.counter).run();
      if(!result.meta.changes)return denied();
    }
  }
  await retire(req,db);
  return json(200,{ok:true},[await issueSession(db,account),cookie(flowName,'',0)]);
}
export async function bodyText(req,limit){
  if(Number(req.headers.get('Content-Length')||0)>limit)return null;
  const reader=req.body?.getReader();
  if(!reader)return '';
  let total=0,text='';
  const decoder=new TextDecoder();
  for(;;){
    const {value,done}=await reader.read();
    if(done)return text+decoder.decode();
    total+=value.byteLength;
    if(total>limit){await reader.cancel();return null}
    text+=decoder.decode(value,{stream:true});
  }
}
export async function auth(req,db){
  const url=new URL(req.url);
  if(req.method!=='POST'||req.headers.get('Origin')!==url.origin||
     req.headers.get('X-Carpool')!=='1'||!req.headers.get('Content-Type')?.startsWith('application/json'))
    return failure(403,'Open Carpool directly to continue.');
  const raw=await bodyText(req,32768);
  if(raw===null)return failure(413,'Request too large.');
  let body;
  try{body=JSON.parse(raw)}catch{return failure(400,'Invalid request.')}
  if(body?.action==='logout'){
    await retire(req,db);
    const key=getCookie(req,flowName);
    if(key)await db.prepare('DELETE FROM challenges WHERE id=?').bind(await digest(key)).run();
    return json(200,{ok:true},[cookie(sessionName,'',0),cookie(flowName,'',0)]);
  }
  if(['register','login'].includes(body?.action))return begin(body.action,db,url.hostname);
  if(body?.action==='verify')return finish(req,db,url,body.response);
  return failure(400,'Unknown action.');
}
