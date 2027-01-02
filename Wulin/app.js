'use strict';
const $=id=>document.getElementById(id),screenEl=$('screen'),ctx=screenEl.getContext('2d',{alpha:false});
const auto=['http:','https:'].includes(location.protocol);
let worker,loaded=false,paused=false,stage=0,byName=null,toastId,stats,selected,autoPause=false;
const names=['wulinsave','herosave.000','herosave.100','herosave.200','herosave.300','herosave.400'];
let saves={},storedAt=0;
let db;
function toast(t){clearTimeout(toastId);$('toast').hidden=false;$('toast').textContent=t;toastId=setTimeout(()=>$('toast').hidden=true,3200)}
function post(q,transfer=[]){worker?.postMessage(q,transfer)}
function persist(){
 if(!db){toast('浏览器存储不可用，请手动下载备份');return Promise.resolve()}
 return new Promise((resolve,reject)=>{
   const tx=db.transaction('progress','readwrite');
   tx.objectStore('progress').put({saves,storedAt},'local-v1');
   tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error)
 })
}
const readSaves=new Promise(resolve=>{
 try{
  const req=indexedDB.open('WuLin-JS-1',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('progress');
  req.onerror=req.onblocked=()=>resolve();
  req.onsuccess=()=>{
   db=req.result;const q=db.transaction('progress').objectStore('progress').get('local-v1');
   q.onerror=()=>resolve();q.onsuccess=()=>{if(q.result)({saves,storedAt}=q.result);resolve()}
  }
 }catch{resolve()}
});
function overlay(title,text,action){
 if(action==='resume')window.wulinStatus?.();
 $('cover').hidden=false;$('headline').textContent=title;$('hint').textContent=text;
 for(const id of ['resume','select','retry'])$(id).hidden=action!==id;
 $('cover').classList.toggle('pause',action==='resume')
}
function fail(msg){
 worker?.terminate();worker=null;loaded=false;muteAll();$('pause').disabled=true;
 if($('network'))$('network').hidden=true;
 switchName(0);overlay('暂时无法继续',msg,auto?'retry':'select')
}
function normalHints(){
 const el=$('stats'),size=n=>(n/1048576).toFixed(1)+' MiB';
 if(!stats){el.textContent='本地读取';el.title='';return}
 const read='累计读取 '+size(stats.bytes);
 el.textContent=stats.packed?(stats.lossy?'转码包':'无损包')+' · '+(stats.length/1048576).toFixed(2)+' MiB':read;
 el.title=[selected?.archive?.name||selected?.pack,read].filter(Boolean).join(' · ')
}
function switchName(n){
 if(stage===n)return;
 stage=n;$('namebox').hidden=!n;$('hints').hidden=!!n;
 if(!n){$('hero').blur();return}
 $('field').textContent=n===1?'姓氏':'名字';$('hero').value=n===1?'東方':'未明';
 $('use').textContent=n===1?'确认姓氏':'确认名字';$('errorName').textContent='也可点选画面中的注音键盘';
 if(!paused&&!navigator.maxTouchPoints&&document.activeElement!==screenEl)$('hero').select();
}
function encodeName(s){
 if(!byName){
  byName=new Map();const decoder=new TextDecoder('big5');
  for(let a=0xa4;a<=0xf9;a++)for(let b=64;b<=254;b++){
   if(b>126&&b<161)continue;
   const c=decoder.decode(new Uint8Array([a,b]));
   if(c!=='�'&&c.length===1&&!byName.has(c))byName.set(c,[a,b])
  }
 }
 const aliases={'东':'東','陈':'陳','杨':'楊','张':'張','刘':'劉','赵':'趙','欧':'歐','孙':'孫','马':'馬','龙':'龍','叶':'葉','黄':'黃','风':'風','云':'雲','无':'無','侠':'俠','吴':'吳','谢':'謝','华':'華','剑':'劍','萧':'蕭','林':'林','飞':'飛','灵':'靈','颖':'穎','陆':'陸','梦':'夢','岳':'岳','晓':'曉','尘':'塵','齐':'齊','阳':'陽','慕':'慕','宁':'寧','苏':'蘇','顾':'顧','庆':'慶','凤':'鳳'};
 if(!s||s.length>2)throw Error('请输入一至两个汉字');
 return [...s].flatMap(c=>{
   const pair=byName.get(aliases[c]||c);
   if(!pair)throw Error('请尝试繁体字或注音输入');
   return pair
 })
}
$('namebox').onsubmit=e=>{
 e.preventDefault();if(!stage||paused)return;
 try{post({name:encodeName($('hero').value.trim())});$('hero').blur()}
 catch(err){$('errorName').textContent=err.message}
};
function unlock(){setupAudio();if(!paused&&ac?.state==='suspended')ac.resume()}
for(const event of ['pointerdown','keydown','touchend'])document.addEventListener(event,unlock,{once:true});
let ac,master,audible=false;const sounds=new Map();
function halt(id){const item=sounds.get(id);if(item){sounds.delete(id);item.player?.stop()}}
function muteAll(){for(const id of sounds.keys())halt(id)}
async function play({id,buf,gain,loops}){
 if(!ac){post({ended:id});return}
 const entry={};sounds.set(id,entry);
 try{
   const buffer=await ac.decodeAudioData(buf.buffer);
   if(sounds.get(id)!==entry)return;
   const player=entry.player=ac.createBufferSource(),g=ac.createGain();g.gain.value=gain;
   player.buffer=buffer;player.loop=loops===0||loops>1;
   player.connect(g);g.connect(master);
   player.onended=()=>{if(sounds.get(id)===entry){sounds.delete(id);post({ended:id})}player.disconnect();g.disconnect()};
   player.start();if(loops>1)player.stop(ac.currentTime+buffer.duration*loops)
 }catch{sounds.delete(id);post({ended:id})}
}
function setupAudio(){
 if(ac||!window.AudioContext)return;
 try{ac=new AudioContext();master=ac.createGain();master.gain.value=0;master.connect(ac.destination)}catch{}
}
function audioToggle(){
 setupAudio();if(!ac)return toast('音频设备不可用');
 audible=!audible;master.gain.value=audible?0.8:0;
 if(!$('cinema').hidden)film.muted=!audible;
 if(!paused)ac.resume();
 $('audio').classList.toggle('active',audible);
 $('audio').title=audible?'静音':'开启声音';$('audio').setAttribute('aria-label',$('audio').title)
}
$('audio').onclick=audioToggle;
function setPause(b){
 if(!worker||!loaded)return;
 paused=b;post({k:'pause',value:b});
 $('pause').classList.toggle('active',b);$('pause').title=b?'继续（P）':'暂停（P）';$('pause').setAttribute('aria-label',$('pause').title);
 if(b){ac?.suspend();overlay('暂歇片刻',matchMedia('(pointer:coarse)').matches?'轻触下方按钮继续':'按 P 继续，按 F 切换全屏','resume')}
 else{$('cover').hidden=true;window.hideWulinStatus?.();ac?.resume()}
}
$('pause').onclick=()=>setPause(!paused);$('resume').onclick=()=>setPause(false);
function full(){
 if(document.fullscreenElement)document.exitFullscreen();
 else if(!document.documentElement.requestFullscreen||matchMedia('(pointer:coarse)').matches)document.body.classList.toggle('focus');
 else document.documentElement.requestFullscreen().catch(()=>document.body.classList.toggle('focus'))
}
$('expand').onclick=full;
document.addEventListener('keydown',e=>{
 if(!$('cinema').hidden){if(e.key==='Escape')closeMovie();return}
 if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey||$('saves').open||e.target.tagName==='INPUT')return;
 if(e.target.tagName==='BUTTON'&&['Enter',' '].includes(e.key))return;
 if(e.code==='KeyP')return setPause(!paused);
 if(e.code==='KeyF')return full();
 if(!loaded||paused)return;
 if(stage&&e.key==='Enter')return $('namebox').requestSubmit();
 if(['Space','Enter','ArrowUp','ArrowLeft','ArrowRight','ArrowDown','PageDown','PageUp','Home','End'].includes(e.code))e.preventDefault();
 post({key:e.keyCode})
});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&loaded&&!paused){setPause(true);autoPause=true}
 else if(!document.hidden&&autoPause){autoPause=false;setPause(false)}
});
const cursors=new Map();
function cursorImage({id,x,y,pixels}){
 const cv=document.createElement('canvas');cv.width=cv.height=32;const c=cv.getContext('2d');
 const im=c.createImageData(32,32),src=new Uint16Array(pixels.buffer);let count=0;
 for(let i=0;i<1024;i++){
   let p=src[i]&32767;if(!p||p===0x7c1f)continue;count++;
   im.data.set([(p>>10)*255/31,(p>>5&31)*255/31,(p&31)*255/31,255],i*4)
 }
 c.putImageData(im,0,0);
 if(count>0&&count<1024)cursors.set(id,'url("'+cv.toDataURL()+'") '+Math.max(0,Math.min(31,x))+' '+Math.max(0,Math.min(31,y))+', auto')
}
function pointer(e){
 const a=screenEl.getBoundingClientRect();
 return {x:Math.max(0,Math.min(639,Math.floor((e.clientX-a.left)*640/a.width))),
 y:Math.max(0,Math.min(479,Math.floor((e.clientY-a.top)*480/a.height)))}
}
screenEl.oncontextmenu=e=>e.preventDefault();
let touch;
function longPress(){
 if(!touch||touch.moving||paused)return;
 touch.moving=true;post({...touch.point,buttons:2,click:2})
}
screenEl.onpointermove=e=>{
 if(paused||!e.isPrimary)return;
 const pt=pointer(e);
 if(touch){
   touch.point=pt;
   if(Math.hypot(e.clientX-touch.x,e.clientY-touch.y)>10)longPress()
 }
 post(pt)
};
screenEl.onpointerdown=e=>{
 if(paused||!loaded||!e.isPrimary)return;
 e.preventDefault();screenEl.focus({preventScroll:true});screenEl.setPointerCapture(e.pointerId);
 if(e.pointerType==='touch'){
   touch={point:pointer(e),x:e.clientX,y:e.clientY,timer:setTimeout(longPress,280)};
   post(touch.point);return
 }
 const click=e.button===2?2:1;post({...pointer(e),click,buttons:click})
};
screenEl.onpointerup=screenEl.onpointercancel=e=>{
 if(!e.isPrimary)return;
 if(touch){
    clearTimeout(touch.timer);
    if(!touch.moving&&e.type==='pointerup'&&!paused)post({...pointer(e),buttons:1,click:1});
    touch=null
 }
 post({...pointer(e),release:true,buttons:0})
};
if(matchMedia('(pointer:coarse)').matches)$('tip').textContent='轻触交互，长按移动';
$('back').onclick=()=>{if(loaded&&!paused){post({x:318,y:239,buttons:2,click:2});post({buttons:0,release:true})}};
window.addEventListener('blur',()=>post({buttons:0,release:true}));
function receive({data:q}){
 switch(q.k){
 case 'status':$('hint').textContent=q.text;break;
 case 'phase':switchName(q.stage);break;
 case 'cursor':cursorImage(q);break;
 case 'stats':stats=q;normalHints();break;
 case 'frame':
   ctx.putImageData(new ImageData(new Uint8ClampedArray(q.out),640,480),0,0);
   screenEl.style.cursor=cursors.get(q.cursor)||'default';post({k:'ack'});
   if(!loaded){loaded=true;$('cover').hidden=true;window.hideWulinStatus?.();$('pause').disabled=false}
   break;
 case 'save':saves[q.name]=q.data;storedAt=Date.now();persist().catch(()=>toast('浏览器存储失败，请下载备份'));break;
 case 'play':play(q);break;
 case 'halt':halt(q.id);break;
 case 'end':worker?.terminate();worker=null;loaded=false;muteAll();$('pause').disabled=true;overlay('江湖再会','进度保留在本机。','retry');if(q.ending)movie('end');break;
 case 'jpeg':decodeJpeg(q.bytes);break;
 case 'error':fail(q.msg);break
 }
}
let localScripts;
function loadLocalScripts(){
 return localScripts??=Promise.all(['inflate.js','archive.js','engine.js','world.js','worker.js','tables.js','rules.js'].map(src=>new Promise((resolve,reject)=>{
   const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>reject(Error('文件缺失 '+src));document.head.append(s)
 })))
}
async function decodeJpeg(bytes){
 const img=new Image(),url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));
 try{
   img.src=url;await img.decode();const {width,height}=img;
   if(width>4096||height>4096)throw Error();
   const cv=document.createElement('canvas');cv.width=width;cv.height=height;
   const c=cv.getContext('2d');c.drawImage(img,0,0);
   const pixels=c.getImageData(0,0,width,height).data;
   post({k:'image',width,height,bytes:pixels},[pixels.buffer])
 }catch{post({k:'image',error:'图片解码失败'})}finally{URL.revokeObjectURL(url)}
}
const film=$('film');let continueAfterFilm=false,visualTimer,visual,playId=0;
function showSilent(name){
 film.hidden=true;
 visual=new Image();visual.alt=name==='wulin'?'片头动画':'片尾动画';
 visual.onload=()=>{toast('浏览器不支持影片解码，已切换到无声动画。');visualTimer=setTimeout(closeMovie,name==='wulin'?136000:107400)};
 visual.onerror=()=>{closeMovie();toast('没有可播放的影片，游戏可以继续。')};
 visual.src=name+'.webp';$('cinema').prepend(visual)
}
function closeMovie(){
 playId++;clearTimeout(visualTimer);if(visual){visual.onload=visual.onerror=null;visual.remove();visual=null}film.hidden=false;
 film.pause();film.removeAttribute('src');film.load();$('cinema').hidden=true;
 if(continueAfterFilm&&paused)setPause(false);
 continueAfterFilm=false
}
function movie(name){
 if(!$('cinema').hidden)return;
 continueAfterFilm=loaded&&!paused;if(continueAfterFilm)setPause(true);
 $('cinema').hidden=false;film.muted=!audible;
 const id=++playId;
 async function playClip(){
   for(const ext of ['mp4','webm']){
     if(!film.canPlayType('video/'+ext))continue;
     film.src=name+'.'+ext;
     try{await film.play();return}catch(e){
       if(id!==playId)return;
       if(e.name==='NotAllowedError'){film.controls=true;return}
     }
   }
   if(id===playId){if(window.WulinParts){closeMovie();toast('此浏览器不支持影片播放')}else showSilent(name)}
 }
 playClip()
}
$('movie').onclick=()=>movie('wulin');$('skip').onclick=film.onended=closeMovie;
async function boot(files){
 await readSaves;
 if(files)selected=files;
 worker?.terminate();muteAll();cursors.clear();loaded=paused=autoPause=false;stats=null;normalHints();switchName(0);
 $('pause').disabled=true;$('pause').classList.remove('active');$('pause').title='暂停（P）';setupAudio();
 overlay('武林群俠傳',selected?.pages?'检查资源与缓存':'准备本地资源');
 const source=selected?.pages?await window.prepareWulin():selected;
 if(auto)worker=new Worker('worker.js'+(source.parts||window.WulinParts?'?v='+window.WulinParts.version:''));
 else{
   await loadLocalScripts();
   const url=URL.createObjectURL(new Blob(["'use strict';\n",makeInflater.toString(),'\n',openArchive.toString(),'\n',createWorld.toString(),'\n',loadTables.toString(),'\n',gameRules.toString(),'\n',disk.toString(),'\n',createGame.toString(),'\n(',wuLinWorker.toString(),')()'],{type:'text/javascript'}));
   worker=new Worker(url);setTimeout(()=>URL.revokeObjectURL(url),5000)
 }
 worker.onmessage=receive;worker.onerror=e=>fail(e.message||'浏览器无法启动本地运行环境');
 post({k:'boot',saves,...source})
}
function choose(files){
 const archive=Array.from(files).find(f=>/\.pak$/i.test(f.name)||f.name.toUpperCase()==='HERODISK');
 if(!archive)return toast('请选择 .pak 资源包或 HERODISK');
 boot({archive}).catch(e=>fail(e.message))
}
$('select').onclick=()=>$('picker').click();
$('picker').onchange=e=>{choose(e.target.files);e.target.value=''};
if(window.WulinParts){
   $('stats').onclick=()=>setPause(true);
   $('stats').style.cursor='pointer';
   $('stats').setAttribute('role','button');$('stats').tabIndex=0;
   $('stats').onkeydown=e=>{if(e.key==='Enter'||e.key===' ')setPause(true)};
 }
 $('retry').onclick=()=>boot().catch(e=>fail(e.message));
