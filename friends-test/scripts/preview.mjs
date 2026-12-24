import http from 'node:http';
import app from '../worker/index.js';
import {database} from './local-db.mjs';
const DB=database();
const args=process.argv.slice(2);
const port=Number(process.env.PORT||(args.includes('--port')&&args[args.indexOf('--port')+1])||4173);
http.createServer(async(req,res)=>{
 try{
 const origin='http://'+req.headers.host;
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const request=new Request(origin+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined});
 const response=await app.fetch(request,{DB});
 res.writeHead(response.status,Object.fromEntries(response.headers));
 res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end("Preview failed")}
}).listen(port,'127.0.0.1',()=>console.log('App preview ready on '+port));
