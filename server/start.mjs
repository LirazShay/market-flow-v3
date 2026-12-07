import { createLocalServer } from "./local-server.mjs";
const app=createLocalServer();
try{
  await app.listen();
  console.info("MarketFlow listening at http://127.0.0.1:8765 — storage NOT configured");
}catch(error){console.error("Startup failed:",error.message);process.exitCode=1;}
