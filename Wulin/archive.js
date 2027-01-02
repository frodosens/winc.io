'use strict';
// The uncompressed directory is sorted by ID. Offsets are relative to the
// payload, so repeated resources can share the same compressed bytes.
function openArchive(reader,legacy,inflate,localSize){
 const header=reader(0,64);
 const signature=String.fromCharCode(...header.subarray(0,8));
 if(signature!=='WLPACK01'){
   if(localSize&&localSize!==865156608)throw Error('请使用武林资源包或原始 HERODISK');
   return legacy(reader)
 }
 const head=new DataView(header.buffer,header.byteOffset,64);
 const n=head.getUint32(8,true),start=64+head.getUint32(12,true),length=head.getUint32(16,true);
 if(n!==160303||start>8388608||start<=64||length<=start||length>1073741824||localSize&&length!==localSize)
   throw Error('资源包尺寸或版本不匹配');
 const {unzip,check}=inflate();
 const raw=unzip(reader(64,start-64),24*n);
 if(check(raw)!==head.getUint32(20,true))throw Error('资源索引校验失败');
 const rows=new Uint32Array(raw.buffer,raw.byteOffset,6*n);
 const slots=new Uint32Array(1<<20);
 let previous=-1;
 for(let at=0;at<rows.length;at+=6){
   const id=rows[at],pos=rows[at+1],stored=rows[at+2],size=rows[at+3],method=rows[at+4];
   if(id<=previous||id>=slots.length||!size||!stored||stored>8388608||size>8388608||start+pos+stored>length||
      method>4||((method===0||method>=3)&&stored!==size)||(method>=3&&(id<0x1b000||id>=0x1f000)))throw Error('资源目录异常 '+id);
   previous=id;slots[id]=at+1
 }
 const index=(id,k)=>slots[id]?rows[slots[id]+(k===4?2:0)]:0;
 if(index(63,4)!==933470)throw Error('不支持的剧情数据');
 const cache=new Map(),unit=65536,limit=256;
 let bytes=start,loads=0,last=0,reads=2;
 function read(pos,size){
   // Fetch larger objects in one request. Neighbouring small objects share pages.
   if(size>=unit){bytes+=size;reads++;return reader(start+pos,size)}
   const result=new Uint8Array(size);
   for(let done=0;done<size;){
     const off=pos+done,base=off-off%unit;
     let buf=cache.get(base);
     if(buf)cache.delete(base);
     else{
       buf=reader(start+base,Math.min(unit,length-start-base));
       reads++;bytes+=buf.length;
       if(cache.size===limit)cache.delete(cache.keys().next().value)
     }
     cache.set(base,buf);
     const len=Math.min(size-done,buf.length-(off-base));
     if(len<=0)throw Error('资源读取不完整');
     result.set(buf.subarray(off-base,off-base+len),done);
     done+=len
   }
   return result
 }
 const decoded=new Map();
 let hot=0;
 function copy(id,out,to,skip=0,count=index(id,4)){
   const p=slots[id];
   if(!p||count===0)return 0;
   const pos=rows[p],stored=rows[p+1],size=rows[p+2],method=rows[p+3];
   const take=Math.min(count,size-skip);
   if(to<0||skip<0||take<0||to+take>out.length)throw Error('资源读取越界 '+id);
   let b=decoded.get(id);
   if(!b){
     const src=read(pos,stored);
     b=method===1||method===2?unzip(src,size):src;
     if(method===2)for(let i=2;i<size;i++)b[i]+=b[i-2];
     if(check(b)!==rows[p+4])throw Error('资源校验失败 '+id);
     if(size<=1048576){
       while(hot+size>4194304||decoded.size>=768){
         const old=decoded.keys().next().value;hot-=decoded.get(old).length;decoded.delete(old)
       }
       decoded.set(id,b);hot+=b.length
     }
   }else{decoded.delete(id);decoded.set(id,b)}
   out.set(b.subarray(skip,skip+take),to);last=id;loads++;return take
 }
 return {index,copy,stats:()=>({bytes,loads,reads,last,pages:cache.size,packed:true,lossy:head.getUint32(28,true),length})}
}
if(typeof module!=='undefined')module.exports=openArchive;

