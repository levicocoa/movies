import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';

// Snapshot supplied by the owner on 2027-01-01. These are requests, not viewers.
export const seed = [
  ['movie',1003596,112],['movie',693134,83],['tv',224377,74],
  ['tv',73223,41],['movie',10138,21],['movie',1145110,21],
];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DAY=86400000;
export async function createAudienceStore({file,now=Date.now}={}) {
  let stored;
  if(file) {try {stored=JSON.parse(await readFile(file,'utf8'))} catch(error) {if(error.code!=='ENOENT') throw error}}
  if(stored && stored.version!==1) throw Error('Unsupported audience data version');
  const sessions=new Map(stored?.sessions || []),titles=new Map(stored?.titles || []);
  const startedAt=stored?.startedAt || now();
  let timer,writing=Promise.resolve(),writeError=false;
  const prune=()=>{for(const [key,value] of sessions) if(value.last<now()-31*DAY) sessions.delete(key)};
  prune();
  function flush() {
    clearTimeout(timer);timer=null;
    if(!file) return Promise.resolve();
    const data=JSON.stringify({version:1,startedAt,sessions:[...sessions],titles:[...titles]});
    writing=writing.catch(()=>{}).then(async()=>{
      await mkdir(dirname(file),{recursive:true});
      await writeFile(file+'.tmp',data,{mode:0o600});await rename(file+'.tmp',file);writeError=false;
    }).catch(error=>{writeError=true;throw error});
    return writing;
  }
  function schedule() {if(!timer) {timer=setTimeout(()=>{flush().catch(()=>{})},1000);timer.unref?.()}}
  function record(event) {
    if(!event || typeof event.browser!=='string' || typeof event.session!=='string' || !uuid.test(event.browser) || !uuid.test(event.session) || !['movie','tv'].includes(event.type) ||
      !Number.isSafeInteger(event.id) || event.id<1 || event.id>999999999 ||
      !Number.isSafeInteger(event.seq) || event.seq<0 || event.seq>1000000 ||
      !Number.isFinite(event.seconds) || event.seconds<0 || event.seconds>86400 || typeof event.playing!=='boolean')
      return {status:400,error:'Invalid playback event'};
    prune();
    const browser=createHash('sha256').update(event.browser).digest('hex');
    const key=event.type+'-'+event.id,time=now();
    let session=sessions.get(event.session);
    if(session && (session.browser!==browser || session.key!==key)) return {status:409,error:'Session identity changed'};
    if(!session) {
      if(sessions.size>=50000 || [...sessions.values()].filter(s=>s.browser===browser && s.first>time-60000).length>=10)
        return {status:429,error:'Please wait before starting another session'};
      session={browser,key,type:event.type,id:event.id,first:time,last:time,seq:-1,seconds:0,qualified:false,playing:false};
      sessions.set(event.session,session);
    }
    if(event.seq<=session.seq) return {status:202};
    session.seq=event.seq;session.last=time;session.playing=event.playing;
    // Retries and seeks cannot add time beyond this session's elapsed wall time.
    session.seconds=Math.max(session.seconds,Math.min(event.seconds,Math.max(0,(time-session.first)/1000)));
    if(!session.qualified && session.seconds>=60) {
      if(!titles.has(key) && titles.size>=10000) return {status:503,error:'Audience title limit reached'};
      session.qualified=true;
      const title=titles.get(key) || {type:event.type,id:event.id,plays:0};
      title.plays++;titles.set(key,title);
    }
    schedule();return {status:202};
  }
  function popular() {
    const merged=new Map(seed.map(([type,id,requests])=>[type+'-'+id,{type,id,seedRequests:requests,plays:0}]));
    for(const [key,title] of titles) merged.set(key,{seedRequests:0,...merged.get(key),...title});
    return {updatedAt:new Date(now()).toISOString(),basis:'owner-request-snapshot-plus-qualified-plays',
      titles:[...merged.values()].map(t=>({...t,score:t.seedRequests+t.plays})).sort((a,b)=>b.score-a.score || a.type.localeCompare(b.type) || a.id-b.id).slice(0,100)};
  }
  function stats(days=7) {
    prune();
    const since=now()-days*DAY,all=[...sessions.values()],recent=all.filter(s=>s.last>=since),qualified=recent.filter(s=>s.qualified);
    return {startedAt:new Date(startedAt).toISOString(),days,qualifiedAfterSeconds:60,
      uniqueBrowsers:new Set(qualified.map(s=>s.browser)).size,playbackSessions:qualified.length,
      watchHours:+(recent.reduce((n,s)=>n+s.seconds,0)/3600).toFixed(2),
      watchingNow:new Set(all.filter(s=>s.playing && s.last>now()-45000).map(s=>s.browser)).size,
      persistence:file?(writeError?'error':'enabled'):'memory',
      note:'Unique browsers estimate devices, not identified people. Snapshot requests are excluded from audience totals.',
      titles:popular().titles};
  }
  return {record,popular,stats,flush};
}
