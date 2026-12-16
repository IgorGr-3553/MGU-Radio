'use strict';
// Based on the supplied MIT MGU Media Client oapmedia.js API contract.
// Does not disconnect an existing OAP connection or force a source change on retries.
const AM='org.genivi.am.commandinterface.CommandControl';
const MP='de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function arr(r){if(Array.isArray(r))return r;if(r&&typeof r==='object')for(const k in r)if(Array.isArray(r[k]))return r[k];return [];}
function good(r){return r&&(r.amError===undefined||r.amError===0||r.amError==='E_OK');}
function available(sig,p){return new Promise((resolve,reject)=>{let done=false;const t=setTimeout(()=>{if(!done){done=true;reject(new Error('Audio service unavailable'));}},10000);sig.onAvailable(p,a=>{if(a&&!done){done=true;clearTimeout(t);resolve();}}).catch(e=>{if(!done){done=true;clearTimeout(t);reject(e);}});});}
async function openAudio(sig,log,cancelled,delay){
    const sleep=delay||wait; const call=(p,m,a)=>sig.call(p,m,a||{},5000);
    const check=()=>{if(cancelled())throw new Error('Cancelled');};
    let am,mp,conn=null,prev=null,sink=null,closed=false,issued=false;
    async function button(b){await call(mp,'sendButtonEvent',{button:b,action:'PRESS'});await call(mp,'sendButtonEvent',{button:b,action:'RELEASE'});}
    async function close(){
        if(closed)return;closed=true;let error=null;
        if(issued&&mp)try{await button('PAUSE');}catch(e){error=e;log('Pause: '+e.message);}
        if(conn!==null){
            try{
                const r=await call(am,'disconnect',{mainConnectionID:conn});if(!good(r))throw new Error('Disconnect refused');
                await sleep(600);
                const list=arr(await call(am,'getListMainConnections'));
                if(prev&&!list.some(c=>c.sinkID===sink)){
                    const restored=await call(am,'connect',{sourceID:prev.sourceID,sinkID:sink});if(!good(restored))throw new Error('Restore refused');
                }
            }catch(e){error=e;log('Restore: '+e.message);}
        }
        if(error)throw error;
    }
    try{
        check(); am=await sig.proxy(AM,'1');await available(sig,am);check();
        mp=await sig.proxy(MP,'OapGenericMedia');await available(sig,mp);check();
        const sources=arr(await call(am,'getListMainSources'));
        const sinks=arr(await call(am,'getListMainSinks'));
        const src=sources.find(x=>/oap.?generic.?media/i.test(x.name));
        const snk=sinks.find(x=>/mediasink.?front/i.test(x.name));
        if(!src||!snk)throw new Error('No OAPGenericMedia or MediaSink_Front');
        sink=snk.sinkID;
        const current=arr(await call(am,'getListMainConnections'));
        if(current.some(c=>c.sinkID===sink&&c.sourceID===src.sourceID))throw new Error('Another OAP audio app is active');
        prev=current.find(c=>c.sinkID===sink&&c.sourceID!==src.sourceID)||null;
        check();const r=await call(am,'connect',{sourceID:src.sourceID,sinkID:sink});
        if(!good(r)||r.mainConnectionID==null)throw new Error('Audio connect refused: '+JSON.stringify(r));
        conn=r.mainConnectionID;log('Audio connection '+conn);
        let ready=false;
        for(let i=0;i<15;i++){check();const c=arr(await call(am,'getListMainConnections')).find(x=>x.mainConnectionID===conn);if(c&&(c.connectionState===undefined||c.connectionState==='CS_CONNECTED'||c.connectionState===2)){ready=true;break;}await sleep(250);}
        if(!ready)throw new Error('Audio connection not ready');
        return {close,async play(file){
            check();if(closed)throw new Error('Audio closed');issued=true;
            const answer=await call(mp,'playFile',{path:file,languageCode:0});log('playFile '+JSON.stringify(answer));
            for(let k=0;k<8;k++){check();await sleep(500);check();const state=await mp.getValue('playerState',3000);if(/PLAYER_STATE_PLAY"/.test(JSON.stringify(state)))return true;}
            // No forced PLAY button: do not accidentally start the previous source.
            throw new Error('BMW player did not report PLAY');
        }};
    }catch(e){try{await close();}catch(c){throw new Error(e.message+'; cleanup: '+c.message);}throw e;}
}
module.exports={openAudio};
