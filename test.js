'use strict';
const assert=require('assert');const fs=require('fs');const path=require('path');
const base=fs.existsSync(path.join(__dirname,'apps','mgu_radio_m'))?'./apps/mgu_radio_m/':'./';
const stations=require(base+'stations');const {extractADTS,sample}=require(base+'radio');const {openAudio}=require(base+'audio');
const frame=Buffer.from([255,241,80,128,1,63,252,11,22]);
const b=Buffer.concat([Buffer.from([9,8,7]),...Array(20).fill(frame),Buffer.from([255,241])]);
assert.strictEqual(extractADTS(b).length,180);assert.throws(()=>extractADTS(Buffer.alloc(100)),/ADTS/);
assert.strictEqual(new Set(stations.map(s=>s.url)).size,stations.length);assert(stations.length===97);
function mock(existing,notReady){
    let list=[{sourceID:4,sinkID:7,mainConnectionID:8,connectionState:2}],calls=[];
    if(existing)list.push({sourceID:2,sinkID:7,mainConnectionID:9,connectionState:2});
    const sig={proxy:async(name)=>({name,getValue:async()=>({state:'PLAYER_STATE_PLAY'})}),onAvailable:async(p,cb)=>cb(true),
        call:async(p,m,a)=>{calls.push([m,a]);switch(m){case 'getListMainSources':return [{name:'OAPGenericMedia',sourceID:2}];case 'getListMainSinks':return [{name:'MediaSink_Front',sinkID:7}];case 'getListMainConnections':return list.slice();case 'connect':if(a.sourceID===2){list=[{sourceID:2,sinkID:7,mainConnectionID:10,connectionState:notReady?1:2}];return {amError:0,mainConnectionID:10};}list.push({sourceID:4,sinkID:7,mainConnectionID:11,connectionState:2});return {amError:0,mainConnectionID:11};case 'disconnect':list=list.filter(c=>c.mainConnectionID!==a.mainConnectionID);return {amError:0};default:return {};}}};
    return {sig,calls};
}
(async()=>{
    await assert.rejects(sample('http://example.com').promise,/Invalid/);
    const a=mock(false,false),m=await openAudio(a.sig,()=>{},()=>false,async()=>{});assert(await m.play('/tmp/test.aac'));await m.close();await m.close();
    assert.strictEqual(a.calls.filter(c=>c[0]==='disconnect').length,1);assert(a.calls.some(c=>c[0]==='connect'&&c[1].sourceID===4));
    const x=mock(true,false);await assert.rejects(openAudio(x.sig,()=>{},()=>false,async()=>{}),/Another/);assert(!x.calls.some(c=>c[0]==='disconnect'||c[0]==='connect'));
    const y=mock(false,true);await assert.rejects(openAudio(y.sig,()=>{},()=>false,async()=>{}),/not ready/);assert(y.calls.some(c=>c[0]==='disconnect'));
    console.log('PASS: 97 unique stations, ADTS frame extraction, invalid URL rejection, mocked playback/restore, occupied source refusal, failed connect cleanup');
})().catch(e=>{console.error(e);process.exitCode=1;});
