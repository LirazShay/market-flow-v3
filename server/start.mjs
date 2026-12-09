import { createLocalServer } from "./local-server.mjs";
import { openDuckStore } from "./duck-store.mjs";
let store,app;
try{
  store=await openDuckStore(process.env.MARKETFLOW_DB_PATH||"data/market.duckdb",{allowedSources:["leumi"]});
  app=createLocalServer({persist:store.persist,dashboard:store.dashboard});
  await app.listen();
  console.info("MarketFlow listening at http://127.0.0.1:8765 — DuckDB configured; waiting for external data");
  let stopping=false;
  async function shutdown(){if(stopping)return;stopping=true;try{await app.close();}catch(error){console.error("Server shutdown failed:",error.message);process.exitCode=1;}finally{try{await store.close();}catch(error){console.error("Storage shutdown failed:",error.message);process.exitCode=1;}}}
  process.once("SIGINT",shutdown);process.once("SIGTERM",shutdown);
}catch(error){console.error("Startup failed:",error.message);if(store)await store.close();process.exitCode=1;}
