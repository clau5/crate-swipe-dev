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
// A small dead zone handles thumb jitter. Diagonals stay undecided until
// one axis clearly wins. The winning axis is latched until the finger lifts.
export function swipeAxis(x,y){
  const ax=Math.abs(x),ay=Math.abs(y);
  if(Math.max(ax,ay)<8)return '';
  if(ax>1.25*ay)return 'x';
  if(ay>1.25*ax)return 'y';
  return '';
}
export function swipeStep(axis,x,y,elapsed){
  if(!axis)return 0;
  const delta=axis==='x'?x:y;
  const quick=elapsed<=160;
  const threshold=axis==='x'?(quick?12:18):(quick?30:42);
  return Math.abs(delta)>=threshold?-Math.sign(delta):0;
}
// The first track heard on this card is twelve o'clock, even on a B-side.
// Choose the equivalent angle nearest the intended step, so crossing twelve
// keeps going in the swipe direction, including on two-track records.
export function turnRecord(card,cuts,vid,dir=0){
  if(!card || !cuts.length)return;
  const index=cuts.findIndex(s=>s.vid===vid);
  if(index<0)return;
  let start=cuts.findIndex(s=>trackKey(s)===card.dataset.startTrack);
  if(start<0){
    // The original upload may have become unavailable.
    card.dataset.startTrack=trackKey(cuts[index]);
    start=index;
  }
  const previous=parseFloat(card.style.getPropertyValue('--cut-turn'))||0;
  const position=(index-start)*360/cuts.length;
  const expected=cuts.length>1 ? previous+dir*360/cuts.length : previous;
  const angle=position+360*Math.round((expected-position)/360);
  if(angle!==previous)card.style.setProperty('--cut-turn',angle+'deg');
}
export function installSwipes(root,{horizontal,beginVertical,getCard}){
  let drag=null, suppressUntil=0;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  function end(e,abort=false){
    if(!drag || (e && drag.id!==e.pointerId))return;
    const d=drag;drag=null;
    const x=e?e.clientX-d.x:0,y=e?e.clientY-d.y:0;
    const axis=d.axis||swipeAxis(x,y);
    if(axis || d.moved || Math.max(Math.abs(x),Math.abs(y))>=8)suppressUntil=performance.now()+350;
    const valid=!abort && d.card===getCard() && d.card.dataset.video===d.video;
    const dir=valid?swipeStep(axis,x,y,e.timeStamp-d.start):0;
    // A horizontal swipe commits the same single turn as a keyboard step.
    // Avoid restarting a transition for every move or snapping back on release.
    if(axis==='x' && dir)horizontal(dir);
    if(axis==='y' && (d.slide||dir))(d.slide||beginVertical(d.card)).end(dir);
  }
  const cancel=()=>end(null,true);
  root.addEventListener('pointerdown',e=>{
    cancel();
    suppressUntil=0;
    if(!e.isPrimary || e.button!==0 || e.target.closest('button:not(.release-meta),a,input') ||
       e.clientX<22 || e.clientX>innerWidth-22)return;
    const card=getCard();
    if(!card||card!==e.target.closest('.card'))return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:e.timeStamp,axis:'',card,video:card.dataset.video};
  });
  root.addEventListener('pointermove',e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.max(Math.abs(dx),Math.abs(dy))>=8)drag.moved=true;
    if(!drag.axis){
      drag.axis=swipeAxis(dx,dy);
      if(!drag.axis)return;
      if(e.isTrusted && !root.hasPointerCapture(e.pointerId))root.setPointerCapture(e.pointerId);
      if(drag.axis==='y')drag.slide=beginVertical(drag.card);
    }
    if(drag.axis==='y' && !reduce.matches)drag.slide.move(dy);
  });
  root.addEventListener('pointerup',e=>end(e));
  root.addEventListener('pointercancel',e=>end(e,true));
  root.addEventListener('lostpointercapture',e=>{if(e.target===root)end(e,true);});
  window.addEventListener('blur',cancel);
  root.addEventListener('click',e=>{
    if(e.detail && performance.now()<suppressUntil){e.stopImmediatePropagation();e.preventDefault();}
  },true);
}
