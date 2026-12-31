// Remote wants are records. Session discoveries are the tracks explicitly liked here.
export function trackKey(song) {
  return `${song.releaseId}:${song.conf === 'high' && song.trackTitle ? song.position + ':' + song.trackTitle : song.vid}`;
}

const marker = 'Crate Swipe ♥ ';
const clean = value => String(value || '').replace(/[\r\n]+/g,' ').trim();
export function noteFor(song) {
  const title = song.conf === 'high' && song.trackTitle
    ? [clean(song.position), clean(song.artist), clean(song.trackTitle)].filter(Boolean).join(' · ')
    : 'Video · ' + clean(song.videoTitle || song.trackTitle || song.vid);
  return marker + title;
}
export function likedNotes(notes) {
  return String(notes || '').split(/\r?\n/).filter(line=>line.startsWith(marker)).map(line=>line.slice(marker.length));
}
function noteLines(value) { return String(value || '').split(/\r?\n/); }
function withoutNote(value, line) {
  // Keep the user's existing line breaks when removing only our own marker.
  const chunks = (value || '').split(/(\r?\n)/);
  for (let i=chunks.length-1;i>=0;i-=2) {
    if (chunks[i]===line) chunks.splice(i ? i-1 : 0,2);
  }
  return chunks.join('');
}
function withNotes(value, songs) {
  const existing = new Set(noteLines(value));
  let out = value || '';
  for (const song of songs) {
    const line = noteFor(song);
    if (!existing.has(line)) {
      out += (out && !out.endsWith('\n') ? '\n' : '') + line;
      existing.add(line);
    }
  }
  return out;
}
export function wantRecord(w) {
  const b = w.basic_information || {};
  if (!Number.isSafeInteger(w.id) || w.id <= 0) throw Error('Invalid wantlist entry');
  return {id:w.id,masterId:b.master_id || 0,artist:(b.artists || []).map(x=>x.anv||x.name).join(', '),
    title:b.title,year:b.year,cover:b.thumb||b.cover_image,label:b.labels?.[0]?.name,catno:b.labels?.[0]?.catno,
    vinyl:b.formats?.some(f=>f.name==='Vinyl'),notes:w.notes, rating:w.rating};
}

