'use strict';
// Live AAC/ADTS transport, one HTTPS connection, bounded RAM; Node 8 compatible.
const https=require('https'), url=require('url'), network=require('./network');
const rates=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350];
const BLOCK_MS=20000, BUFFER_MS=60000, MAX_BYTES=512*1024, MAX_QUEUE=5;
function parser(onFrame){let tail=Buffer.alloc(0);return function(chunk){
 const b=Buffer.concat([tail,chunk]);let i=0;
 while(i+7<=b.length){
  if(b[i]!==255||(b[i+1]&0xf6)!==0xf0||!rates[(b[i+2]>>2)&15]){i++;continue;}
  const n=((b[i+3]&3)<<11)|(b[i+4]<<3)|(b[i+5]>>5),header=(b[i+1]&1)?7:9;
  if(n<=header){i++;continue;} if(i+n>b.length)break;
  // Check the next sync when available, to avoid false sync after a partial start.
  if(i+n+1<b.length&&(b[i+n]!==255||(b[i+n+1]&0xf6)!==0xf0)){i++;continue;}
  onFrame(Buffer.from(b.slice(i,i+n)),1024000*((b[i+6]&3)+1)/rates[(b[i+2]>>2)&15]);i+=n;
 }
 tail=Buffer.from(b.slice(i));if(tail.length>8191)throw new Error('Invalid AAC frame buffer');
};}
function live(address,options){
 const opt=options||{},get=opt.get||https.get;
 let req,res,timer,lastFrame=Date.now(),ended=null,waiting=null,queue=[],frames=[],bytes=0,ms=0,dropped=0;
 function buffered(){return queue.reduce((total,b)=>total+b.ms,0);}
 function flush(){if(!waiting)return;const w=waiting;
  if(queue.length && buffered()>=w.min){waiting=null;w.resolve(queue.shift());}
  else if(ended){waiting=null;w.reject(ended);}
 }
 function finish(e,discard){if(ended){if(discard){queue=[];}return;}ended=e||new Error('Radio stream ended');clearTimeout(timer);if(res)res.destroy();if(req)req.destroy();if(discard)queue=[];frames=[];bytes=ms=0;flush();}
 function arm(){lastFrame=Date.now();if(timer)return;function tick(){const remaining=18000-(Date.now()-lastFrame);if(remaining<=0){finish(new Error('Radio download timeout'));return;}timer=setTimeout(tick,remaining);}timer=setTimeout(tick,18000);}
 function frame(b,duration){if(ended)return;arm();frames.push(b);bytes+=b.length;ms+=duration;
  if(bytes>MAX_BYTES){finish(new Error('AAC block too large'));return;}
  if(ms<BLOCK_MS)return;
  const block={data:Buffer.concat(frames,bytes),ms:ms};frames=[];bytes=ms=0;
  queue.push(block);if(queue.length>MAX_QUEUE){queue.shift();dropped++;}flush();
 }
 const parse=parser(frame);const u=url.parse(address);
 if(u.protocol!=='https:'||u.hostname!=='radiorecord.hostingradio.ru'||u.auth||u.port||!/^\/[\w.-]+\.aacp$/.test(u.path||''))finish(new Error('Invalid station URL'));
 else {arm();try{req=get(Object.assign(u,{lookup:network.lookup,agent:false,ecdhCurve:'auto',headers:{'Icy-MetaData':'0','User-Agent':'MGU Radio M/0.2.6'}}),r=>{
  res=r;if(ended){r.destroy();return;}
  if(r.statusCode!==200){finish(new Error('HTTP '+r.statusCode));return;}
  if(Number(r.headers['icy-metaint'])>0){finish(new Error('Unexpected ICY metadata'));return;}
  r.on('data',d=>{if(ended)return;try{parse(d);}catch(e){finish(e);}});
  r.on('error',finish);r.on('aborted',()=>finish(new Error('Stream aborted')));r.on('end',()=>finish(new Error('Radio stream ended')));
 });req.on('error',finish);if(ended)req.destroy();}catch(e){finish(e);}}
 return {next(minMs){const min=Math.max(0,Math.min(BUFFER_MS,Number(minMs)||0));if(waiting)return Promise.reject(new Error('Concurrent read'));if(queue.length&&buffered()>=min)return Promise.resolve(queue.shift());if(ended)return Promise.reject(ended);return new Promise((resolve,reject)=>{waiting={resolve,reject,min};});},cancel(){finish(new Error('Cancelled'),true);},buffered,dropped:()=>dropped};
}
module.exports={live,parser,BUFFER_MS,BLOCK_MS};