window.ondragover=e=>e.preventDefault();
window.ondrop=e=>{e.preventDefault();if(!loaded)choose(e.dataTransfer.files)};
let wasPaused=false;
$('storage').onclick=async()=>{
 await readSaves;wasPaused=paused;if(!paused)setPause(true);$('saves').showModal();$('notice').textContent='';
 $('summary').textContent=storedAt?'最近写入 · '+new Date(storedAt).toLocaleString():'暂无进度。进入游戏后可在这里下载备份。';
 $('slots').textContent=Object.entries(saves).filter(([n])=>n.startsWith('herosave')).map(([n,f])=>'档位 '+(+n.slice(-3,-2)+1)+' · '+Math.round(f.length/1024)+' KiB').join('　');
 $('backup').disabled=!storedAt
};
$('close').onclick=()=>$('saves').close();
$('saves').onclose=()=>{if(!wasPaused&&paused)setPause(false)};
$('backup').onclick=()=>{
 const files={};for(const [name,buf] of Object.entries(saves)){
   let raw='';for(let i=0;i<buf.length;i+=8192)raw+=String.fromCharCode(...buf.subarray(i,i+8192));files[name]=btoa(raw)
 }
 const blob=new Blob([JSON.stringify({format:'wulin-local-v1',files})],{type:'application/json'});
 const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download='WuLin-'+storedAt+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),15000)
};
$('import').onclick=()=>$('restore').click();
$('restore').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 try{
  if(file.size>4000000)throw Error();
  const data=JSON.parse(await file.text()),next={};
  if(data.format!=='wulin-local-v1'||!data.files.wulinsave)throw Error();
  for(const [name,raw] of Object.entries(data.files)){
   if(!names.includes(name)||typeof raw!=='string')throw Error();
   const buf=Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0));
   if(buf.length!==(name==='wulinsave'?96:407144))throw Error();
   next[name]=buf
  }
  if(!confirm('确定用备份替换当前浏览器中的进度并重新开始吗？'))return;
  saves=next;storedAt=Date.now();await persist();wasPaused=true;$('saves').close();if(selected)boot();else toast('已导入，请选择游戏文件')
 }catch{$('notice').textContent='无法导入，请选择由此页面下载的完整备份。'}
};
const requestedPack=new URL(location.href).searchParams.get('pack');
if(window.WulinParts)boot({pages:true,pack:window.WulinParts.name}).catch(e=>fail(e.message));
else if(auto)boot({base:new URL('data/',location.href).href,pack:/^WULIN(?:-[A-Za-z0-9_-]{1,40})?\.pak$/.test(requestedPack)?requestedPack:null}).catch(e=>fail(e.message));
else overlay('武林群俠傳','选择或拖入 WULIN.pak，也支持原始 HERODISK。\n资源按需读取，存档保留在当前浏览器。','select');