export class SessionDiscoveries {
  constructor(username, storage, request, changed = () => {}) {
    this.username = username;
    this.storage = storage;
    this.request = request;
    this.changed = changed;
    this.key = 'crate_session_v1:' + username;
    const saved = storage.get(this.key, null);
    this.session = saved?.version === 1 && Array.isArray(saved.items)
      ? saved : this.empty();
    this.session.items = this.session.items.filter(s => s && Number.isInteger(s.releaseId) && Number.isInteger(s.wantedReleaseId) && /^[\w-]{11}$/.test(s.vid));
    const cachedWants = storage.get('crate_wants_v1:' + username, []);
    this.wanted = new Map(Array.isArray(cachedWants) ? cachedWants.filter(r => Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1])) : []);
    this.records = new Map();
    this.pending = new Set();
    this.health = 'unknown';
    this.revision = 0;
    this.mutations = new Map();
    this.error = '';
  }
  empty() { return {version: 1, started: Date.now(), items: []}; }
  save() {
    const sessionSaved = this.storage.set(this.key, this.session);
    const wantsSaved = this.storage.set('crate_wants_v1:' + this.username, [...this.wanted]);
    if (sessionSaved === false || wantsSaved === false) this.error = 'Your wantlist is up to date, but this browser couldn’t save the session. Check available browser storage.';
    this.changed();
  }
  target(song) {
    if (song.wantedReleaseId && this.wanted.has(song.wantedReleaseId)) return song.wantedReleaseId;
    if (this.wanted.has(song.releaseId)) return song.releaseId;
    if (song.masterId) for (const [id, master] of this.wanted) if (master === song.masterId) return id;
    return null;
  }
  has(song) { return this.target(song) !== null; }
  lock(song) { return song.masterId ? 'm:' + song.masterId : 'r:' + (song.wantedReleaseId || song.releaseId); }
  busy(song) { return this.pending.has(this.lock(song)); }
  liked(song) {
    const id = this.target(song);
    return id !== null && (this.session.items.some(s=>trackKey(s)===trackKey(song) && s.wantedReleaseId===id)
      || noteLines(this.records.get(id)?.notes).includes(noteFor(song)));
  }
  path(id) { return '/users/' + encodeURIComponent(this.username) + '/wants/' + id; }
  async latest(id) {
    const record = this.records.get(id);
    // Older clients may omit notes. Never replace a note we cannot read.
    if (typeof record?.notes !== 'string') return record;
    const fresh = await this.request('GET',this.path(id),3);
    if (fresh?.id !== id || typeof fresh.notes !== 'string') throw Error('Missing notes');
    return {...record,notes:fresh.notes,rating:fresh.rating};
  }
  async ensureWanted(song, group = [song]) {
    if (this.health !== 'ready' || this.busy(song)) return {ok:false};
    const lock = this.lock(song); this.pending.add(lock); this.error = ''; this.changed();
    const sources = group.map(({wantedReleaseId, sync, ...source})=>source);
    const source = sources[0], target = this.target(source), id = target ?? source.releaseId;
    try {
      let record;
      if (target === null) {
        const notes = withNotes('',sources);
        await this.request('PUT',this.path(id),3,{notes});
        this.wanted.set(id,source.masterId || 0);
        const [label,catno] = (source.label || '').split(' · ');
        record = {id,masterId:source.masterId || 0,artist:source.artist,title:source.releaseTitle,
          label,catno,year:source.year,cover:source.thumb||source.cover,vinyl:true,notes,created:true};
      } else {
        record = await this.latest(id);
        if (typeof record?.notes === 'string') {
          const notes = withNotes(record.notes,sources);
          if (notes !== record.notes) await this.request('POST',this.path(id),3,{notes});
          record = {...record,notes};
        } else this.error = 'Saved the track here. Discogs didn’t return editable notes.';
      }
      this.records.set(id,record);
      this.mutations.set(id,++this.revision);
      for (const item of sources) if (!this.session.items.some(s=>trackKey(s)===trackKey(item)))
        this.session.items.push({...item,wantedReleaseId:id,likedAt:item.likedAt || Date.now(),created:!!record?.created});
      this.save(); return {ok:true,id};
    } catch {
      this.error = 'Couldn’t save this track. Nothing changed here. Refresh the wantlist and try again.';
      this.changed(); return {ok:false};
    } finally { this.pending.delete(lock); this.changed(); }
  }
  async refresh(loader) {
    if (this.health === 'loading') return;
    const revision = this.revision;
    this.health = 'loading'; this.error = ''; this.changed();
    try {
      const records = await loader();
      const next = new Map(records.map(r => [r.id, r.masterId || 0]));
      // Do not overwrite writes completed while a paginated snapshot was loading.
      for (const [id, changedAt] of this.mutations) if (changedAt > revision) {
        if (this.wanted.has(id)) next.set(id, this.wanted.get(id)); else next.delete(id);
      }
      const details = new Map(records.map(r=>[r.id,{...r,created:this.records.get(r.id)?.created ||
        this.session.items.some(s=>s.wantedReleaseId===r.id && s.created)}]));
      for (const [id, at] of this.mutations) if (at > revision) {
        if (next.has(id)) details.set(id,this.records.get(id)); else details.delete(id);
      }
      this.records = details;
      this.wanted = next;
      this.session.items = this.session.items.filter(s => next.has(s.wantedReleaseId));
      this.health = 'ready'; this.save();
    } catch (error) {
      this.health = 'unknown'; this.error = 'Couldn’t refresh your wantlist. Your session is saved. Retry to enable changes.';
      this.changed();
    }
  }
  async toggle(song) {
    if (this.health !== 'ready' || this.busy(song)) return false;
    if (!this.liked(song)) {
      const result = await this.ensureWanted(song);
      return result.ok ? {adding:true,id:result.id} : false;
    }
    const id = this.target(song), lock = this.lock(song);
    this.pending.add(lock); this.error = ''; this.changed();
    try {
      const record = await this.latest(id);
      const old = record?.notes;
      const notes = withoutNote(old,noteFor(song));
      const remaining = this.session.items.filter(s=>trackKey(s)!==trackKey(song));
      // Only delete a record created here if it has no other likes, notes or rating.
      const remove = record?.created && noteLines(old).includes(noteFor(song)) && !notes.trim() && !record.rating &&
        !remaining.some(s=>s.wantedReleaseId===id);
      if (remove) {
        await this.request('DELETE',this.path(id),3);
        this.wanted.delete(id); this.records.delete(id);
      } else if (typeof old === 'string' && old !== notes) {
        await this.request('POST',this.path(id),3,{notes});
        this.records.set(id,{...record,notes});
      } else if (record) this.records.set(id,record);
      this.session.items = remaining;
      this.mutations.set(id,++this.revision);
      this.save(); return {adding:false,id,removedRecord:!!remove};
    } catch {
      this.error = 'Couldn’t remove this track. Nothing changed here. Refresh and retry.';
      this.changed(); return false;
    } finally { this.pending.delete(lock); this.changed(); }
  }
  reset() {
    if (this.pending.size) return false;
    this.session = this.empty(); this.save(); return true;
  }
}

