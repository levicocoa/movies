import {Router,json} from 'express';
import {timingSafeEqual} from 'node:crypto';
import {createAudienceStore} from '../audience-store.js';

export async function audienceRoutes({file,adminToken='',local=false,now}={}) {
  const store=await createAudienceStore({file,now}),router=Router();
  const allowed=req=>{
    if(local && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
      /^(?:127[.]0[.]0[.]1|localhost)(?::[0-9]+)?$/.test(req.headers.host || '')) return true;
    const token=String(req.headers.authorization || '').replace(/^Bearer /,'');
    return adminToken.length>=24 && Buffer.byteLength(token)===Buffer.byteLength(adminToken) && timingSafeEqual(Buffer.from(token),Buffer.from(adminToken));
  };
  router.get('/popular',(_req,res)=>{res.set('Cache-Control','public, max-age=30');res.json(store.popular())});
  router.post('/audience',json({limit:'2kb'}),(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!req.is('application/json')) return res.status(415).json({error:'JSON required'});
    const result=store.record(req.body);res.status(result.status).json(result.error?{error:result.error}:{ok:true});
  });
  router.get('/audience',(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!allowed(req)) return res.status(401).json({error:'Owner access required'});
    const days=Number(req.query.days || 7);
    res.json(store.stats([1,7,30].includes(days)?days:7));
  });
  router.use((error,_req,res,_next)=>res.status(error.status===413?413:400).json({error:'Invalid audience request'}));
  return {router,store};
}
