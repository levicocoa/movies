import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import {createAudienceStore} from '../src/audience-store.js';
import {audienceRoutes} from '../src/routes/audience.js';
const event=(extra={})=>({browser:randomUUID(),session:randomUUID(),type:'movie',id:1003596,seq:1,seconds:0,playing:true,...extra});

test('owner snapshot combines episodes and never invents people from requests',async()=>{
  const store=await createAudienceStore();
  const data=store.popular();assert.equal(data.titles.length,6);
  assert.equal(data.titles.find(t=>t.type==='tv' && t.id===73223).score,41);
  assert.equal(data.titles[0].score,112);assert.equal(store.stats().uniqueBrowsers,0);assert.equal(store.stats().playbackSessions,0);
});
test('qualifying once, retries, pauses and multiple titles separate browsers from plays',async()=>{
  let now=1000000;const store=await createAudienceStore({now:()=>now}),e=event();
  assert.equal(store.record(e).status,202);assert.equal(store.stats().watchingNow,1);
  now+=59000;store.record({...e,seq:2,seconds:59});assert.equal(store.stats().playbackSessions,0);
  now+=1000;store.record({...e,seq:3,seconds:60});
  store.record({...e,seq:3,seconds:9999});store.record({...e,seq:2,seconds:100});
  assert.equal(store.stats().playbackSessions,1);assert.equal(store.stats().uniqueBrowsers,1);
  assert.equal(store.popular().titles[0].score,113);
  store.record({...e,seq:4,seconds:60,playing:false});assert.equal(store.stats().watchingNow,0);
  const another={...e,id:555,session:randomUUID(),seq:1,seconds:0};store.record(another);
  now+=60000;store.record({...another,seq:2,seconds:60});
  assert.equal(store.stats().uniqueBrowsers,1);assert.equal(store.stats().playbackSessions,2);
  assert.ok(store.popular().titles.some(t=>t.id===555 && t.plays===1));
});
test('elapsed server time caps claimed time and stale watchers expire',async()=>{
  let now=100000;const store=await createAudienceStore({now:()=>now}),e=event({seconds:80000});
  store.record(e);store.record({...e,seq:2});assert.equal(store.stats().playbackSessions,0);
  now+=1000;store.record({...e,seq:3});assert.equal(store.stats().watchHours,0);
  now+=45001;assert.equal(store.stats().watchingNow,0);
  assert.equal(store.record({...e,id:666,seq:4}).status,409);
});
test('invalid payloads and excessive session churn are rejected',async()=>{
  const store=await createAudienceStore(),e=event();
  for(const invalid of [null,{...e,browser:[e.browser]},{...e,session:'bad'},{...e,id:NaN},{...e,seconds:-1},{...e,seq:1.2},{...e,type:'proxy'}]) assert.equal(store.record(invalid).status,400);
  for(let i=0;i<10;i++) assert.equal(store.record({...e,session:randomUUID()}).status,202);
  assert.equal(store.record({...e,session:randomUUID()}).status,429);
});
test('counts persist, and session deduplication survives a restart',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'kip-audience-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  let now=100000;const file=join(directory,'stats.json'),e=event();
  const first=await createAudienceStore({file,now:()=>now});first.record(e);now+=60000;first.record({...e,seq:2,seconds:60});await first.flush();
  const next=await createAudienceStore({file,now:()=>now});next.record({...e,seq:2,seconds:60});
  assert.equal(next.stats().uniqueBrowsers,1);assert.equal(next.popular().titles[0].score,113);await next.flush();
});
test('HTTP routes protect owner stats while accepting bounded public playback events',async t=>{
  const token='a'.repeat(32),{router}=await audienceRoutes({adminToken:token});const app=express();app.use('/api',router);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/api/popular')).status,200);
  assert.equal((await fetch(base+'/api/audience')).status,401);
  assert.equal((await fetch(base+'/api/audience',{headers:{Authorization:'Bearer '+token}})).status,200);
  assert.equal((await fetch(base+'/api/audience',{headers:{Authorization:'Bearer '+'é'.repeat(32)}})).status,401);
  assert.equal((await fetch(base+'/api/audience',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event())})).status,202);
  assert.equal((await fetch(base+'/api/audience',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({x:'a'.repeat(3000)})})).status,413);
  assert.equal((await fetch(base+'/api/audience',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})).status,400);
});
