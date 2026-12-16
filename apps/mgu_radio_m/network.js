'use strict';
const dns=require('dns'),https=require('https'),fs=require('fs'),net=require('net');
const HOST='radiorecord.hostingradio.ru';
let last='Not tested';
function doh(ip,hostname,p,host){return new Promise((resolve,reject)=>{
 let req,timer,done=false,parts=[],size=0;
 function finish(e,a){if(done)return;done=true;clearTimeout(timer);if(req)req.destroy();e?reject(e):resolve(a);}
 timer=setTimeout(()=>finish(new Error('timeout')),4000);
 try{req=https.get({hostname:ip,servername:hostname,headers:{Host:hostname,Accept:'application/dns-json'},path:p+encodeURIComponent(host)+'&type=A',agent:false},r=>{
 if(r.statusCode!==200)return finish(new Error('HTTP '+r.statusCode));
 r.on('data',d=>{size+=d.length;if(size>32768)return finish(new Error('oversize'));parts.push(d);});
 r.on('error',finish);r.on('end',()=>{try{const j=JSON.parse(Buffer.concat(parts).toString());const a=(j.Answer||[]).find(x=>x.type===1&&net.isIP(x.data)===4);if(j.Status!==0||!a)throw new Error('no A record');finish(null,a.data);}catch(e){finish(e);}});
 });req.on('error',finish);}catch(e){finish(e);}
});}
function system(host){return new Promise((resolve,reject)=>{let t=setTimeout(()=>reject(new Error('DNS timeout')),3000);dns.lookup(host,{family:4},(e,a)=>{clearTimeout(t);e?reject(e):resolve(a);});});}
async function resolve(host){try{const a=await system(host);last='System DNS: '+a;return a;}catch(e){last='System DNS: '+(e.code||e.message);}
 for(const x of [['1.1.1.1','cloudflare-dns.com','/dns-query?name='],['8.8.8.8','dns.google','/resolve?name=']]){try{const a=await doh(x[0],x[1],x[2],host);last='DoH '+x[0]+': '+a;return a;}catch(e){last+=' / '+x[0]+': '+e.message;}}
 throw new Error(last);}
function lookup(host,opts,cb){if(typeof opts==='function'){cb=opts;opts={};}resolve(host).then(a=>opts&&opts.all?cb(null,[{address:a,family:4}]):cb(null,a,4),cb);}
function local(){let servers=[],lease='Unavailable',leaseDNS='Unavailable';try{servers=(fs.readFileSync('/etc/resolv.conf','utf8').match(/^nameserver\s+\S+/gm)||[]).map(x=>x.split(/\s+/)[1]);}catch(e){}try{const l=JSON.parse(fs.readFileSync('/run/mgu-uplink/lease.json','utf8'));lease=l.interface&&net.isIP(l.ip||'')===4?'Present':'Incomplete';leaseDNS=(l.dns||[]).join(', ');}catch(e){}return ['Uplink lease: '+lease,'Lease DNS: '+leaseDNS,'System DNS: '+(servers.join(', ')||'Unavailable'),'Node DNS: '+dns.getServers().join(', ')];}
function probe(address){return new Promise((resolve)=>{let req,done=false;const t=setTimeout(()=>end('Timeout'),17000);function end(s){if(done)return;done=true;clearTimeout(t);if(req)req.destroy();resolve(s);}try{req=https.get(Object.assign(require('url').parse(address),{lookup,agent:false,ecdhCurve:'auto',headers:{'Icy-MetaData':'0'}}),r=>{r.on('error',()=>{});end('HTTP '+r.statusCode);r.destroy();});req.on('error',e=>end(e.code||e.message));}catch(e){end(e.message);}});}
module.exports={lookup,resolve,local,probe,last:()=>last};
