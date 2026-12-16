'use strict';
const mgu=require('./kit/mgu');
const fs=require('fs');const path=require('path');
const stations=require('./stations');const radio=require('./radio');const audio=require('./audio');
const network=require('./network');
const W=1600,H=520;
const palette=['#53b9ff','#596eff','#ff3c56','#bd79ff','#21d6b1','#ff9d47','#8dce57','#df70aa'];
function draw(cv,idx,status,busy){
    const s=stations[idx], accent=palette[idx%palette.length];
    cv.clear('#101319');cv.fillRect(0,0,W,7,'#182633');
    ['#56baff','#234fa8','#ed3549'].forEach((c,i)=>cv.fillRect(40+i*40,35,32,8,c));
    cv.text('RADIO M  /  RECORD',178,51,29,'#eef2f8',{font:'bold'});
    cv.text('AUDIO TEST   0.2.1',1540,51,25,'#98a7bb',{align:'right'});
    cv.fillRect(38,88,465,337,'#181e29');cv.fillRect(38,88,465,5,accent);
    for(let i=0;i<19;i++){const h=28+((idx*29+i*47+i*i*13)%138);cv.fillRect(64+i*22,226-h/2,10,h,accent);}
    cv.text('RECORD',270,350,48,'#ffffff',{font:'bold',align:'center'});
    cv.text(String(idx+1).padStart(2,'0')+' / '+stations.length,270,391,24,'#a8b6c8',{align:'center'});
    cv.text('INTERNET RADIO',545,126,25,accent,{font:'bold'});
    cv.text(s.name,545,212,s.name.length>22?47:66,'#ffffff',{font:'bold'});
    cv.text('AAC  /  '+s.kbps+' kbps  /  LIVE STREAM SAMPLE',545,270,26,'#a8b6c8');
    cv.fillRect(545,297,995,2,'#303a47');
    cv.text(busy?'TEST IN PROGRESS':'READY / STOPPED',545,339,25,busy?accent:'#8b9bb1',{font:'bold'});
    // Avoid a long log line spilling out of the picture.
    const a=String(status||'Use Test audio while parked').replace(/\s+/g,' ');
    cv.text(a.slice(0,62),545,385,24,'#e1e9f4');
    if(a.length>62)cv.text(a.slice(62,124),545,417,21,'#a8b6c8');
    cv.text('PARKED TEST ONLY   /   Stop before leaving this screen',40,485,26,'#b9c3cf');
    return cv;
}
function start(ctx){
    const ui=ctx.ui,log=ctx.log;let idx=0,status='Select station; press Test audio',job=null,panic=false;
    let visible=true;
    function report(s){status=String(s);log.info('radio: '+status);}
    function stop(){if(job){job.cancelled=true;if(job.download)job.download.cancel();if(job.wake)job.wake();report('Stopping...');}}
    async function test(){
        if(job||panic||!visible)return;
        if(!ctx.signals||!ctx.signals.hasNative||!ctx.signals.hasNative()){report('Native BMW audio unavailable (preview)');return;}
        const j={cancelled:false,download:null,wake:null};job=j;
        let media=null,dir=null,file=null,final='Sample finished';
        try{
            report('Downloading bounded AAC sample...');j.download=radio.sample(stations[idx].url);
            const b=await j.download.promise;j.download=null;if(j.cancelled)throw new Error('Cancelled');
            dir=fs.mkdtempSync('/tmp/mguradio-');fs.chmodSync(dir,0o755);file=path.join(dir,'sample.aac');fs.writeFileSync(file,b,{mode:0o644});fs.chmodSync(file,0o644);
            report('Connecting BMW audio: '+b.length+' bytes');
            media=await audio.openAudio(ctx.signals,s=>log.info('audio: '+s),()=>j.cancelled);
            if(j.cancelled)throw new Error('Cancelled');report('Requesting BMW playback...');await media.play(file);
            if(j.cancelled)throw new Error('Cancelled');report('BMW reports PLAY. Listen now.');
            await new Promise(resolve=>{const t=setTimeout(resolve,9000);j.wake=()=>{clearTimeout(t);resolve();};});
            if(j.cancelled)final='Stopped';
        }catch(e){final=j.cancelled?'Stopped':'Error: '+e.message;}
        finally{
            if(media)try{await media.close();}catch(e){final='Audio cleanup error: '+e.message;}
            if(file)try{fs.unlinkSync(file);}catch(e){log.warn('temp: '+e.message);}
            if(dir)try{fs.rmdirSync(dir);}catch(e){log.warn('temp: '+e.message);}
            job=null;report(final);
        }
    }
    function move(delta){if(job)return;idx=(idx+delta+stations.length)%stations.length;report('Selected '+stations[idx].name);}
    ui.onClick('BTN_PREV',()=>move(-1));ui.onClick('BTN_NEXT',()=>move(1));ui.onClick('BTN_PLAY',()=>{test().catch(e=>report(e.message));});ui.onClick('BTN_STOP',stop);
    let netLines=network.local(),checking=false;
    function netDraw(cv){cv.clear('#101319');cv.text('NETWORK SETTINGS / 0.2.1',40,55,34,'#ffffff',{font:'bold'});netLines.slice(0,9).forEach((line,i)=>cv.text(String(line).slice(0,100),40,110+i*43,25,'#dce8f4'));return cv;}
    ui.onClick('BTN_NET',()=>{if(!job){netLines=network.local();return ui.open('NETWORK');}});
    ui.onClick('BTN_BACK',()=>ui.open('MAIN'));
    ui.onClick('BTN_CHECK',async()=>{if(checking||job)return;checking=true;netLines=network.local().concat(['Testing DNS and HTTPS...']);try{const result=await network.probe(stations[idx].url);netLines=network.local().concat(['Record HTTPS: '+result,network.last()]);log.info('network: '+netLines.join(' | '));}catch(e){netLines.push(e.message);}finally{checking=false;}});
    ctx.loop('NETWORK',2,()=>ui.image('NETWORK_GFX',netDraw(ctx.canvas(W,H))));
    if(ui.onVisible)ui.onVisible((name,on)=>{if(name==='MAIN'){visible=on;if(!on)stop();}});
    if(ctx.onPanic)ctx.onPanic(on=>{panic=on;if(on)stop();});
    if(ctx.app&&ctx.app.on)ctx.app.on('shutdown',stop);
    ctx.loop('MAIN',2,()=>ui.image('MAIN_GFX',draw(ctx.canvas(W,H),idx,status,!!job)));
}
mgu.run({start});
