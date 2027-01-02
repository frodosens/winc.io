'use strict';
// Numeric offsets in shared game data preserve the original save and sprite layouts.
// No instruction memory, bytecode, register file or executable loader is used.
function createGame(disk,host){
 const data=new Uint8Array(64*1024*1024),view=new DataView(data.buffer);
 loadTables(data);
 const u8=p=>data[p],u16=p=>view.getUint16(p,true),i16=p=>view.getInt16(p,true),i32=p=>view.getInt32(p,true);
 const put8=(p,v)=>{data[p]=v},put16=(p,v)=>view.setUint16(p,v,true),put32=(p,v)=>view.setInt32(p,v,true);
 const field={mouseX:0x79f188,mouseY:0x79f18c,buttons:0x79f178,clickX:0x79f184,clickY:0x79f17c,pressed:0x79f1a8,mapId:0x8cd008,progress:0x8cd000,canvasPixels:0x5edc00,depthMask:0x5edc04,actors:0x8dd000,mapCells:0x5ee360,textBuffer:0x60b560,lastKey:0x79f19c,heroName:0x8cd300,screenWidth:0x5d81cc,screenHeight:0x5d81d0,rowBytes:0x5d81d4,entropy:0x5d81e4};
 const time=host.now,noop=()=>0,yes=()=>1;
 const copy=(to,from,len)=>data.copyWithin(to,from,from+len);
 function fill(to,value,n){data.fill(value,to,to+n);return to}
 function paint(to,value,count,stride){
   if(!value||stride===1)return fill(to,value,count*stride);
   const set=stride===2?put16:put32;
   for(let j=0;j<count;j++)set(to+j*stride,value)
 }
 let random=time()|0;
 function roll(){random=Math.imul(214013,random)+2531011|0;return random>>>16&32767}
 // The table stores sqrt(index) * 16. Normalize the input in powers of four.
 function integerRoot(x){
   x>>>=0;if(!x)return 0;
   const power=(31-Math.clz32(x))>>>1,shift=2*(power-3);
   const index=shift<0?x<<-shift:x>>>shift;
   return (u8(0x5d95dc+index)<<power)>>>7
 }
 const txt=a=>String.fromCharCode(...data.subarray(a,Math.min(data.indexOf(0,a)>>>0,a+2048)));
 function gameError(a,...args){throw Error(txt(a)+' ('+args.join(', ')+')')}
 function format(a,fmt,...args){
   let i=0;
   const str=txt(fmt).replace(/%([-0]?)(\d*)(?:\.\d+)?l?([cdixXus%])/g,(_,align,len,k)=>{
     if(k==='%')return '%';let x=args[i++]||0;
     const s=k==='s'?txt(x):k==='c'?String.fromCharCode(x&255):k==='u'?String(x>>>0):k==='x'?(x>>>0).toString(16):k==='X'?(x>>>0).toString(16).toUpperCase():String(x);
     return align==='-'?s.padEnd(Math.min(+len,1000)):s.padStart(Math.min(+len,1000),align==='0'?'0':' ')
   });
   for(let j=0;j<str.length;j++)put8(a+j,str.charCodeAt(j));put8(a+str.length,0);return str.length
 }
 const formatList=(p,f,t)=>format(p,f,...Array.from({length:24},(_,i)=>i32(t+4*i)));
 // Assets are resolved from the original indexed file. The hot set is kept in
 // a FIFO arena and the source pages have a separate bounded LRU.
 const assetSize=id=>disk.index(id,4),readAsset=(id,dest)=>disk.copy(id,data,dest);
 const cached=new Map(),addresses=new Map();let tail=0x1800000;
 function allocate(id,size){
   if(size<=0||size>8388608)throw Error('异常资源大小 '+id);
   size=size+15&~15;
   if(tail+size>data.length)tail=0x1800000;
   const start=tail;tail+=size;
   for(const [old,rec] of cached)if(rec.start<tail&&rec.end>start){cached.delete(old);addresses.delete(rec.start)}
   cached.set(id,{start,end:tail});addresses.set(start,id);return start
 }
 function loadSprite(id){
   const num=0x80000+id;if(cached.has(num))return cached.get(num).start;
   const size=assetSize(num);if(!size)return 0x5edc24;
   const dest=allocate(num,size);readAsset(num,dest);return dest
 }
 // Each actor takes 32 bytes. Attributes may occupy a subset of a field.
 function getField(id,attribute){
   const at=attribute*4;
   return (i32(id*32+i32(0x8fd804+at))>>>i32(0x8fd8a8+at))&i32(0x8fd94c+at)
 }
 function setField(id,attribute,val){
   const at=attribute*4;
   if(attribute!==19){
     const pos=id*32+i32(0x8fd9f0+at),mask=i32(0x8fdb38+at);
     val=(val<<i32(0x8fda94+at))&mask;
     put32(pos,(i32(pos)&~mask)|val);return val
   }
   const actor=field.actors+id*32;
   put32(actor+13,i32(actor+13)&0xffc0000f|val<<4);
   if(val&&(u8(actor)&3)&&(u16(actor+4)&16383)===u16(field.mapId)){
     const img=loadSprite(val);put32(actor+24,i32(img));put32(actor+20,i32(img+4));return img
   }
   return val
 }
 function testActor(id){
   const a=field.actors+id*32,flags=i32(a);
   return +((flags&259)===259&&u16(a+2)!==0&&((flags&4)!==0||(u16(a+4)&16383)===u16(field.mapId)))
 }
 // Suballocate temporary draw buffers and sound clips, independent of the asset arena.
 const allocations=new Map();let cursor=0xc00000;
 function reserve(n){
    if(n===0x1c20000)n=640*48*2+128;
    n=(n+15)&~15;let p=0xc00000;
    for(const a of [...allocations.keys()].sort((a,b)=>a-b)){
      if(p+n<=a)break;p=a+allocations.get(a)
    }
    if(n<=0||p+n>0x1800000)throw Error('临时资源空间不足 '+n);
    allocations.set(p,n);return p
 }
 function release(p){allocations.delete(p)}
 const files=new Map();let seq=0;
 function openSave(path,mode){
   const name=txt(path).toLowerCase().split('\\').pop(),kind=txt(mode);
   if(!/^(wulinsave|herosave\.[0-4]00)$/.test(name))return 0;
   const write=kind.includes('w'),buf=write?new Uint8Array():host.saves[name];
   if(!buf)return 0;
   files.set(++seq,{buf,name,write,pos:0});return seq
 }
 function closeSave(id){
   const f=files.get(id);if(f?.write){host.saves[f.name]=f.buf;host.save(f.name,f.buf)}
   files.delete(id);return 0
 }
 function writeSave(a,n,count,id){
   const f=files.get(id);if(!f||!f.write)return 0;
   const next=f.pos+n*count,buf=new Uint8Array(next);
   buf.set(f.buf);buf.set(data.subarray(a,a+n*count),f.pos);f.pos=next;f.buf=buf;return count
 }
 function readSave(a,n,count,id){
   const f=files.get(id);if(!f)return 0;
   const buf=f.buf.subarray(f.pos,f.pos+n*count);data.set(buf,a);f.pos+=buf.length;return buf.length/n|0
 }
 const channels=new Map();let serial=0;
 const sound={
   create(a,size){channels.set(++serial,{a,size,gain:1});return serial},
   volume(id,v){if(channels.has(id))channels.get(id).gain=Math.min(1,v/127)},
   play(id,loops){const c=channels.get(id);if(c&&host.play)host.play(id,data.slice(c.a,c.a+c.size),c.gain,loops);else channels.delete(id);return 1},
   halt(id){channels.delete(id);host.halt?.(id)},
   status(id){return channels.has(id)?2:1}
 };
 let activeCursor=0,visible=true;
 function selectCursor(id){activeCursor=id}
 function showCursor(yes){visible=!!yes}
 function makeCursor(id,x,y){host.cursor?.(id,x,y,data.slice(0x605220,0x605220+2048))}
 function* present(){host.frame(data,i32(field.canvasPixels),visible?activeCursor:-1);yield {frame:true}}
 function* sleep(ms){yield {until:time()+ms};return time()}
 function* finish(){yield {end:true,ending:i32(0x5ede9c)===99}}
 let limit=0,ticks=0;
 function needBreak(){return (++ticks&255)===0&&performance.now()>limit}
 function projection(front,back){put32(0x78cc6c,front);put32(0x78ed00,back)}

 const colorBuf=new Uint16Array(data.buffer);
 const mix=(base,pixel)=>u16(base+4*(pixel&255))+u16(base+4*(pixel>>>8)+2);
 function composite(){
   const start=i32(field.canvasPixels)>>>1,mask=i32(field.depthMask);
   for(let i=0;i<307200;i++)colorBuf[start+i]=mix(0x8fdc00+(data[mask+i]<<10),colorBuf[start+i])
 }
 // Hold both RGB555 frames separately from the map's live depth mask.
 function captureScene(){
   const start=i32(field.canvasPixels)>>>1;
   return colorBuf.slice(start,start+640*480)
 }
 function* revealScene(from,refresh){
   const to=captureScene(),start=i32(field.canvasPixels)>>>1,began=time();
   try{
     for(let weight=1;weight<8;weight++){
       const other=8-weight;
       for(let j=0;j<to.length;j++){
         const a=from[j],b=to[j];
         colorBuf[start+j]=((((a&0x7c1f)*other+(b&0x7c1f)*weight)>>>3)&0x7c1f)|
           ((((a&992)*other+(b&992)*weight)>>>3)&992)
       }
       yield* refresh();
       const remaining=began+weight*20-time();
       if(remaining>0)yield* sleep(remaining)
     }
   }finally{colorBuf.set(to,start)}
   yield* refresh()
 }
 function shadeRect(x,y,width,height,tone){
   const base=0x8fdc00+1024*(tone&255),start=i32(field.canvasPixels)>>>1;
   for(let row=Math.max(0,y);row<Math.min(480,y+height);row++){
     for(let j=Math.max(0,x);j<Math.min(640,x+width);j++){
       const pos=start+row*640+j;colorBuf[pos]=mix(base,colorBuf[pos])
     }
   }
 }
 function blend(a,b,level){
   const p=0x93dc00+level*2048;
   return u16(p+2*(a&255))+u16(p+512+2*(a>>8))+u16(p+1024+2*(b&255))+u16(p+1536+2*(b>>8))
 }
 // Modes 11 and 12 use the light in the sprite itself. Black leaves the scene unchanged.
 function mixLight(bg,fg,subtract){
   if(subtract)return Math.max(0,(bg&31)-(fg&31))|
     Math.max(0,(bg&992)-(fg&992))|Math.max(0,(bg&0x7c00)-(fg&0x7c00));
   return Math.min(31,(bg&31)+(fg&31))|
     Math.min(992,(bg&992)+(fg&992))|Math.min(0x7c00,(bg&0x7c00)+(fg&0x7c00))
 }
 function rectangle(x,y,w,h,rgb,level){
   const sw=i32(field.screenWidth),sh=i32(field.screenHeight),start=i32(field.canvasPixels)>>>1;
   if(level<0||level>9)return;
   for(let row=Math.max(y,0);row<Math.min(y+h,sh);row++)
    for(let j=Math.max(x,0);j<Math.min(x+w,sw);j++){
      const dest=start+row*sw+j;colorBuf[dest]=blend(rgb,colorBuf[dest],level)
    }
 }
 // Palette sprites have signed anchors followed by skip/run spans per row.
 const palette=new Uint16Array(256);
 function sprite(x,y,ptr,style,solid){
   const width=u16(ptr),height=u16(ptr+2),sw=i32(field.screenWidth),sh=i32(field.screenHeight);
   if(!width||!height||(style&0x7800)===0x5000)return 0;
   const mirror=style&0x8000,step=mirror?-1:1,base=i32(field.canvasPixels)>>>1;
   const left=x-step*i16(ptr+4),top=y-i16(ptr+6),palCount=u8(ptr+8);
   if(top>=sh||top+height<=0||left+step*width<0&&left<0||left>=sw&&left+step*width>=sw)return;
   const variant=(style>>>16)&255;
   const table=ptr+16+(variant<palCount?variant:0)*512;
   let pos=ptr+16+512*palCount;
   if(palCount)for(let i=0;i<256;i++){
      let v=u16(table+i*2);
      if(style&0x7c0)v=mix(0x942c00+((style>>6&31)<<10),v);
      if(style&31)v=mix(0x8fdc00+((style&31)<<10),v);
      palette[i]=v
   }
   const opacity=style>>11&15;
   if(palCount&&!(style&32)&&opacity>12)return;
   // The last argument is a depth for indexed sprites, an ink colour for stencils.
   const masked=palCount&&!(style&32)&&(solid&65535),level=solid&255;
   const mask=i32(field.depthMask),firstRow=Math.max(0,-top);
   for(let row=0;row<height&&row+top<sh;row++){
     const end=pos+2+u16(pos);pos+=2;
     if(top+row<0){pos=end;continue}
     const line=sw*(top+row);
     // Certain actors (including the player) remain faintly visible behind walls.
     const stipple=(solid&0x8000)&&!((y+row-firstRow)&1);
     let col=left,offset=base+line;
     while(pos<end){
       col+=step*u8(pos++);let count=u8(pos++);
       if(palCount)count=Math.min(count,Math.max(0,end-pos));
       for(let k=0;k<count;k++,col+=step){
         const index=palCount?u8(pos++):0;
         if(col<0||col>=sw)continue;
         if(masked&&level<data[mask+line+col]&&!(stipple&&!(col&1)))continue;
         let rgb=palCount?palette[index]:solid&32767;
         const p=offset+col;
         if(style&32)rgb=mix(0x8fdc00+(Math.max(0,(index&31)-(style&31))<<10),colorBuf[p]);
         else if(palCount&&opacity>0&&opacity<10)rgb=blend(rgb,colorBuf[p],opacity);
         else if(palCount&&(opacity===11||opacity===12))rgb=mixLight(colorBuf[p],rgb,opacity===11);
         colorBuf[p]=rgb
       }
     }
     pos=end
   }
 }
 function paintRaw(x,y,p,flip){
   const w=u16(p),h=u16(p+2),start=i32(field.canvasPixels)>>>1,sw=i32(field.screenWidth),sh=i32(field.screenHeight);
   flip &= 0x8000;if(flip)x-=w-1;
   for(let row=Math.max(0,-y);row<Math.min(h,sh-y);row++)for(let j=Math.max(0,-x);j<Math.min(sw-x,w);j++){
     const rgb=u16(p+16+2*(row*w+(flip?w-j-1:j)));
     if(rgb!==u16(0x79f164))colorBuf[start+(row+y)*sw+x+j]=rgb
   }
 }
 // Decode JPEG color with the original integer error diffusion and tile margins.
 function dither(bytes,width,height,pixel){
   let top=new Int32Array(width*3+6),bottom=new Int32Array(width*3+6),i=0;
   for(let y=0;y<height;y++){
     bottom.fill(0);
     for(let x=0,j=3;x<width;x++){
       let rgb=0;
       for(let c=0;c<3;c++,j++){
         const a=Math.min(65535,(bytes[i++]<<8)+top[j]),e=a&2047,l=e>>1,k=e>>2,z=e>>4;
         top[j+3]+=l-z;bottom[j-3]+=k-z;bottom[j]+=k+z;bottom[j+3]+=z;rgb=(rgb<<5)|(a>>11)
       }
       i++;pixel(x,y,rgb)
     }
     [top,bottom]=[bottom,top]
   }
 }
 function* photo(left,top,p,flip){
   const size=assetSize(addresses.get(p));
   const {bytes,width,height}=yield {jpeg:data.slice(p,p+size)};
   const base=i32(0x5edee0)>>>1;
   dither(bytes,width,height,(x,y,rgb)=>{
     const col=left+(flip?width-x-1:x),row=y+top;
     if(rgb&&col>=0&&col<640&&row>=0&&row<480)colorBuf[base+row*640+col]=rgb
   })
 }
 function* loadTile(entry){
   const id=(entry>>>16)+0x20000;
   if(cached.has(id))return cached.get(id).start;
   const size=assetSize(id),prefix=size-(entry&65535);
   if(prefix<16||prefix>size)throw Error('无效地图资源 '+id);
   const p=allocate(id,prefix+131072),buf=new Uint8Array(size);
   disk.copy(id,buf,0);data.set(buf.subarray(0,prefix),p);
   const {bytes,width,height}=yield {jpeg:buf.subarray(prefix)};
   if(width!==258||height!==258)throw Error('地图尺寸异常 '+id);
   let dest=p+prefix;
   dither(bytes,width,height,(x,y,rgb)=>{if(x&&y&&x<257&&y<257){put16(dest,rgb);dest+=2}});
   return p
 }
 function paintTile(x,y,p){
   const width=Math.min(256,640-x)-Math.max(0,-x);
   if(width<=0)return;
   const skip=Math.max(-x,0);
   for(let j=Math.max(0,-y);j<Math.min(256,480-y);j++)
     copy(i32(field.canvasPixels)+2*((j+y)*640+skip+x),p+2*(256*j+skip),width*2)
 }
 function paintMask(x,y,p){
   const dest=i32(field.depthMask);
   for(let row=0;row<256&&row+y<480;row++){
     let end=p+1+data[p];p++;
     if(row+y<0){p=end;continue}
     let left=x;
     while(p<end){
       const right=left+data[p++]+1,c=data[p++],start=dest+(row+y)*640;
       if(left<640&&right>0)data.fill(c,start+Math.max(0,left),start+Math.min(640,right));
       left=right
     }
   }
 }
 // Glyphs are 96 x 96 one-bit masks with four 6-bit run lengths per three bytes.
 const fonts=new Map();let currentGlyph;
 function glyph(character){
   const id=64+character+i32(0x5edee4)*0x35f8;
   if(fonts.has(id)){currentGlyph=fonts.get(id);return}
   const buf=new Uint8Array(assetSize(id));disk.copy(id,buf,0);
   const mask=new Uint8Array(9216);let bits=0;
   for(let i=0;i<buf.length&&bits<9216;i+=3){
     const group=buf[i]|buf[i+1]<<8|buf[i+2]<<16;
     for(let q=0;q<4;q++){
       const len=(group>>>(q*6))&63;
       if(q&1)mask.fill(1,bits,bits+len);
       bits+=len
     }
   }
   if(fonts.size>=384)fonts.delete(fonts.keys().next().value);
   fonts.set(id,mask);currentGlyph=mask
 }
 function drawGlyph(){
   const left=i32(0x5edef0),top=i32(0x5edef4),width=i32(field.screenWidth),start=i32(field.canvasPixels)>>>1;
   const ink=u16(0x5d8e2c),style=u8(0x5d8e14),size=8+4*i32(0x5d8e10);
   const clipL=i32(0x5edf0c),clipT=i32(0x5edf10),clipR=i32(0x5d8e34),clipB=i32(0x5d8e38);
   if(!currentGlyph||size<=0||size>96)return;
   for(let y=0;y<size;y++){
     const row=top+y;if(row<clipT||row>clipB)continue;
     const y0=Math.floor(y*96/size),y1=Math.floor((y+1)*96/size);
     for(let x=0;x<size;x++){
       const col=left+x;if(col<clipL||col>clipR)continue;
       const x0=Math.floor(x*96/size),x1=Math.floor((x+1)*96/size);
       let count=0;
       for(let yy=y0;yy<y1;yy++)for(let xx=x0;xx<x1;xx++)count+=currentGlyph[yy*96+xx];
       let alpha=Math.round(count*32/((x1-x0)*(y1-y0))),at=start+row*width+col;
       if(style===3&&alpha>0&&alpha<32){
        const bg=colorBuf[at],inv=32-alpha;
        colorBuf[at]=(((ink&0x7c1f)*alpha+(bg&0x7c1f)*inv)>>5&0x7c1f)|(((ink&992)*alpha+(bg&992)*inv)>>5&992)
       }else if(alpha>=16)colorBuf[at]=ink;
       else if(!style)colorBuf[at]=u16(0x5d8e30)
     }
   }
 }

 const rules=gameRules({captureScene,revealScene,field,u8,u16,i32,put8,put16,put32,copy,paint,needBreak,sound,assetSize,closeSave,drawGlyph,fill,finish,format,formatList,gameError,getField,glyph,integerRoot,loadSprite,loadTile,makeCursor,noop,openSave,paintMask,paintRaw,paintTile,photo,present,projection,readAsset,readSave,rectangle,release,reserve,roll,selectCursor,setField,shadeRect,showCursor,sleep,sprite,testActor,time,writeSave,yes});
 put32(0x5edeac,768);put32(0x79f198,128);put32(0x79f1a4,64);put32(0x5edec4,1);
 put32(0x5edeb8,1);put32(0x5eded4,1);put32(0x5e5b38,1);
 function input({x,y,buttons,click,key,name,ended}){
   if(ended)channels.delete(ended);
   if(name&&rules.phase)rules.enterName(name);
   if(x!==undefined){put32(field.mouseX,x);put32(field.mouseY,y)}
   if(buttons!==undefined)put32(field.buttons,buttons);
   if(click){put32(field.pressed,click);put32(field.clickX,x);put32(field.clickY,y)}
   if(key){
     put32(field.lastKey,key);
     if([96,32,45].includes(key))put32(0x79f180,1);
     if([13,46].includes(key))put32(0x79f190,1);
     const num=[0,35,40,34,37,0,39,36,38,33].indexOf(key);
     if(num>0)put32(0x79f194,num);else if(key>=97&&key<=105)put32(0x79f194,key-96)
   }
 }
 const adventure=rules.startGame();
 return {input,get phase(){return rules.phase},next(value){limit=performance.now()+9;return adventure.next(value)}}
}
function disk(reader){
 const hex=x=>x.toString(16),pages=new Map(),pageSize=256*1024;
 const idx=reader(4194304,8388608),table=new DataView(idx.buffer,idx.byteOffset,idx.byteLength);
 let bytes=idx.length,loads=0,last=0;
 const index=(n,k)=>table.getUint32(n*8+k,true);
 if(index(63,4)!==933470||index(63,0)!==0x4706300)throw Error('HERODISK 版本不匹配');
 let recent=-1,page;
 function copy(n,mem,to,skip=0,len=index(n,4)){
   let off=index(n,0),remaining=Math.min(len,index(n,4)-skip);
   if(remaining<=0)return 0;
   if(to<0||to+remaining>mem.length||skip<0)throw Error('资源越界 '+hex(n));
   let total=remaining;loads++;last=n;
   while(remaining>0){
     if(off<0xc00000||off>=865156608||off&255)throw Error('资源块异常 '+hex(n)+' @'+hex(off));
     let id=off>>>18,pos=off&(pageSize-1);
     if(recent!==id){
       page=pages.get(id);
       if(page)pages.delete(id);
       else{
         const buf=reader(id*pageSize,Math.min(pageSize,865156608-id*pageSize));
         bytes+=buf.length;
         page={buf,v:new DataView(buf.buffer,buf.byteOffset,buf.byteLength)};
         if(pages.size>=64)pages.delete(pages.keys().next().value)
       }
       pages.set(id,page);recent=id
     }
     if(skip>=252)skip-=252;
     else{
       let size=Math.min(252-skip,remaining);
       mem.set(page.buf.subarray(pos+skip,pos+skip+size),to);
       to+=size;remaining-=size;skip=0
     }
     off=page.v.getUint32(pos+252,true)
   }
   return total
 }
 return {index,copy,stats:()=>({bytes,loads,last,pages:pages.size})}
}

