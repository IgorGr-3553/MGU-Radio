'use strict';
const mgu=require('./kit/mgu');
const fs=require('fs'),path=require('path');
const stations=require('./stations'),radio=require('./radio'),audio=require('./audio'),continuous=require('./live-http');
const W=1600,H=520,COLS=6,ROWS=3,LEFT=40,TOP=112,DX=250,DY=112,TW=238,TH=102;
const WHITE='#ffffff',BG='#101319',PANEL='#1b1e24',LINE='#424851',LIGHT='#e9edf2',M_BLUE='#62b5e5',M_DARK='#254f9c',M_RED='#e32237';
const WHEEL='de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const views=['Stations','Favorites','Now Playing'],modes=['AUTO','STREAM','COMPAT'];
const rocker={1:-1,2:1,SUCHLAUF_ABWAERTS_MENUE_SKIP_LINKS:-1,SUCHLAUF_AUFWAERTS_MENUE_SKIP_RECHTS:1};
// Only clean our own flat temporary directories; never follow symlinks or remove other files.
function cleanupStale(log){
 try{const uid=typeof process.getuid==='function'?process.getuid():null;if(uid===null)return;
  fs.readdirSync('/tmp').forEach(n=>{const match=/^mguradio-(?:(\d+)-)?[A-Za-z0-9]{6}$/.exec(n);if(!match)return;const d=path.join('/tmp',n);
   try{const st=fs.lstatSync(d);if(!st.isDirectory()||st.uid!==uid)return;
    if(match[1]){const pid=Number(match[1]);if(!Number.isSafeInteger(pid)||pid<=0)return;try{process.kill(pid,0);return;}catch(e){if(e.code!=='ESRCH')return;}}
    else if(Date.now()-st.mtimeMs<3600000)return;
    const names=fs.readdirSync(d);if(!names.every(x=>/^live-\d+\.aac$/.test(x)))return;
    if(!names.every(x=>{const s=fs.lstatSync(path.join(d,x));return s.isFile()&&s.uid===uid;}))return;
    names.forEach(x=>fs.unlinkSync(path.join(d,x)));fs.rmdirSync(d);log.info('Removed stale radio cache '+n);
   }catch(e){log.warn('Stale radio cache: '+e.message);}
  });
 }catch(e){log.warn('Radio cache scan: '+e.message);}
}
function start(ctx){
 const ui=ctx.ui,log=ctx.log;
 let selected=0,view=0,favScope=false,visible=false,panic=false,shutting=false;
 let job=null,pending=null,offset=0,status='Choose a station',netError=false,playIndex=null;
 let wheelDown=0,wheelSub=null,wheelEvents=0,wheelInfo="Waiting for wheel signal",wheelLast="",wheelPress="",wheelAt=0,wheelService="Connecting";
 const favFile=path.join(ctx.dataDir,'radio-m-favorites.json'),modeFile=path.join(ctx.dataDir,'radio-m-mode.json');
 let favorites=[],preferred='AUTO';
 try{const a=JSON.parse(fs.readFileSync(favFile,'utf8'));if(Array.isArray(a))favorites=a.filter((u,i)=>typeof u==='string'&&a.indexOf(u)===i&&stations.some(s=>s.url===u));}catch(e){}
 try{const m=JSON.parse(fs.readFileSync(modeFile,'utf8'));if(modes.indexOf(m)>=0)preferred=m;}catch(e){}
 cleanupStale(log);
 const favorite=i=>stations[i]&&favorites.indexOf(stations[i].url)>=0;
 const list=()=>stations.map((s,i)=>i).filter(i=>!favScope||favorite(i));
 const maxOffset=()=>Math.max(0,Math.ceil(list().length/COLS)-ROWS);
 function clamp(){offset=Math.min(maxOffset(),Math.max(0,offset));}
 function reveal(){const p=list().indexOf(selected);if(p<0)return;const row=Math.floor(p/COLS);if(row<offset)offset=row;else if(row>=offset+ROWS)offset=row-ROWS+1;clamp();}
 function normalize(){const a=list();if(a.length&&a.indexOf(selected)<0)selected=a[0];clamp();}
 function report(s){status=String(s);log.info('radio: '+status);}
 function toggle(i){if(panic||shutting||!stations[i])return;const u=stations[i].url,add=!favorite(i),next=add?favorites.concat(u):favorites.filter(x=>x!==u);try{fs.writeFileSync(favFile+'.tmp',JSON.stringify(next),{mode:0o600});fs.renameSync(favFile+'.tmp',favFile);favorites=next;normalize();report(add?'Added to favorites':'Removed from favorites');}catch(e){report('Favorites: '+e.message);}}
 function changeView(v){if(panic||shutting)return;view=v;scrollCarry=0;if(v!==2){favScope=v===1;offset=0;normalize();reveal();}}
 function stepRows(n){if(!visible||panic||shutting||view===2||netError)return false;const old=offset;offset+=n;clamp();return old!==offset;}
 let scrollCarry=0;
 function scroll(dy){if(!Number.isFinite(dy)||!dy||view===2||netError)return false;const direction=dy>0?1:-1;if((direction<0&&offset===0)||(direction>0&&offset===maxOffset())){scrollCarry=0;return false;}if(scrollCarry&&Math.sign(scrollCarry)!==direction)scrollCarry=0;scrollCarry+=dy;const steps=Math.trunc(scrollCarry/56);if(steps){scrollCarry-=steps*56;stepRows(steps);}return true;}
 function cancelJob(){if(job){job.cancelled=true;if(job.stream)job.stream.cancel();}}
 function stop(){pending=null;cancelJob();}
 function request(i){if(!visible||panic||shutting||!stations[i])return;selected=i;reveal();netError=false;if(job&&job.index===i&&!job.cancelled&&pending===null){stop();report('Stopping...');return;}pending=i;if(job){cancelJob();return;}launch();}
 function chooseMode(m){if(!visible||panic||shutting||modes.indexOf(m)<0||m===preferred)return;preferred=m;
  try{fs.writeFileSync(modeFile+'.tmp',JSON.stringify(m),{mode:0o600});fs.renameSync(modeFile+'.tmp',modeFile);}catch(e){log.warn('Mode save: '+e.message);}
  netError=false;const i=pending!==null?pending:job?job.index:null;report('Mode: '+m);if(i!==null){pending=i;if(job)cancelJob();else launch();}
 }
 function launch(){if(job||pending===null||!visible||panic||shutting)return;const i=pending;pending=null;runLive(i).catch(e=>report('Error: '+e.message));}
 function move(delta){if(!visible||panic||shutting)return;const a=list();if(!a.length)return;const current=pending!==null?pending:(job&&!job.cancelled?job.index:selected);const p=a.indexOf(current);const i=a[p<0?(delta>0?0:a.length-1):(p+delta+a.length)%a.length];if(job&&i===job.index&&!job.cancelled)return;request(i);}
 function networkFailure(e){return /\b(?:ENETUNREACH|EHOSTUNREACH|ENETDOWN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET)\b|radio download timeout|DNS|stream aborted|stream ended/i.test(String(e&&e.message||e));}
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function runLive(i){
  if(!ctx.signals||!ctx.signals.hasNative||!ctx.signals.hasNative()){report('Native BMW audio unavailable (preview)');return;}
  const j={index:i,cancelled:false,playing:false,stream:null,buffering:false,mode:'http',preference:preferred,track:'',targetMs:0};job=j;
  let media=null,dir=null,file=null,stage='network',final='Stopped',seq=0,retries=0,cleanupFailed=false;
  function check(){if(j.cancelled)throw new Error('Cancelled');}
  function removeFile(){if(file){try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}file=null;}}
  function closeStream(){if(j.stream){const n=j.stream.dropped();j.stream.cancel();if(n)log.warn('live blocks dropped: '+n);j.stream=null;}}
  async function nextBlock(min){
   stage='network';j.buffering=true;j.targetMs=min||radio.BLOCK_MS;j.playing=false;playIndex=null;
   report('COMPAT buffering: '+stations[i].name);
   let timer;
   try{const stream=j.stream;return await Promise.race([stream.next(min),new Promise((resolve,reject)=>{timer=setTimeout(()=>{reject(new Error('Radio download timeout'));stream.cancel();},45000);})]);}
   finally{clearTimeout(timer);j.buffering=false;}
  }
  async function acquire(min){
   while(true){check();try{if(!j.stream){j.stream=radio.live(stations[i].url);min=radio.BUFFER_MS;}const block=await nextBlock(min);check();return block;}
    catch(e){check();if(!networkFailure(e)||retries>=2)throw e;retries++;closeStream();report('Reconnecting '+retries+'/2: '+stations[i].name);await sleep(1500);check();min=radio.BUFFER_MS;}
   }
  }
  async function tryContinuous(){
   stage='network';j.mode='http';j.buffering=true;j.targetMs=continuous.START_MS;report('STREAM buffering 5s: '+stations[i].name);
   const s=continuous.open(stations[i].url);j.stream=s;let timer,address;
   try{address=await Promise.race([s.ready,new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('Stream startup timeout')),25000);})]);}finally{clearTimeout(timer);j.buffering=false;}
   check();if(s.error())throw s.error();stage='audio';report('Starting continuous BMW player');
   media=await audio.openAudio(ctx.signals,s=>log.info('audio: '+s),()=>j.cancelled);check();
   await media.play(address,true);check();
   const deadline=Date.now()+5000;while(!s.connected()||!s.sent()){check();if(s.error())throw s.error();if(Date.now()>deadline)throw new Error('BMW did not open HTTP stream');await sleep(200);}
   j.playing=true;playIndex=i;report('STREAM LIVE: '+stations[i].name);
   let misses=0;
   while(!j.cancelled){await sleep(1000);check();if(s.error())throw s.error();j.track=s.title();if(await media.isPlaying())misses=0;else if(++misses>=3)throw new Error('BMW streaming player stopped');}
  }
  async function releaseMedia(){if(media){const m=media;media=null;try{await m.close();}catch(e){cleanupFailed=true;throw e;}}}
  try{
   if(j.preference!=='COMPAT')for(let attempt=0;attempt<2;attempt++){
    try{await tryContinuous();check();break;}
    catch(e){j.playing=false;playIndex=null;closeStream();if(/cleanup:/.test(e.message))cleanupFailed=true;await releaseMedia();check();if(cleanupFailed)throw e;log.warn('Continuous mode: '+e.message);
     if(attempt===0&&networkFailure(e)){report('STREAM reconnecting');await sleep(1500);check();continue;}
     if(j.preference==='STREAM')throw new Error('STREAM: '+e.message);
     report('STREAM unavailable; COMPAT fallback');break;}
   }
   check();j.mode='compat';j.track='';
   let block=await acquire(radio.BUFFER_MS);check();
   stage='audio';dir=fs.mkdtempSync('/tmp/mguradio-'+process.pid+'-');fs.chmodSync(dir,0o755);
   media=await audio.openAudio(ctx.signals,s=>log.info('audio: '+s),()=>j.cancelled);check();
   while(!j.cancelled){
    stage='audio';file=path.join(dir,'live-'+(++seq)+'.aac');fs.writeFileSync(file,block.data,{mode:0o644});fs.chmodSync(file,0o644);
    await media.play(file);check();j.playing=true;j.track=block.title||'';playIndex=i;report('COMPAT LIVE: '+stations[i].name);
    await media.waitEnd(block.ms);check();removeFile();
    retries=0;block=await acquire(0);check();
   }
  }catch(e){final=cleanupFailed?'Audio cleanup error: '+e.message:j.cancelled?'Stopped':'Error: '+e.message;if(!j.cancelled&&stage==='network'&&networkFailure(e)&&j.preference!=='STREAM')netError=true;}
  finally{
   j.playing=false;playIndex=null;closeStream();
   try{await releaseMedia();}catch(e){final='Audio cleanup error: '+e.message;}
   if(file)try{removeFile();}catch(e){log.warn('temp: '+e.message);}
   if(dir)try{fs.rmdirSync(dir);}catch(e){log.warn('temp: '+e.message);}
   job=null;if(cleanupFailed)pending=null;report(final);launch();
  }
 }
 function wheelValue(v){
  for(let n=0;n<5&&v&&typeof v==='object';n++){
   const keys=['operationPushButtonAudioAutomaticTuningSteeringWheel','statusSearchSwitch1','value'];
   const k=keys.find(k=>Object.prototype.hasOwnProperty.call(v,k));
   if(k){v=v[k];continue;}
   const own=Object.keys(v);if(own.length===1){v=v[own[0]];continue;}break;
  }return v;
 }
 function wheel(v){
  const raw=wheelValue(v),key=String(raw);let full;try{full=JSON.stringify(v)||key;}catch(e){full=key;}
  if(full===wheelLast)return;wheelLast=full;wheelEvents++;wheelInfo=full;log.info('wheel '+wheelEvents+': '+full);
  if(raw===3||raw==='3'||raw==='SIGNAL_UNBEFUELLT')return;
  if(raw===0||raw==='0'||/^(?:KEINE_BETAETIGUNG|NICHT_BETAETIGT|SUCHLAUF_NICHT_BETAETIGT|MITTELSTELLUNG|NICHT_BETAETIGT_MITTELSTELLUNG)$/.test(key)){wheelDown=0;return;}
  const dir=Object.prototype.hasOwnProperty.call(rocker,key)?rocker[key]:0;wheelPress=key==='[object Object]'?full:key;
  if(!dir)return;
  const old=wheelDown;wheelDown=dir;if(old===dir||Date.now()-wheelAt<300)return;
  if(visible&&!panic&&!shutting&&job&&!job.cancelled){wheelAt=Date.now();move(dir);}
 }
 function bufferStatus(){if(job&&job.buffering&&job.stream){const n=Math.round(job.targetMs/1000);return (job.mode==='http'?'STREAM':'COMPAT')+' Buffering '+Math.min(n,Math.floor(job.stream.buffered()/1000))+'/'+n+'s';}return status;}
 function wheelStatus(){const availability=wheelSub&&!wheelSub.error?(wheelSub.available?'Online':'Waiting provider'):wheelService;return 'Wheel '+availability+' | events '+wheelEvents+' | press: '+(wheelPress||'-')+' | raw: '+wheelInfo;}
 function text(cv,s,x,y,size,col,opt){cv.text(String(s),x,y,size,col,opt||{});}
 function stripes(cv,x,y,w,h){[M_BLUE,M_DARK,M_RED].forEach((c,i)=>cv.fillRect(x+i*w,y,w-2,h,c));}
 function header(cv){
  cv.clear(BG);
  const mc=[M_BLUE,M_DARK,M_RED];
  for(let r=0;r<9;r++){const shift=8-r;mc.forEach((c,i)=>cv.fillRect(40+shift+i*24,9+r,21,1,c));cv.fillRect(114+shift,9+r,W-114-shift,1,WHITE);}
  text(cv,'RADIO M',40,36,23,WHITE,{font:'bold'});
  views.forEach((n,k)=>{const x=40+k*500,on=k===view;cv.fillRect(x,46,480,48,PANEL);if(on){cv.fillRect(x,46,480,2,WHITE);cv.fillRect(x,90,480,4,WHITE);stripes(cv,x,90,22,4);}else cv.fillRect(x,92,480,2,LINE);text(cv,n,x+240,78,26,WHITE,{align:'center',font:'bold'});if(cv.target)cv.target(x,46,480,48,()=>changeView(k),'tab-'+k);});
 }
 function nameLines(s){const a=String(s).trim().split(/\s+/),out=[''];for(const word of a){if(out[out.length-1]&&out[out.length-1].length+word.length+1>21&&out.length<2)out.push(word);else out[out.length-1]+=(out[out.length-1]?' ':'')+word;}return out.map(s=>s.length>24?s.slice(0,23)+'...':s);}
 function tile(cv,i,x,y){const s=stations[i],on=playIndex===i,picked=selected===i;cv.fillRect(x,y,TW,TH,on?WHITE:picked?'#9da7b3':LINE);cv.fillRect(x+3,y+3,TW-6,TH-6,PANEL);if(on)stripes(cv,x+3,y+3,Math.floor((TW-6)/3),4);else cv.fillRect(x+11,y+13,4,TH-26,picked?WHITE:'#69717b');const lines=nameLines(s.name);lines.forEach((n,k)=>text(cv,n,x+TW/2,y+(lines.length===1?58:43)+k*23,n.length>18?18:22,WHITE,{align:'center',font:'bold'}));if(favorite(i))text(cv,'*',x+TW-20,y+23,23,WHITE,{align:'center'});if(on)text(cv,'LIVE',x+TW/2,y+91,15,M_BLUE,{align:'center',font:'bold'});if(cv.target)cv.target(x,y,TW,TH,()=>request(i),'station-'+i);}
 function grid(cv){const a=list(),first=offset*COLS,items=a.slice(first,first+COLS*ROWS);items.forEach((i,k)=>tile(cv,i,LEFT+(k%COLS)*DX,TOP+Math.floor(k/COLS)*DY));if(!a.length)text(cv,'No favorites yet',800,280,36,LIGHT,{align:'center'});if(maxOffset()>0){const x=1550,y=TOP,h=326,thumb=Math.max(28,Math.round(h*ROWS/Math.ceil(a.length/COLS)));cv.fillRect(x,y,10,h,LINE);cv.fillRect(x,y+Math.round((h-thumb)*offset/maxOffset()),10,thumb,WHITE);cv.scroll={y:TOP,bar:{x,y,w:10,h}};}text(cv,(a.length?String(first+1)+'-'+Math.min(first+COLS*ROWS,a.length)+' / '+a.length:'0 / 0')+'  |  '+bufferStatus().slice(0,95),40,487,23,LIGHT);}
 function now(cv){const i=job?job.index:selected,s=stations[i];if(!s)return;text(cv,s.name,800,175,48,WHITE,{align:'center'});text(cv,(job&&job.track?job.track:'').slice(0,90),800,225,26,LIGHT,{align:'center'});text(cv,job&&job.playing?(job.mode==='http'?'STREAM LIVE':'COMPAT LIVE'):job&&job.buffering?'BUFFERING':job?'CONNECTING':'SELECTED / STOPPED',800,278,27,job&&job.playing?M_BLUE:WHITE,{align:'center'});text(cv,bufferStatus().slice(0,110),800,320,23,LIGHT,{align:'center'});text(cv,'Tap to play / stop',800,353,19,'#aeb6c0',{align:'center'});if(cv.target)cv.target(80,120,1440,240,()=>request(i),'now-toggle');modes.forEach((m,k)=>{const x=260+k*365,on=m===preferred;cv.fillRect(x,380,350,64,on?M_BLUE:LINE);cv.fillRect(x+2,382,346,60,PANEL);text(cv,m,x+175,420,26,on?M_BLUE:WHITE,{align:'center',font:'bold'});if(cv.target)cv.target(x,380,350,64,()=>chooseMode(m),'mode-'+m);});text(cv,wheelStatus().slice(0,145),40,478,18,LIGHT);}
 function render(cv){header(cv);if(netError){cv.fillRect(180,120,1240,338,WHITE);cv.fillRect(184,124,1232,330,PANEL);stripes(cv,184,124,410,5);text(cv,'INTERNET CONNECTION ERROR',800,205,42,WHITE,{align:'center',font:'bold'});text(cv,'Check Wi-Fi: MGU Store > Settings > Wi-Fi',800,277,31,WHITE,{align:'center'});text(cv,'Tap to dismiss and try again',800,365,27,LIGHT,{align:'center'});if(cv.target)cv.target(180,120,1240,338,()=>{netError=false;},'dismiss');return cv;}if(view===2)now(cv);else grid(cv);return cv;}
 if(ctx.onScroll)ctx.onScroll(scroll);
 if(ctx.onTap)ctx.onTap((x,y)=>{if(!visible||panic||shutting)return;if(netError){netError=false;return;}if(y>=46&&y<94&&x>=40&&x<1520){const k=Math.floor((x-40)/500);if(k<3&&(x-40)%500<480)changeView(k);return;}if(view===2){if(y>=380&&y<444&&x>=260&&x<1340){const k=Math.floor((x-260)/365);if(k<3&&(x-260)%365<350)chooseMode(modes[k]);return;}if(y>=120&&y<360)request(job?job.index:selected);return;}if(x<LEFT||y<TOP)return;const c=Math.floor((x-LEFT)/DX),r=Math.floor((y-TOP)/DY);if(c>=COLS||r>=ROWS||(x-LEFT)%DX>=TW||(y-TOP)%DY>=TH)return;const i=list()[(offset+r)*COLS+c];if(i!==undefined)request(i);});
 ui.onClick('BTN_PREV',()=>move(-1));ui.onClick('BTN_NEXT',()=>move(1));ui.onClick('BTN_NET',()=>changeView((view+1)%3));ui.onClick('BTN_FAV',()=>{if(list().length)toggle(selected);});
 if(ui.onVisible)ui.onVisible((name,on)=>{if(name==='MAIN'){visible=!!on;wheelDown=0;if(!on)stop();}});
 if(ui.isVisible)visible=!!ui.isVisible('MAIN');else if(!ui.onVisible)visible=true;
 if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;wheelDown=0;if(on){stop();}});
 function shutdown(){shutting=true;stop();wheelDown=0;if(wheelSub&&wheelSub.shutdown)Promise.resolve(wheelSub.shutdown()).catch(()=>{});}
 if(ctx.app&&ctx.app.on)ctx.app.on('shutdown',shutdown);
 if(ctx.signals&&ctx.signals.watch)Promise.resolve(ctx.signals.watch(WHEEL,'1',{statusSearchSwitch1:wheel},log,{pollMs:500})).then(s=>{wheelSub=s;if(shutting&&s&&s.shutdown)return s.shutdown();wheelService=s&&s.error?'Unavailable':'Subscribed';if(s&&s.error){wheelInfo=String(s.error);log.warn('wheel unavailable: '+s.error);}}).catch(e=>{wheelService='Unavailable';wheelInfo=e.message;log.warn('wheel unavailable: '+e.message);});
 ctx.loop('MAIN',2,()=>ui.image('MAIN_GFX',render(ctx.canvas(W,H))));
}
mgu.run({start});