export function guestStatus(song, username) { return song.sync?.['user:' + username]?.state || 'local'; }

// Guest hearts and review are device-local; the shared account is only an optional copy.
export class GuestDiscoveries {
  constructor(storage, mirror = async()=>{}, changed = ()=>{}) {
    Object.assign(this, {storage, mirror, changed}); this.isGuest = true; this.username = '';
    this.key = 'crate_guest_session_v1'; this.health = 'ready'; this.pending = new Set(); this.error = ''; this.syncing = false;
    const saved = storage.get(this.key, null);
    this.session = saved?.version === 1 && typeof saved.id === 'string' && Array.isArray(saved.items) ? saved : this.empty();
    this.session.items = this.session.items.filter(s=>s && Number.isInteger(s.releaseId) && /^[\w-]{11}$/.test(s.vid));
    for (const item of this.session.items) {
      if (!item.sync || typeof item.sync !== 'object' || Array.isArray(item.sync)) item.sync = {};
      for (const state of Object.values(item.sync)) if (state?.state === 'pending') state.state = 'failed';
    }
    this.save();
  }
  empty() { return {version:1,id:globalThis.crypto?.randomUUID?.() || Date.now()+'-'+Math.random().toString(36).slice(2),started:Date.now(),items:[]}; }
  save() {
    if (this.storage.set(this.key, this.session) === false) this.error = 'This browser couldn’t save your finds. Keep this page open and try again.';
    this.changed();
  }
  has(song) { return this.session.items.some(s=>trackKey(s) === trackKey(song)); }
  busy() { return this.syncing; }
  async toggle(song) {
    if (this.syncing) return false;
    const adding = !this.has(song); this.error = '';
    if (adding) this.session.items.push({...song,likedAt:Date.now(),sync:{}});
    else this.session.items = this.session.items.filter(s=>trackKey(s) !== trackKey(song));
    this.save();
    if (adding) Promise.resolve().then(()=>this.mirror(song.releaseId)).catch(()=>{});
    return {adding,id:song.releaseId};
  }
  unsaved(username) { return this.session.items.filter(s=>guestStatus(s, username) !== 'saved'); }
  syncTo(account) {
    if (this.job) return this.job;
    if (account.health !== 'ready') { this.error = 'Refresh your Discogs wantlist before syncing.'; this.changed(); return Promise.resolve(false); }
    this.syncing = true; this.error = ''; this.changed();
    this.job = this.syncRecords(account).finally(()=>{ this.syncing = false; this.job = null; this.changed(); });
    return this.job;
  }
  async syncRecords(account) {
    const username = account.username, key = 'user:' + username, groups = new Map();
    for (const song of this.unsaved(username)) {
      const lock = account.lock(song);
      if (!groups.has(lock)) groups.set(lock, []);
      groups.get(lock).push(song);
    }
    for (const songs of groups.values()) {
      for (const song of songs) { song.sync ||= {}; song.sync[key] = {state:'pending'}; }
      this.save();
      const result = await account.ensureWanted(songs[0],songs);
      for (const song of songs) song.sync[key] = result.ok ? {state:'saved',wantedReleaseId:result.id} : {state:'failed'};
      this.save();
    }
    const complete = this.unsaved(username).length === 0;
    if (!complete && !this.error) this.error = 'Some records couldn’t be saved. Retry to save the remaining finds.';
    this.changed(); return complete;
  }
  reset() {
    if (this.syncing) return false;
    this.session = this.empty(); this.error = ''; this.save(); return true;
  }
}
