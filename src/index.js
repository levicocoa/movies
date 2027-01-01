import "./net.js";
import express from "express";
import cors from "cors";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import streamRoutes from "./routes/stream.js";
import { audienceRoutes } from './routes/audience.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(cors());
app.use(express.json({limit:'2kb'}));
app.use(express.static(join(__dirname, "..", "public")));

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const audience = await audienceRoutes({file:process.env.AUDIENCE_DATA_FILE || join(__dirname,'../data/audience.json'),adminToken:process.env.AUDIENCE_ADMIN_TOKEN});
app.use('/api', audience.router);
app.use("/api", streamRoutes);
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{audience.store.flush().finally(()=>process.exit())});

app.listen(PORT, HOST, () => {
  console.log(`movies-api listening on ${HOST}:${PORT}`);
});
