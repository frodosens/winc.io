'use strict';
// Shared world rules. The binary layout of saved games is preserved by engine.js.
function createWorld(platform,actions) {
 const {field,u8,u16,i32,put8,put16,put32,fill,needBreak,readAsset,
   projection,showCursor,selectCursor,makeCursor,loadSprite,paintRaw,photo,sprite,
   getField,setField,testActor,loadTile,paintMask,paintTile,time,finish}=platform;
 const {initType,lineOffsets,paletteTables,prepareWorld,story,paintScene,
   updateMap,findActor,moveHero,emptyTile,clearMask,dispatch}=actions;
 const signed=p=>u16(p)<<16>>16;
 const state=field.progress;
 const actors=4096;
 const clock={minute:state+1,hour:state+2,day:state+3,month:state+4,year:state+5,
   ticks:state+12,rate:state+60,elapsed:state+68,today:state+72};
 const attr={busy:8,cursor:11,cooldown:12,map:13,event:18,sprite:19,pose:26};
 const camera={x:state+16,y:state+18,width:state+20,height:state+22};
 const mouse={x:0x5edc14,y:0x5edc18,buttons:0x5edc1c,icon:state+54};
 const video=0x7a1000,mask=0x837000,overlays=0x605a20;

 function* startGame(){
   put32(0x5f5160,video);put32(0x60ac5c,mask);
   put32(field.canvasPixels,video);put32(field.depthMask,mask);
   put32(0x5edee0,video);put32(0x5d8e08,640);put32(0x5d8e0c,480);
   projection(video,mask);initType();lineOffsets();paletteTables();
   for(let id=0;id<32;id++)readCursor(id,id+32);
   put32(mouse.icon,0);selectCursor(0);showCursor(1);
   fill(video,0,640*480*4);
   yield* actions.refresh();
   fill(overlays,0,8192);put32(0x5edee8,1);put16(state+6,0);
   readAsset(63,field.textBuffer);
   yield* prepareWorld();
   yield* story();
   yield* finish()
 }
 function selectSurface(address,width,height){
   put32(field.canvasPixels,address);put32(field.screenWidth,width);
   put32(field.screenHeight,height);put32(field.rowBytes,width*2);lineOffsets()
 }
 function readCursor(index,id){
   selectSurface(0x605220,32,32);
   fill(0x605220,0,2048);
   const p=loadSprite(id),x=signed(p+4),y=signed(p+6);
   sprite(x,y,p,0,0);makeCursor(index,x,y);
   selectSurface(video,640,480)
 }
 function changeCursor(){
   let icon=i32(mouse.icon);
   // Slot 31 is reused for inventory cursors.
   if(icon>31){
     if(icon!==i32(0x5edc34))readCursor(31,icon);
     put32(0x5edc34,icon);icon=31;put32(mouse.icon,icon)
   }
   if(icon!==i32(0x5d81e8))selectCursor(icon);
   put32(0x5d81e8,icon);return icon
 }
 function* draw(x,y,id,style,ink){
   const p=loadSprite(id),mirror=style&0x8000;
   if(i32(p+6)===0x4649464a)return yield* photo(x,y,p,mirror);
   if(i32(p+8)===0x19700328)return paintRaw(x,y,p,mirror);
   return sprite(x,y,p,style,ink)
 }
 function loadMap(id){
   put16(field.mapId,id);
   readAsset(0x40000+(id&65535),field.mapCells);
   put16(camera.width,u16(field.mapCells+16384));
   put16(camera.height,u16(field.mapCells+16388));
   for(let id=0;id<actors;id++)setField(id,attr.sprite,getField(id,attr.sprite))
 }
 function* drawMap(left,top){
   // 64 × 64 cells per map, each 256 pixels square. A partial cell may
   // touch either edge of the 640 × 480 window.
   for(let row=0;row<3;row++)for(let col=0;col<4;col++){
     const tx=(left&0xff00)+col*256,ty=(top&0xff00)+row*256;
     const entry=i32(field.mapCells+4*((ty*64+tx)>>8));
     const x=tx-left,y=ty-top;
     if(entry&65535){
       const tile=yield* loadTile(entry);
       paintTile(x,y,tile+i32(tile+12));
       paintMask(x,y,tile+i32(tile))
     }else{
       emptyTile(x,y,entry>>16);clearMask(x,y,0)
     }
     if(needBreak())yield null
   }
 }
 function* runEvent(id,reason){
   put16(state+10,id);put8(state+27,reason);
   return yield* dispatch(getField(id,attr.event))
 }
 function* updateActor(id){
   const remain=Math.max(0,getField(id,attr.cooldown)-1);
   setField(id,attr.cooldown,remain);
   if(!remain)yield* runEvent(id,8)
 }
 function* updatePlayer(click){
   if(click===1){
     const target=findActor(i32(mouse.x),i32(mouse.y),5);
     if(target!==-1){
       yield* runEvent(target,5);
       put32(state+50,99);return
     }
   }
   if(getField(0,attr.busy))return yield* updateActor(0);
   if(i32(mouse.buttons)&2)return yield* moveHero();
   const idle=i32(state+50)>>>0;
   if(idle===99)return;
   put32(state+50,idle+1);
   if(idle<=8)return;
   put32(state+50,0);
   const facing=u8(state+48),base=i32(state+80)?512:256;
   setField(0,attr.pose,i32(0x5d8370+4*facing));
   setField(0,attr.sprite,base+i32(0x5d83b0+4*facing))
 }
 function advanceCalendar(){
   if(!u16(clock.rate))return;
   put32(clock.elapsed,i32(clock.elapsed)+1);
   put32(clock.today,i32(clock.today)+1);
   put16(clock.ticks,u16(clock.ticks)+1);
   if(u16(clock.ticks)<u16(clock.rate))return;
   put16(clock.ticks,0);
   if(!carry(clock.minute,60,0)||!carry(clock.hour,24,0))return;
   put32(clock.today,0);
   if(carry(clock.day,31,1)&&carry(clock.month,13,1))put8(clock.year,u8(clock.year)+1)
 }
 function carry(at,limit,reset){
   put8(at,u8(at)+1);
   if(u8(at)<limit)return false;
   put8(at,reset);return true
 }
 function readPointer(){
   const click=i32(field.pressed);
   put32(field.lastKey,0);put32(mouse.buttons,i32(field.buttons));put32(field.pressed,0);
   put32(mouse.x,signed(camera.x)+i32(click?field.clickX:field.mouseX));
   put32(mouse.y,signed(camera.y)+i32(click?field.clickY:field.mouseY));
   return click
 }
 function* sceneLoop(){
   put32(state+76,0);
   loadMap(getField(0,attr.map));
   let last=time();
   put8(state,1);
   while(u8(state)){
     const click=readPointer();
     updateMap(1);
     for(let item=overlays;item<overlays+8192;item+=128){
       if(u16(item))put16(item,u16(item)-1)
     }
     yield* paintScene();
     const x=i32(mouse.x),y=i32(mouse.y),hover=findActor(x,y,3);
     put32(mouse.icon,hover===-1?0:getField(hover,attr.cursor));
     changeCursor();
     const target=findActor(x,y,4);
     if(target!==-1)yield* runEvent(target,4);
     yield* updatePlayer(click);
     for(let id=1;id<actors;id++){
       if(testActor(id))yield* updateActor(id);
       if(needBreak())yield null
     }
     if(!u8(state))return;
     yield* actions.refresh();
     yield {until:last+33};
     last=time();
     put32(field.entropy,i32(field.entropy)+(last^(-1853721499)));
     advanceCalendar()
   }
 }
 return {startGame,readCursor,changeCursor,draw,loadMap,drawMap,runEvent,sceneLoop,rule53beac:updatePlayer}
}

