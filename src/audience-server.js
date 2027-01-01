// Local analytics only. This preview server never loads streaming providers.
import express from 'express';
import {audienceRoutes} from './routes/audience.js';
const {router,store}=await audienceRoutes({file:process.env.AUDIENCE_DATA_FILE || 'data/audience-local.json',local:true});
const app=express();
app.use('/api',router);
const server=app.listen(5176,'127.0.0.1',()=>console.log('Local Kip audience API: http://127.0.0.1:5176'));
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{server.close();store.flush().finally(()=>process.exit())});
