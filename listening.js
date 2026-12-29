import {flattenTracks,releaseToSongs} from './core.js';
import {trackKey} from './session.js';

// A position can have multiple uploads. Remove unplayable videos before
// deduplicating so another upload can still represent the same cut.
export function releaseRows(rel,current,blocked=()=>false) {
  const songs=releaseToSongs({...rel,videos:rel.videos||[]},null,
    {seenVid:new Set(),seenKey:new Set(),skipVid:{has:blocked},stats:{}});
  const rows=flattenTracks(rel.tracklist).map(track=>({track,song:null}));
  const used=new Set();
  if(current && !blocked(current.vid))songs.unshift(current);
  for(const s of songs){
    if(used.has(s.vid))continue;
    used.add(s.vid);
    const row=s.trackTitle && rows.find(r=>r.track.position===s.position && r.track.title?.trim()===s.trackTitle);
    const song={...s,cover:s.cover||current?.cover,thumb:s.thumb||current?.thumb};
    if(row)row.song ||= song;
    else if(!current || s.vid===current.vid || !rows.length)
      rows.push({track:{position:s.position,title:s.trackTitle||s.videoTitle},song});
  }
  return rows;
}

export function recentWith(items,song){
  const {sync,wantedReleaseId,created,likedAt,...clean}=song;
  return [clean,...items.filter(s=>trackKey(s)!==trackKey(song))].slice(0,20);
}

// A queue slot survives a sideways preview. Keep removed slots until
// the review ends, so removing the current like never skips its successor.
export function nextSlot(queue,index,direction,allowed){
  for(let i=index+direction;i>=0 && i<queue.length;i+=direction)
    if(allowed(queue[i]))return i;
  return -1;
}
export function swipeAxis(x,y){
  if(Math.max(Math.abs(x),Math.abs(y))<10)return '';
  if(Math.abs(x)>1.24*Math.abs(y))return 'x';
  if(Math.abs(y)>1.24*Math.abs(x))return 'y';
  return '';
}
export function installSwipes(root,{horizontal,vertical}){
  let drag, suppressUntil=0;
  const cancel=()=>{
    if(!drag)return;
    drag.stage?.style.removeProperty('transform');
    drag=null;
  };
  root.addEventListener('pointerdown',e=>{
    cancel();
    if(!e.isPrimary || e.button!==0 || e.target.closest('button,a,input') ||
       e.clientX<22 || e.clientX>innerWidth-22)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,axis:'',stage:e.target.closest('.card')?.querySelector('.cover-stage')};
  });
  root.addEventListener('pointermove',e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    drag.axis ||= swipeAxis(dx,dy);
    if(!drag.axis)return;
    if(drag.axis==='y' && !vertical)return cancel();
    if(e.isTrusted && !root.hasPointerCapture(e.pointerId))root.setPointerCapture(e.pointerId);
    if(drag.stage && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      drag.stage.style.transform=drag.axis==='x'?'translateX('+Math.max(-55,Math.min(55,dx*.32))+'px)':'translateY('+Math.max(-60,Math.min(60,dy*.36))+'px)';
  });
  root.addEventListener('pointerup',e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y,axis=drag.axis||swipeAxis(dx,dy);
    cancel();
    if(!axis)return;
    suppressUntil=performance.now()+350;
    if(axis==='x' && Math.abs(dx)>=38)horizontal(-Math.sign(dx));
    if(axis==='y' && Math.abs(dy)>=42)vertical?.(-Math.sign(dy));
  });
  root.addEventListener('pointercancel',cancel);
  root.addEventListener('click',e=>{
    if(e.detail && performance.now()<suppressUntil){e.stopImmediatePropagation();e.preventDefault();}
  },true);
}
