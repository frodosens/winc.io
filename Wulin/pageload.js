'use strict';
// Shared by the static Pages client and its scoped service worker. Only the publisher includes this script.
(()=>{
 const PREFIX='Wulin-parts-v1',active=new Map();
 const scope=typeof ServiceWorkerGlobalScope!=='undefined'&&self instanceof ServiceWorkerGlobalScope;
 const base=scope?self.registration.scope:new URL('./',location.href).href;
 const url=id=>base+'parts/'+id+'.bin';
 const cache=typeof caches!=='undefined'?caches.open(PREFIX).catch(()=>null):Promise.resolve(null);
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function readPart(id,notify){
   const store=await cache,key=url(id);
   const prior=await store?.match(key).catch(()=>null);
   if(prior){
     const buf=await prior.arrayBuffer();
     if(await valid(buf,id)){notify(id,buf.byteLength,true);return buf}
     await store.delete(key).catch(()=>{})
   }
   if(active.has(id))return active.get(id);
   const task=(async()=>{
     for(let attempt=1;attempt<=3;attempt++){
       const ctrl=new AbortController();let timer;
       const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>ctrl.abort(),35000)};
       try{
         reset();
         const res=await fetch(key,{redirect:'error',signal:ctrl.signal,cache:attempt>1?'reload':'default'});
         if(!res.ok||res.status!==200)throw Error('HTTP '+res.status);
         let buf;
         if(res.body?.getReader){
           const stream=res.body.getReader(),chunks=[];let total=0,stamp=0;
           for(;;){
             const {done,value}=await stream.read();if(done)break;
             reset();total+=value.length;if(total>10000000)throw Error('分片过大');
             chunks.push(value);
             if(Date.now()-stamp>100){notify(id,total,false,attempt);stamp=Date.now()}
           }
           const data=new Uint8Array(total);let offset=0;
           for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
           buf=data.buffer
         }else buf=await res.arrayBuffer();
         if(!await valid(buf,id))throw Error('内容校验失败');
         if(store)await store.put(key,new Response(buf)).catch(()=>{});
         notify(id,buf.byteLength,true);return buf
       }catch(e){
         ctrl.abort();if(attempt===3)throw e;
         notify(id,0,false,attempt+1);await sleep(attempt*900)
       }finally{clearTimeout(timer)}
     }
   })();
   active.set(id,task);
   try{return await task}finally{active.delete(id)}
 }
 async function valid(buf,id){
   if(buf.byteLength>10000000||!buf.byteLength)return false;
   if(!crypto.subtle)return false;
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buf));
   return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')===id
 }
 if(scope){
   self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
   self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
   self.addEventListener('fetch',e=>{
     if(e.request.method!=='GET'||!e.request.url.startsWith(base+'parts/'))return;
     const m=/^parts\/([0-9a-f]{64})\.bin$/.exec(e.request.url.slice(base.length));if(!m)return;
     const windows=self.clients.matchAll({type:'window',includeUncontrolled:true});
     const report=(id,bytes,complete,attempt)=>windows.then(list=>{
       for(const c of list)if(c.url.startsWith(base))c.postMessage({type:'wulin-part',id,bytes,complete,attempt})
     });
     e.respondWith(readPart(m[1],report).then(bytes=>new Response(bytes,{headers:{'Content-Type':'application/octet-stream'}}),
       ()=>new Response(null,{status:503})))
   });
   return
 }
 const $=id=>document.getElementById(id),meta=window.WulinParts;
 const selected=new Map(meta.parts.map((r,i)=>[r.hash,{...r,index:i+1}]));
 const ready=new Set(),partial=new Map();
 let timer,init,allBusy=false;
 function status(id,bytes,complete,attempt){
   const part=selected.get(id);if(!part)return;
   if(complete){ready.add(id);partial.delete(id)}else if(bytes>0||attempt>1){ready.delete(id);partial.set(id,Math.min(part.size,bytes))}
   const sum=meta.parts.reduce((s,p)=>s+(ready.has(p.hash)?p.size:partial.get(p.hash)||0),0);
   const done=meta.parts.filter(p=>ready.has(p.hash)).length;
   const pretty=n=>(n/1000000).toFixed(1);
   const pct=sum===meta.size&&done===meta.parts.length?100:Math.min(99.9,Math.floor(sum*1000/meta.size)/10);
   $('netMeter').value=pct;
   $('netValue').textContent=pct.toFixed(1)+'%';
   $('netSize').textContent=pretty(sum)+' / '+pretty(meta.size)+' MB';
   $('netLabel').textContent=done===meta.parts.length?'资源已就绪':(attempt>1?'重试 '+attempt+'/3':allBusy?'下载全部':'按需下载')+' · '+done+'/'+meta.parts.length+' 片';
   $('netAll').hidden=allBusy||done===meta.parts.length;
   $('network').hidden=false;
   clearTimeout(timer);
   if(!partial.size&&!allBusy)timer=setTimeout(()=>{if($('cover').hidden)$('network').hidden=true},done===meta.parts.length?1800:1200)
 }
 async function downloadAll(join){
   if(allBusy)return;
   allBusy=true;$('netAll').hidden=true;
   const files=[],queue=meta.parts.map((p,i)=>({...p,i}));
   let error;
   async function loop(){
     while(queue.length&&!error){
       const {hash,size,i}=queue.shift();
       if(!join&&ready.has(hash))continue;
       try{
         const bytes=await readPart(hash,status);
         if(bytes.byteLength!==size)throw Error('尺寸不符');
         if(join)files[i]=new Blob([bytes])
       }catch(e){error=Error('第 '+(i+1)+' 片下载失败，请检查网络后重试')}
     }
   }
   await Promise.all([loop(),loop()]);allBusy=false;
   if(error){partial.clear();$('netAll').hidden=false;throw error}
   status(meta.parts[0].hash,0,true);
   return join?new Blob(files):null
 }
 async function setup(){
   if(!crypto.subtle)throw Error('请使用 HTTPS 打开游戏');
   if(meta.format!==1||meta.limit!==10000000||!meta.parts.length||meta.parts.some((p,i)=>
       !/^[0-9a-f]{64}$/.test(p.hash)||p.size!==Math.min(meta.limit,meta.size-meta.limit*i)||p.size<=0)||
       meta.parts.length!==Math.ceil(meta.size/meta.limit))throw Error('分片清单不完整');
   const el=document.createElement('div');el.id='network';
   el.innerHTML='<div><span id="netLabel">正在检查缓存</span><b id="netValue"></b></div><progress id="netMeter" max="100" value="0" aria-label="资源下载进度"></progress><div><span id="netSize"></span><button type="button" id="netAll" hidden>下载全部</button></div>';
   $('stage').append(el);
   $('netAll').onclick=()=>downloadAll(false).catch(e=>{$('netLabel').textContent=e.message;$('netAll').textContent='重试'});
   const store=await cache;
   if(store)for(const req of await store.keys().catch(()=>[])){
     const m=/\/([0-9a-f]{64})\.bin$/.exec(req.url);if(!m||!req.url.startsWith(base+'parts/'))continue;
     if(selected.has(m[1]))ready.add(m[1]);
   }
   if(navigator.serviceWorker&&store)try{
     navigator.serviceWorker.addEventListener('message',({data:d})=>{
       if(d?.type==='wulin-part'&&!ready.has(d.id)&&!allBusy)status(d.id,d.bytes,d.complete,d.attempt)
     });
     const sw=new URL('pageload.js',base).href;
     await navigator.serviceWorker.register(sw,{scope:base,updateViaCache:'none'});
     for(let i=0;i<60;i++){
       if(navigator.serviceWorker.controller?.scriptURL===sw){
         status(meta.parts[0].hash,0,ready.has(meta.parts[0].hash));
         return {parts:meta,pack:meta.name}
       }
       await sleep(50)
     }
   }catch{}
   return null
 }
 window.prepareWulin=async()=>{
   const launch=await (init??=setup());
   if(launch)return launch;
   return {archive:await downloadAll(true),pack:meta.name}
 };
 window.hideWulinStatus=()=>{if($('network')&&!partial.size&&!allBusy)$('network').hidden=true};
 window.wulinStatus=()=>{if($('network'))status(meta.parts[0].hash,0,ready.has(meta.parts[0].hash))};
})();
