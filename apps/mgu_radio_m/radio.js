'use strict';
// Bounded ADTS sample; Node 8 compatible. No unbounded downloads or background autoplay.
const https = require('https');
const network = require('./network');
const url = require('url');
const MAX = 96 * 1024;
function frameSize(b,i) {
    if (i+7>b.length || b[i]!==255 || (b[i+1]&0xf6)!==0xf0 || ((b[i+2]>>2)&15)>12) return 0;
    const n=((b[i+3]&3)<<11)|(b[i+4]<<3)|(b[i+5]>>5);
    return n >= ((b[i+1]&1)?7:9) && i+n<=b.length ? n : 0;
}
function extractADTS(b) {
    // Stream may start halfway through a frame. Require a sequence, not a single sync word.
    for(let i=0;i+7<b.length;i++) {
        let at=i, count=0, size;
        while ((size=frameSize(b,at))) {at+=size;count++;}
        if(count>=12) return b.slice(i,at);
    }
    throw new Error('No valid ADTS AAC sequence');
}
function sample(address) {
    let req, res, timer, rejecter, done=false;
    const chunks=[]; let bytes=0;
    const promise=new Promise((resolve,reject)=>{
        rejecter=reject;
        function finish(err) {
            if(done)return; done=true; clearTimeout(timer);
            if(res)res.destroy(); if(req)req.destroy();
            if(err)return reject(err);
            try{resolve(extractADTS(Buffer.concat(chunks,bytes)));}catch(e){reject(e);}
        }
        const u=url.parse(address);
        if(u.protocol!=='https:' || u.hostname!=='radiorecord.hostingradio.ru' || u.auth || u.port || !/^\/[\w.-]+\.aacp$/.test(u.path)) return finish(new Error('Invalid station URL'));
        timer=setTimeout(()=>finish(new Error('Radio download timeout')),18000);
        try {
            req=https.get(Object.assign(u,{lookup:network.lookup,ecdhCurve:'auto',headers:{'Icy-MetaData':'0','User-Agent':'MGU Radio M Test/0.2'}}),r=>{
                res=r;
                if(r.statusCode!==200)return finish(new Error('HTTP '+r.statusCode));
                if(Number(r.headers['icy-metaint'])>0)return finish(new Error('Unexpected ICY metadata'));
                r.on('data',d=>{const part=d.slice(0,MAX-bytes);chunks.push(part);bytes+=part.length;if(bytes>=MAX)finish();});
                r.on('end',()=>finish()); r.on('error',finish); r.on('aborted',()=>finish(new Error('Stream aborted')));
            });
            req.on('error',finish);
        }catch(e){finish(e);}
    });
    return {promise,cancel(){if(done)return;done=true;clearTimeout(timer);if(res)res.destroy();if(req)req.destroy();rejecter(new Error('Cancelled'));}};
}
module.exports={sample,extractADTS};
