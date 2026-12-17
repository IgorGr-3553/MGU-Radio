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
    cv.text('AUDIO TEST   0.2.3',1540,51,25,'#98a7bb',{align:'right'});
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
    let visible=true,view=0,checking=false,netResult=[],favoriteScope=false;
    const views=['Stations','Favorites','Now playing','Settings'];
    const favFile=path.join(ctx.dataDir,'radio-m-favorites.json');
    let favorites=[];
    try {const saved=JSON.parse(fs.readFileSync(favFile,'utf8'));if(Array.isArray(saved))favorites=saved.filter((u,i)=>typeof u==='string'&&saved.indexOf(u)===i&&stations.some(s=>s.url===u));}catch(e){}
    function subset(){return stations.map((s,i)=>i).filter(i=>!favoriteScope||favorites.indexOf(stations[i].url)>=0);}
    function normalize(){const list=subset();if(list.length&&list.indexOf(idx)<0)idx=list[0];}
    function toggleFavorite(i){
        if(job||panic||checking||!stations[i])return;
        const u=stations[i].url,added=favorites.indexOf(u)<0;
        const next=added?favorites.concat([u]):favorites.filter(x=>x!==u);
        try{fs.writeFileSync(favFile+'.tmp',JSON.stringify(next),{mode:0o600});fs.renameSync(favFile+'.tmp',favFile);favorites=next;normalize();report(added?'Added to favorites':'Removed from favorites');}catch(e){report('Favorites save failed: '+e.message);}
    }
    function readJson(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){return null;}}
    function readNetwork(){
        const st=readJson('/run/mgu-uplink/status.json')||{}, wifi=st.wifi||{};
        const lease=readJson(path.join(ctx.dataDir,'uplink.json'));
        const pkg=readJson(path.join(__dirname,'..','package.json'));
        let local=[];try{local=network.local();}catch(e){local=['DNS diagnostic: '+e.message];}
        const clean=v=>String(v===undefined||v===null?'--':v).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,55);
        const names=Array.isArray(wifi.networks)?wifi.networks.slice(0,4).map(n=>clean(n.ssid)+(n.current?' [joined]':n.saved?' [saved]':'')):[];
        return [
          'Uplink: '+clean(st.state)+' | Wi-Fi: '+clean(wifi.link)+' | app lease: '+(lease?'present':'not visible'),
          'SSID: '+clean(wifi.ssid)+' | IP: '+clean(wifi.ip||lease&&lease.ip)+' | signal: '+clean(wifi.signal)+' dBm',
          'Package internet: '+(pkg?String(pkg.mguInternet===true):'unknown')+' | UID: '+(process.getuid?process.getuid():'unknown'),
          local.filter(l=>l.indexOf('System DNS:')===0)[0]||'System DNS: unknown',
          'Last scan (up to 4): '+(names.length?names.join(' / '):'not available'),
          'Wi-Fi join / scan: MGU Store > Settings > Wi-Fi',
          'Test / Stop: run HTTPS check. '+(checking?'Testing...':netResult[0]||'Not tested'),
          netResult[1]||clean(wifi.error||st.error||'')
        ];
    }
    function changeView(v){if(job||checking||panic)return;view=v;if(v===0)favoriteScope=false;if(v===1)favoriteScope=true;normalize();}
    function header(cv){cv.clear('#101319');['#56baff','#234fa8','#ed3549'].forEach((c,i)=>cv.fillRect(40+i*28,15,22,5,c));cv.text('RADIO M 0.2.3',130,30,22,'#eef2f8',{font:'bold'});views.forEach((n,i)=>{const x=40+i*380;cv.fillRect(x,46,360,48,i===view?'#234fa8':'#202838');cv.text(n,x+180,78,24,'#ffffff',{align:'center'});});}
    function tiles(){const list=subset();const pos=list.indexOf(idx);const from=Math.floor(Math.max(0,pos)/8)*8;return list.slice(from,from+8);}
    function grid(cv){header(cv);const list=subset(),items=tiles();if(!items.length)cv.text('No favorites. Use View to return to Stations.',40,180,31,'#dce8f4');
        items.forEach((n,k)=>{const s=stations[n],x=40+(k%4)*380,y=110+Math.floor(k/4)*155,c=palette[n%palette.length];cv.fillRect(x,y,360,140,n===idx?'#2c4260':'#181e29');cv.fillRect(x+12,y+18,64,64,c);cv.text(s.name.replace(/[^A-Za-z0-9]/g,'').slice(0,2).toUpperCase()||'R',x+44,y+60,24,'#ffffff',{align:'center',font:'bold'});cv.text(s.name.slice(0,20),x+86,y+44,22,'#ffffff');cv.text(s.name.slice(20,40),x+86,y+72,20,'#ffffff');cv.text(s.kbps+' kbps',x+86,y+108,19,'#a8b6c8');cv.fillRect(x+288,y+87,60,42,'#303a47');cv.text(favorites.indexOf(s.url)>=0?'FAV':'+ F',x+318,y+114,18,'#ffffff',{align:'center'});});
        cv.text((list.length?String(list.indexOf(idx)+1)+' / '+list.length:'0 / 0')+'   '+String(status).slice(0,85),40,455,22,'#dce8f4');cv.text('Previous / Next: select   |   + Favorite: toggle   |   View: change tab',40,490,20,'#a8b6c8');return cv;}
    function netDraw(cv){header(cv);readNetwork().slice(0,8).forEach((line,i)=>cv.text(String(line).slice(0,122),40,135+i*42,22,'#dce8f4'));return cv;}
    function render(cv){if(view===3)return netDraw(cv);if(view===2&&subset().length)return draw(cv,idx,status,!!job);return grid(cv);}
    // Touch is optional; the native bar buttons work without GPU touch routing.
    if(ctx.onTap)ctx.onTap((x,y)=>{if(job||checking||panic)return;if(view!==2&&y>=46&&y<94){const k=Math.floor((x-40)/380);if(k>=0&&k<4&&(x-40)%380<360)changeView(k);return;}if(view<=1&&y>=110&&y<420&&x>=40&&x<1560){const dx=(x-40)%380,dy=(y-110)%155;if(dx>=360||dy>=140)return;const col=Math.floor((x-40)/380),row=Math.floor((y-110)/155),i=tiles()[row*4+col];if(i===undefined)return;if(dx>=288&&dx<348&&dy>=87&&dy<129)toggleFavorite(i);else{idx=i;report('Selected '+stations[idx].name);}}});
    function report(s){status=String(s);log.info('radio: '+status);}
    function stop(){if(job){job.cancelled=true;if(job.download)job.download.cancel();if(job.wake)job.wake();report('Stopping...');}}
    async function test(){
        if(job||panic||checking||!visible||view===3||!subset().length)return;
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
    function move(delta){if(job||checking||panic||view===3)return;const list=subset();if(!list.length)return;const at=list.indexOf(idx);idx=list[(Math.max(0,at)+delta+list.length)%list.length];report('Selected '+stations[idx].name);}
    async function checkNetwork(){if(checking||job||panic||!visible)return;checking=true;netResult=[];try{const result=await network.probe(stations[idx].url);netResult=['Record HTTPS: '+result,network.last()];log.info('network: '+netResult.join(' | '));}catch(e){netResult=['Probe: '+e.message];}finally{checking=false;}}
    ui.onClick('BTN_PREV',()=>move(-1));ui.onClick('BTN_NEXT',()=>move(1));
    ui.onClick('BTN_PLAY',()=>{if(job){stop();return;}if(view===3)return checkNetwork();return test().catch(e=>report(e.message));});
    ui.onClick('BTN_NET',()=>changeView(view===3?0:(view+1)%3));ui.onClick('BTN_WIFI',()=>changeView(view===3?0:3));
    ui.onClick('BTN_FAV',()=>{if(view!==3&&subset().length)toggleFavorite(idx);});
    if(ui.onVisible)ui.onVisible((name,on)=>{if(name==='MAIN'){visible=on;if(!on)stop();}});
    if(ctx.onPanic)ctx.onPanic(on=>{panic=on;if(on)stop();});
    if(ctx.app&&ctx.app.on)ctx.app.on('shutdown',stop);
    ctx.loop('MAIN',2,()=>ui.image('MAIN_GFX',render(ctx.canvas(W,H))));
}
mgu.run({start});
