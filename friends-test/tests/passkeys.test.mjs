import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateKeyPairSync,randomBytes,createHash,sign} from 'node:crypto';
import {encodeCBOR} from '@levischuck/tiny-cbor';
import {database} from '../scripts/local-db.mjs';
import app from '../worker/index.js';

const origin='https://carpool.example.test';
const hash=x=>createHash('sha256').update(x).digest();
const enc=x=>Buffer.from(x).toString('base64url');

// A disposable test authenticator. Real passkeys never leave the device.
function testAuthenticator(){
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const {x,y}=publicKey.export({format:'jwk'});
  const pub=encodeCBOR(new Map([[1,2],[3,-7],[-1,1],[-2,new Uint8Array(Buffer.from(x,'base64url'))],[-3,new Uint8Array(Buffer.from(y,'base64url'))]]));
  const raw=randomBytes(32),id=enc(raw);
  const common={type:'public-key',id,rawId:id,clientExtensionResults:{}};
  let handle;
  return (opts,site=origin)=>{
    const register=!!opts.user;
    const client=Buffer.from(JSON.stringify({type:register?'webauthn.create':'webauthn.get',origin:site,challenge:opts.challenge,crossOrigin:false}));
    const prefix=Buffer.concat([hash(new URL(origin).hostname),Buffer.from([register?69:5,0,0,0,register?0:1])]);
    if(register){
      handle=opts.user.id;
      const authData=Buffer.concat([prefix,Buffer.alloc(16),Buffer.from([0,32]),raw,pub]);
      const attestationObject=encodeCBOR(new Map([['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(authData)]]));
      return {...common,response:{clientDataJSON:enc(client),attestationObject:enc(attestationObject),transports:['internal']}};
    }
    const signature=sign('sha256',Buffer.concat([prefix,hash(client)]),privateKey);
    return {...common,response:{clientDataJSON:enc(client),authenticatorData:enc(prefix),userHandle:handle,signature:enc(signature)}};
  };
}
export async function checkAuth(dispatch){
  const device=testAuthenticator();
  let cookie='';
  const request=async(action,extra={},path='/auth',from=origin)=>{
    const resp=await dispatch(new Request(origin+path,{method:'POST',headers:{
      origin:from,'content-type':'application/json','x-carpool':'1',cookie,
      'oai-authenticated-user-id':'untrusted','oai-authenticated-user-email':'test@example.invalid'
    },body:JSON.stringify({action,...extra})}));
    const next=resp.headers.getSetCookie();
    if(next.length)cookie=next.map(c=>c.split(';')[0]).join('; ');
    return {status:resp.status,body:await resp.json(),next};
  };
  assert.equal((await request('groups',{},'/api')).status,401);
  assert.equal((await request('register',{},'/auth','https://other.test')).status,403);
  const options=(await request('register')).body.options;
  assert.equal(options.authenticatorSelection.userVerification,'required');
  const registration=device(options);
  const flow=cookie;
  const result=await request('verify',{response:registration});
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert(result.next.some(header=>header.startsWith('__Host-carpool=')&&header.includes('HttpOnly')&&header.includes('Secure')));
  const firstSession=cookie;
  const group=await request('create',{title:'Passkey trial',name:'Driver'},'/api');
  assert.equal(group.status,201);
  assert.equal((await request('logout')).status,200);
  cookie=firstSession;
  assert.equal((await request('groups',{},'/api')).status,401);
  cookie=flow;
  assert.equal((await request('verify',{response:registration})).status,401);
  const foreign=device((await request('login')).body.options,'https://other.test');
  assert.equal((await request('verify',{response:foreign})).status,401);
  const assertion=device((await request('login')).body.options);
  const check=await request('verify',{response:assertion});
  assert.equal(check.status,200,JSON.stringify(check.body));
  assert.equal((await request('groups',{},'/api')).body.groups[0].id,group.body.room);
}
test('register, create group, revoke session and return with the same passkey',async()=>{
 const DB=database();
 await checkAuth(req=>app.fetch(req,{DB}));
});