function paint(){
 const c=$('scenery'),w=c.width=innerWidth,h=c.height=innerHeight,g=c.getContext('2d');
 let seed=47721;const rand=()=>((seed=seed*16807%2147483647)/2147483647);
 const sky=g.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#0b1c1e');sky.addColorStop(.44,'#354c47');sky.addColorStop(.72,'#243c3c');sky.addColorStop(1,'#081414');g.fillStyle=sky;g.fillRect(0,0,w,h);
 const x=w*.116,y=h*.244,rad=Math.min(w,h)*.041;
 let glow=g.createRadialGradient(x,y,0,x,y,rad*5);glow.addColorStop(0,'#f1d39944');glow.addColorStop(1,'#ffe4a000');g.fillStyle=glow;g.fillRect(0,0,w,h);
 g.fillStyle='#e1d09bba';g.beginPath();g.arc(x,y,rad,0,Math.PI*2);g.fill();
 function ridge(level,amp,fill,shift,pines){
  let noise=0;const pts=[];
  for(let x=0;x<=w+2;x+=2){
   noise=noise*.975+(rand()-.5)*.015;
   let z=x/h+shift;
   const y=h*(level+amp*(.55*Math.sin(z*7)+.25*Math.cos(z*21)+.10*Math.sin(z*44)+.06*Math.sin(z*92))+noise);pts.push([x,y])
  }
  g.fillStyle=fill;g.beginPath();g.moveTo(0,h);
  for(let p of pts)g.lineTo(...p);g.lineTo(w,h);g.fill();
  for(let k=0;k<pines;k++){
    const [x,y]=pts[Math.floor(rand()*pts.length)],t=h*(.007+rand()*.05);
    g.fillRect(x,y-t,1,t+4);
    for(let j=0;j<6;j++){
     let a=t*(.07+.026*j),b=y-t+j*t*.13;
     g.beginPath();g.moveTo(x,b);g.lineTo(x-a,b+t*.35);g.lineTo(x,b+t*.31);g.lineTo(x+a,b+t*.35);g.fill()
    }
  }
 }
 ridge(.43,.21,'#1e3536',.14,0);ridge(.54,.18,'#162c2d',.63,60);
 const mist=g.createLinearGradient(0,.37*h,0,.87*h);mist.addColorStop(0,'#a5ac8800');mist.addColorStop(.52,'#99aca338');mist.addColorStop(1,'#95a78e00');g.fillStyle=mist;g.fillRect(0,0,w,h);
 ridge(.71,.22,'#102323',.49,120);ridge(.9,.23,'#0a1819',.91,100);
 g.strokeStyle='#07141399';g.lineWidth=1.4;
 for(let n=0;n<7;n++){
   let x=w*(.06+.12*rand()),y=h*(.265+.1*rand()),l=3+rand()*8;
   g.beginPath();g.moveTo(x-l,y-l*.38);g.quadraticCurveTo(x-l/4,y-l/2,x,y);g.quadraticCurveTo(x+l/4,y-l*.65,x+l,y-l*.7);g.stroke()
 }
 for(let n=0;n<w*h/14;n++){g.fillStyle=rand()<.5?'#ffffff0b':'#00000018';g.fillRect(rand()*w,rand()*h,1,1)}
}
paint();let redraw;window.addEventListener('resize',()=>{clearTimeout(redraw);redraw=setTimeout(paint,120)});

