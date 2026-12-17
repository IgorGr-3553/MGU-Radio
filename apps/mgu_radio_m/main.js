'use strict';
const mgu=require('./kit/mgu');
const fs=require('fs'),path=require('path');
const stations=require('./stations'),radio=require('./radio'),audio=require('./audio');
const W=1600,H=520,COLS=6,ROWS=3,LEFT=40,TOP=112,DX=250,DY=112,TW=238,TH=102;
const PURPLE='#9655e9', colors=['#53b9ff','#596eff','#ff3c56','#bd79ff','#21d6b1','#ff9d47','#8dce57','#df70aa'];
const WHEEL='de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const views=['Stations','Favorites','Now playing'];
const rocker={1:-1,2:1,SUCHLAUF_ABWAERTS_MENUE_SKIP_LINKS:-1,SUCHLAUF_AUFWAERTS_MENUE_SKIP_RECHTS:1};
function start(ctx){
 const ui=ctx.ui,log=ctx.log;
 let selected=0,view=0,favScope=false,visible=false,panic=false,shutting=false;
 let job=null,pending=null,offset=0,status='Choose a station',netError=false,playIndex=null;
 let wheelDown=0,wheelReady=false,wheelSub=null;
 const favFile=path.join(ctx.dataDir,'radio-m-favorites.json');
 let favorites=[];
 try{const a=JSON.parse(fs.readFileSync(favFile,'utf8'));if(Array.isArray(a))favorites=a.filter((u,i)=>typeof u==='string'&&a.indexOf(u)===i&&stations.some(s=>s.url===u));}catch(e){}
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
 function cancelJob(){if(job){job.cancelled=true;if(job.download)job.download.cancel();if(job.wake)job.wake();}}
 function stop(){pending=null;cancelJob();}
 function request(i){if(!visible||panic||shutting||!stations[i])return;selected=i;reveal();netError=false;if(job&&job.index===i&&!job.cancelled&&pending===null){stop();report('Stopping...');return;}pending=i;if(job){cancelJob();return;}launch();}
 function launch(){if(job||pending===null||!visible||panic||shutting)return;const i=pending;pending=null;runSample(i).catch(e=>report('Error: '+e.message));}
 function move(delta){if(!visible||panic||shutting)return;const a=list();if(!a.length)return;const current=pending!==null?pending:(job&&!job.cancelled?job.index:selected);const p=a.indexOf(current);const i=a[p<0?(delta>0?0:a.length-1):(p+delta+a.length)%a.length];if(job&&i===job.index&&!job.cancelled)return;request(i);}
 function networkFailure(e){return /\b(?:ENETUNREACH|EHOSTUNREACH|ENETDOWN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET)\b|radio download timeout|DNS/i.test(String(e&&e.message||e));}
 async function runSample(i){
  if(!ctx.signals||!ctx.signals.hasNative||!ctx.signals.hasNative()){report('Native BMW audio unavailable (preview)');return;}
  const j={index:i,cancelled:false,playing:false,download:null,wake:null};job=j;
  let media=null,dir=null,file=null,stage='network',final='Sample finished';
  try{
   report('Loading '+stations[i].name+'...');j.download=radio.sample(stations[i].url);
   const b=await j.download.promise;j.download=null;if(j.cancelled)throw new Error('Cancelled');
   stage='audio';dir=fs.mkdtempSync('/tmp/mguradio-');fs.chmodSync(dir,0o755);file=path.join(dir,'sample.aac');fs.writeFileSync(file,b,{mode:0o644});fs.chmodSync(file,0o644);
   media=await audio.openAudio(ctx.signals,s=>log.info('audio: '+s),()=>j.cancelled);
   if(j.cancelled)throw new Error('Cancelled');await media.play(file);if(j.cancelled)throw new Error('Cancelled');
   j.playing=true;playIndex=i;report('Playing sample: '+stations[i].name);
   await new Promise(resolve=>{const t=setTimeout(resolve,9000);j.wake=()=>{clearTimeout(t);resolve();};});
   if(j.cancelled)final='Stopped';
  }catch(e){final=j.cancelled?'Stopped':'Error: '+e.message;if(!j.cancelled&&stage==='network'&&networkFailure(e))netError=true;}
  finally{
   j.playing=false;playIndex=null;wheelDown=0;
   let cleaned=true;if(media)try{await media.close();}catch(e){cleaned=false;final='Audio cleanup error: '+e.message;}
   if(file)try{fs.unlinkSync(file);}catch(e){log.warn('temp: '+e.message);}
   if(dir)try{fs.rmdirSync(dir);}catch(e){log.warn('temp: '+e.message);}
   job=null;if(!cleaned)pending=null;report(final);launch();
  }
 }
 function wheel(v){
  const raw=v&&typeof v==='object'?v.operationPushButtonAudioAutomaticTuningSteeringWheel:v;
  if(raw===3||raw==='3'||raw==='SIGNAL_UNBEFUELLT')return;
  if(raw===0||raw==='0'||/^(?:KEINE_BETAETIGUNG|NICHT_BETAETIGT|SUCHLAUF_NICHT_BETAETIGT|MITTELSTELLUNG|NICHT_BETAETIGT_MITTELSTELLUNG)$/.test(String(raw))){
   const dir=wheelDown;wheelDown=0;wheelReady=true;
   if(dir&&visible&&!panic&&!shutting&&job&&job.playing&&!job.cancelled)move(dir);return;
  }
  const dir=rocker[raw];if(!dir){wheelDown=0;wheelReady=false;return;}
  if(!visible||panic||shutting||!job||!job.playing||job.cancelled){wheelDown=0;wheelReady=false;return;}
  if(!wheelReady||wheelDown)return;
  wheelDown=dir;wheelReady=false;
 }
 function text(cv,s,x,y,size,col,opt){cv.text(String(s),x,y,size,col,opt||{});}
 function header(cv){cv.clear('#101319');['#56baff','#234fa8','#ed3549'].forEach((c,i)=>cv.fillRect(40+i*28,15,22,5,c));text(cv,'RADIO M 0.2.4 / SAMPLE',130,30,23,'#eef2f8',{font:'bold'});views.forEach((n,k)=>{const x=40+k*500;cv.fillRect(x,46,480,48,k===view?PURPLE:'#202838');text(cv,n,x+240,78,26,'#ffffff',{align:'center'});if(cv.target)cv.target(x,46,480,48,()=>changeView(k),'tab-'+k);});}
 function nameLines(s){const a=String(s).trim().split(/\s+/),out=[''];for(const word of a){if(out[out.length-1]&&out[out.length-1].length+word.length+1>21&&out.length<2)out.push(word);else out[out.length-1]+=(out[out.length-1]?' ':'')+word;}return out.map(s=>s.length>24?s.slice(0,23)+'...':s);}
 function tile(cv,i,x,y){const s=stations[i],on=playIndex===i,picked=selected===i,c=colors[i%colors.length];cv.fillRect(x,y,TW,TH,on?PURPLE:picked?'#75649c':'#303645');cv.fillRect(x+3,y+3,TW-6,TH-6,'#191f2a');cv.fillRect(x+11,y+13,6,TH-26,c);const lines=nameLines(s.name);lines.forEach((n,k)=>text(cv,n,x+TW/2,y+(lines.length===1?58:43)+k*23,n.length>18?18:22,'#ffffff',{align:'center',font:'bold'}));if(favorite(i))text(cv,'*',x+TW-20,y+23,23,'#dcb7ff',{align:'center'});if(on)text(cv,'PLAY',x+TW/2,y+91,15,'#dcb7ff',{align:'center'});if(cv.target)cv.target(x,y,TW,TH,()=>request(i),'station-'+i);}
 function grid(cv){const a=list(),first=offset*COLS,items=a.slice(first,first+COLS*ROWS);items.forEach((i,k)=>tile(cv,i,LEFT+(k%COLS)*DX,TOP+Math.floor(k/COLS)*DY));if(!a.length)text(cv,'No favorites yet',800,280,36,'#dce8f4',{align:'center'});if(maxOffset()>0){const x=1550,y=TOP,h=326,thumb=Math.max(28,Math.round(h*ROWS/Math.ceil(a.length/COLS)));cv.fillRect(x,y,10,h,'#303a47');cv.fillRect(x,y+Math.round((h-thumb)*offset/maxOffset()),10,thumb,PURPLE);cv.scroll={y:TOP,bar:{x,y,w:10,h}};}text(cv,(a.length?String(first+1)+'-'+Math.min(first+COLS*ROWS,a.length)+' / '+a.length:'0 / 0')+'  |  '+status.slice(0,95),40,487,23,'#dce8f4');}
 function now(cv){const i=job?job.index:selected,s=stations[i];if(!s)return;text(cv,s.name,800,240,54,'#ffffff',{align:'center',font:'bold'});text(cv,job&&job.playing?'PLAYING SAMPLE':'SELECTED / STOPPED',800,300,27,PURPLE,{align:'center'});text(cv,status.slice(0,100),800,357,23,'#dce8f4',{align:'center'});text(cv,'Tap to play / stop',800,420,23,'#98a7bb',{align:'center'});if(cv.target)cv.target(80,120,1440,330,()=>request(i),'now-toggle');}
 function render(cv){header(cv);if(netError){cv.fillRect(180,120,1240,338,'#582b90');text(cv,'INTERNET CONNECTION ERROR',800,205,42,'#ffffff',{align:'center',font:'bold'});text(cv,'Check Wi-Fi: MGU Store > Settings > Wi-Fi',800,277,31,'#ffffff',{align:'center'});text(cv,'Tap to dismiss and try again',800,365,27,'#ffffff',{align:'center'});if(cv.target)cv.target(180,120,1240,338,()=>{netError=false;},'dismiss');return cv;}if(view===2)now(cv);else grid(cv);return cv;}
 // ctx.onScroll is provided by the kit's touch-routing renderer, not by software-only HMI.
 if(ctx.onScroll)ctx.onScroll(scroll);
 // Native targets already consume taps. This is a fallback for renderers which deliver page taps.
 if(ctx.onTap)ctx.onTap((x,y)=>{if(!visible||panic||shutting)return;if(netError){netError=false;return;}if(y>=46&&y<94&&x>=40&&x<1520){const k=Math.floor((x-40)/500);if(k<3&&(x-40)%500<480)changeView(k);return;}if(view===2){if(y>=120&&y<450)request(job?job.index:selected);return;}if(x<LEFT||y<TOP)return;const c=Math.floor((x-LEFT)/DX),r=Math.floor((y-TOP)/DY);if(c>=COLS||r>=ROWS||(x-LEFT)%DX>=TW||(y-TOP)%DY>=TH)return;const i=list()[(offset+r)*COLS+c];if(i!==undefined)request(i);});
 ui.onClick('BTN_PREV',()=>move(-1));ui.onClick('BTN_NEXT',()=>move(1));ui.onClick('BTN_NET',()=>changeView((view+1)%3));ui.onClick('BTN_FAV',()=>{if(list().length)toggle(selected);});
 // Fallback if touch scrolling is not supported: screen buttons step through stations and reveal their row.
 if(ui.onVisible)ui.onVisible((name,on)=>{if(name==='MAIN'){visible=!!on;wheelDown=0;if(!on)stop();}});
 if(ui.isVisible)visible=!!ui.isVisible('MAIN');else if(!ui.onVisible)visible=true;
 if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;wheelDown=0;if(on){wheelReady=false;stop();}});
 function shutdown(){shutting=true;stop();wheelDown=0;if(wheelSub&&wheelSub.shutdown)Promise.resolve(wheelSub.shutdown()).catch(()=>{});}
 if(ctx.app&&ctx.app.on)ctx.app.on('shutdown',shutdown);
 if(ctx.signals&&ctx.signals.watch)Promise.resolve(ctx.signals.watch(WHEEL,'1',{statusSearchSwitch1:wheel},log)).then(s=>{wheelSub=s;if(shutting&&s&&s.shutdown)return s.shutdown();if(s&&s.error)log.warn('wheel unavailable: '+s.error);}).catch(e=>log.warn('wheel: '+e.message));
 ctx.loop('MAIN',2,()=>ui.image('MAIN_GFX',render(ctx.canvas(W,H))));
}
mgu.run({start});
