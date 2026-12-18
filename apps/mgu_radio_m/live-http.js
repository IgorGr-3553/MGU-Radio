'use strict';
// Experimental OAP-local transport: one HTTP response, continuous ADTS AAC.
// No external listener, no root, no extra application, no firmware changes.
const http=require('http'),https=require('https'),url=require('url'),crypto=require('crypto');
const network=require('./network'),radio=require('./radio');
const START_MS=5000,MAX_BYTES=512*1024;
function open(address,options){
 const opt=options||{},get=opt.get||https.get,token='/'+crypto.randomBytes(16).toString('hex')+'.aac';
 let source=null,req=null,client=null,server=null,timer=null,started=false,ended=null,readyResolve,readyReject,queue=[],bytes=0,ms=0,sent=0,lastFrame=Date.now(),blocked=false,blockedAt=0,closing=false,listenReady=false,title='';
 const sockets=new Set();
 const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
 ready.catch(()=>{});
 function finish(error){
  if(ended)return;ended=error||new Error('Cancelled');clearInterval(timer);
  if(req)req.destroy();if(source)source.destroy();
  if(client)client.destroy();sockets.forEach(s=>s.destroy());
  if(server)try{server.close();}catch(e){}
  queue=[];bytes=ms=0;readyReject(ended);
 }
 function announce(){if(listenReady&&ms>=START_MS&&!ended){readyResolve('http://127.0.0.1:'+server.address().port+token);}}
 function pump(){
  if(!client||blocked||ended)return;
  while(queue.length&&!blocked){const item=queue.shift();bytes-=item.b.length;ms-=item.ms;
   try{sent+=item.b.length;if(!client.write(item.b)){blocked=true;blockedAt=Date.now();if(source)source.pause();}}catch(e){finish(e);return;}
  }
  if(!blocked&&source)source.resume();
 }
 function frame(b,duration){
  if(ended)return;lastFrame=Date.now();queue.push({b:b,ms:duration});bytes+=b.length;ms+=duration;
  if(bytes>MAX_BYTES){finish(new Error('HTTP AAC buffer exceeded limit'));return;}
  announce();pump();
 }
 const u=url.parse(address);
 if(u.protocol!=='https:'||u.hostname!=='radiorecord.hostingradio.ru'||u.auth||u.port||!/^\/[\w.-]+\.aacp$/.test(u.path||''))finish(new Error('Invalid station URL'));
 else {
  server=http.createServer((r,w)=>{
   if(ended||r.url!==token||(r.method!=='GET'&&r.method!=='HEAD')){w.writeHead(404);w.end();return;}
   if(r.method==='HEAD'){w.writeHead(200,{'Content-Type':'audio/aac','Cache-Control':'no-store','Accept-Ranges':'none','Connection':'close'});w.end();return;}
   if(client){w.writeHead(409);w.end();return;}
   if(r.headers.range&&!/^bytes=0-$/.test(r.headers.range)){w.writeHead(416);w.end();return;}
   if(ms<START_MS&&!started){w.writeHead(503);w.end();return;}
   client=w;started=true;w.writeHead(200,{'Content-Type':'audio/aac','Cache-Control':'no-store','Accept-Ranges':'none','Connection':'close'});
   w.on('drain',()=>{blocked=false;blockedAt=0;pump();});
   w.on('error',e=>finish(e));
   w.on('close',()=>{if(!closing)finish(new Error('BMW HTTP reader disconnected'));});
   pump();
  });
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>{});});
  server.on('error',finish);
  try{server.listen(0,'127.0.0.1',()=>{if(ended){server.close();return;}listenReady=true;announce();});}catch(e){finish(e);}
  if(!ended)timer=setInterval(()=>{if(blocked&&Date.now()-blockedAt>25000)finish(new Error('BMW HTTP reader stalled'));else if(Date.now()-lastFrame>18000&&!blocked)finish(new Error('Radio download timeout'));},1000);
  const parse=radio.parser(frame);
  if(!ended)try{req=get(Object.assign(u,{lookup:network.lookup,agent:false,ecdhCurve:'auto',headers:{'Icy-MetaData':'1','User-Agent':'MGU Radio M/0.2.9'}}),r=>{
   if(ended){r.destroy();return;}source=r;
   if(r.statusCode!==200){finish(new Error('Unexpected radio HTTP response '+r.statusCode));return;}
   let read;try{read=radio.icyReader(r.headers['icy-metaint'],parse,t=>{title=t;});}catch(e){finish(e);return;}
   r.on('data',d=>{if(!ended)try{read(d);}catch(e){finish(e);}});
   r.on('error',finish);r.on('aborted',()=>finish(new Error('Stream aborted')));r.on('end',()=>finish(new Error('Stream ended')));
  });req.on('error',finish);}catch(e){finish(e);}
 }
 return {ready,buffered:()=>Math.max(0,ms),sent:()=>sent,connected:()=>started,error:()=>ended,dropped:()=>0,title:()=>title,cancel(){closing=true;finish(new Error('Cancelled'));}};
}
module.exports={open,START_MS};
