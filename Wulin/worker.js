'use strict';
function wuLinWorker(){
let game,source,started=false,clockBase,paused=false,pauseStart=0,task,stage=-1,lastStats=0,waiting=false,until=0;
let down=0,queue=[],sent=0;
const send=(k,x={},buffers=[])=>postMessage({k,...x},buffers);
const now=()=>Math.floor(performance.now()-clockBase+10000);
let context,receiveJpeg;
async function jpeg(bytes){
  if(self.createImageBitmap && self.OffscreenCanvas)try{
    const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
    const {width,height}=bitmap;
    if(width>4096||height>4096){bitmap.close();throw Error('图块尺寸异常')}
    if(!context||context.canvas.width!==width||context.canvas.height!==height)
      context=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    context.drawImage(bitmap,0,0);bitmap.close();
    return {width,height,bytes:context.getImageData(0,0,width,height).data}
  }catch{}
  return new Promise((resolve,reject)=>{receiveJpeg={resolve,reject};send('jpeg',{bytes},[bytes.buffer])})
}
const colors=Uint32Array.from({length:32768},(_,i)=>0xff000000|((i>>10)*255/31|0)|((i>>5&31)*255/31<<8)|((i&31)*255/31<<16));
function rgba(mem,from,n){
  const out=new Uint32Array(n),img=new Uint16Array(mem.buffer,from,n);
  for(let i=0;i<n;i++)out[i]=colors[img[i]&32767];
  return out.buffer
}
function frame(mem,addr,cursor){
  if(!addr||addr>mem.length-614400||sent>2)return;
  const out=rgba(mem,addr,307200);send('frame',{out,cursor},[out]);sent++
}

function fail(err){
  paused=true;console.error(err);send('error',{msg:err.message||String(err)})
}
function loadURL(base,what,off,size){
  const req=new XMLHttpRequest();
  req.open('GET',base+what,false);req.setRequestHeader('Range','bytes='+off+'-'+(off+size-1));
  req.responseType='arraybuffer';req.send();
  if(req.status!==206||req.response.byteLength!==size)throw Error('无法按范围读取 '+what+'，请检查本地服务');
  return new Uint8Array(req.response)
}

// Read short spans from immutable files. Keep at most two decoded parts on the worker heap.
function partReader(manifest){
 const cache=new Map(),base=new URL('./parts/',self.location.href);
 function chunk(index){
   const spec=manifest.parts[index];let bytes=cache.get(index);
   if(bytes)cache.delete(index);
   else{
     const url=new URL(spec.hash+'.bin',base).href;
     const req=new XMLHttpRequest();req.open('GET',url,false);req.responseType='arraybuffer';
     try{req.send()}catch{}
     if(req.status!==200||req.response?.byteLength!==spec.size)
       throw Error('第 '+(index+1)+' 片下载失败，请检查网络后重新载入。已缓存的分片可继续使用。');
     bytes=new Uint8Array(req.response);
     if(cache.size>=2)cache.delete(cache.keys().next().value)
   }
   cache.set(index,bytes);return bytes
 }
 return (pos,length)=>{
   if(pos<0||length<0||pos+length>manifest.size)throw Error('分片读取越界');
   const out=new Uint8Array(length);
   for(let done=0;done<length;){
     const p=pos+done,i=Math.floor(p/manifest.limit),offset=p%manifest.limit;
     const bytes=chunk(i),n=Math.min(length-done,bytes.length-offset);
     if(n<=0)throw Error('资源分片不完整');
     out.set(bytes.subarray(offset,offset+n),done);done+=n
   }
   return out
 }
}
async function boot({archive,base,saves,pack,parts}){
  if(!parts&&!base&&!(archive?.size>=64))throw Error('请选择 WULIN.pak 或 HERODISK');
  send('status',{text:'读取资源索引'});
  const reader=base||parts?null:new FileReaderSync();
  const read=parts?partReader(parts):base?(a,n)=>loadURL(base,pack||'archive',a,n):(a,n)=>new Uint8Array(reader.readAsArrayBuffer(archive.slice(a,a+n)));
  source=openArchive(read,disk,makeInflater,parts?.size||archive?.size);
  clockBase=performance.now();
  const host={now,frame,saves,
   cursor:(id,x,y,pixels)=>send('cursor',{id,x,y,pixels},[pixels.buffer]),
   save:(name,data)=>send('save',{name,data}),
   play:(id,buf,gain,loops)=>send('play',{id,buf,gain,loops},[buf.buffer]),
   halt:id=>send('halt',{id})};

  game=createGame(source,host);send('status',{text:'载入游戏画面'});schedule(0)
}
function schedule(ms){clearTimeout(task);if(!paused&&!waiting)task=setTimeout(run,ms)}
let answer;
async function run(){
 if(paused||!game||waiting)return;
 try{
  if(until>now())return schedule(until-now());
  const start=performance.now();
  if(queue.length&&now()>=down){
    const q=queue.shift();game.input(q);if(q.click)down=now()+48
  }
  let delay=0;
  for(let i=0;i<16;i++){
    const {value,done}=game.next(answer);answer=undefined;
    if(done||value?.end){paused=true;send('end',{ending:value?.ending});return}
    if(game.phase!==stage){stage=game.phase;send('phase',{stage})}
    if(value?.jpeg){
      waiting=true;answer=await jpeg(value.jpeg);waiting=false;
      if(paused)break
    }
    if(value?.until){until=value.until;delay=Math.max(0,until-now());break}
    if(value?.idle){delay=value.idle;break}
    if(value?.frame||performance.now()-start>=9)break
  }
  if(performance.now()-lastStats>1000){lastStats=performance.now();send('stats',source.stats())}
  schedule(delay)
 }catch(e){fail(e)}
}
onmessage=({data:q})=>{
 if(q.k==='boot'){if(!started){started=true;boot(q).catch(fail)}return}
 if(q.k==='image'){if(q.error)receiveJpeg.reject(Error(q.error));else receiveJpeg.resolve(q);return}
 if(q.k==='ack'){sent--;return}
 if(q.k==='pause'){
   if(paused!==q.value){
     paused=q.value;
     if(paused){pauseStart=performance.now();clearTimeout(task)}
     else{clockBase+=performance.now()-pauseStart;schedule(0)}
   }
   return
 }
 if(!game)return;
 if(q.name){if(stage&&game.phase)queue.unshift(q);return}
 if(q.click||q.release){queue.push(q);return}
 game.input(q)
};

}
if(typeof document==='undefined'){
 importScripts(...['inflate.js','archive.js','engine.js','world.js','tables.js','rules.js'].map(src=>src+self.location.search));
 wuLinWorker()
}
