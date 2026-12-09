import http from "node:http";
import { readFile } from "node:fs/promises";
import { WebSocketServer } from "ws";
import { marketFields, handleBatch } from "./protocol.mjs";
import {createIngressConfig,allowConfiguredUpgrade} from "./ingress-config.mjs";
import { parsePage } from "./dashboard-core.mjs";
import {createIngressGate} from "./ingress-gate.mjs";
import {createIngressMetrics} from "./ingress-metrics.mjs";

const HOST = "127.0.0.1", PORT = 8765, MAX_BYTES = 4 * 1024 * 1024;
const staticFiles = new Set(["contract.mjs","collector.mjs","synthetic-source.mjs","websocket-sender.mjs","synthetic-client.mjs"]);

export function createLocalServer({persist=null, dashboard=null, onEvent=event=>console.info("[MarketFlow]",event),ingressConfig={}}={}) {
  const config=createIngressConfig(ingressConfig),INGRESS_SOURCE=config.sourceKind;
  let lastError=null, readBusy=false, closing=false, closePromise;
  const gate=createIngressGate(), ingress=createIngressMetrics();
  const connected=()=>[...wss.clients].filter(ws=>ws.readyState===1).length;
  const emit = event => {
    if(["ingest-error","socket-error","rejected"].includes(event.type))lastError={at:new Date().toISOString(),type:event.type,code:event.code??null,reason:event.reason??null};
    try { onEvent(event); } catch {}
  };
  const server = http.createServer(async (req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    if(req.headers.host!==HOST+":"+PORT){res.writeHead(403).end();return;}
    if(closing){res.writeHead(503).end("Server closing");return;}
    if(req.method!=="GET"){res.writeHead(405).end();return;}
    if(req.url==="/health"){
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({service:"market-flow-v3",sourceKind:INGRESS_SOURCE,storageConfigured:typeof persist==="function",connected:connected()}));
      return;
    }

    let url;
    try{url=new URL(req.url,"http://127.0.0.1:8765");}catch{res.writeHead(400).end();return;}
    if(url.pathname==="/api/dashboard"){
      let page;
      try{if(!url.searchParams.has("sourceKind"))url.searchParams.set("sourceKind",INGRESS_SOURCE);page=parsePage(url.searchParams);}catch{res.writeHead(400).end("Invalid pagination");return;}
      if(!dashboard){res.writeHead(503).end("Storage unavailable");return;}
      if(readBusy){res.writeHead(429).end("Dashboard read in progress");return;}
      readBusy=true;
      try{
        const result=await dashboard(page);
        res.setHeader("Content-Type","application/json; charset=utf-8");
        const selected=page.sourceKind??INGRESS_SOURCE, active=selected===INGRESS_SOURCE;
        res.end(JSON.stringify({...result,sourceKind:selected,ingressSourceKind:INGRESS_SOURCE,connected:active?connected():0,lastError:active?lastError:null,ingress:active?ingress.snapshot():null,readAt:new Date().toISOString()}));
      }catch{res.writeHead(503).end("Database read failed");}
      finally{readBusy=false;}
      return;
    }
    const uiFiles={"/":["index.html","text/html"],"/dashboard.css":["dashboard.css","text/css"],"/dashboard.mjs":["dashboard.mjs","text/javascript"],"/display.mjs":["display.mjs","text/javascript"],"/refresh-controller.mjs":["refresh-controller.mjs","text/javascript"]};
    if(Object.hasOwn(uiFiles,req.url)){
      const [file,mime]=uiFiles[req.url];
      try{
        const content=await readFile(new URL("../web/"+file,import.meta.url));
        res.setHeader("Content-Type",mime+"; charset=utf-8");
        res.setHeader("Content-Security-Policy","default-src 'self'; connect-src 'self' ws://127.0.0.1:8765; frame-ancestors 'none'; base-uri 'none'");
        res.end(content);
      }catch{res.writeHead(500).end();}
      return;
    }
    const name=req.url?.startsWith("/browser/")?req.url.slice(9):"";
    if(!staticFiles.has(name)){res.writeHead(404).end();return;}
    try{
      const content=await readFile(new URL("../browser/"+name,import.meta.url));
      res.setHeader("Content-Type","text/javascript; charset=utf-8");
      res.end(content);
    }catch{res.writeHead(500).end();}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:MAX_BYTES,perMessageDeflate:false,...(INGRESS_SOURCE==="leumi"?{handleProtocols:protocols=>protocols.has("marketflow-v1")?"marketflow-v1":false}:{})});
  server.on("upgrade",(req,socket,head)=>{
    if(closing||!allowConfiguredUpgrade({host:req.headers.host,origin:req.headers.origin,path:req.url,protocols:req.headers["sec-websocket-protocol"]},config)||req.socket.remoteAddress!==HOST||wss.clients.size>=1){
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");return;
    }
    wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws));
  });
  wss.on("connection",ws=>{
    let busy=false;
    emit({type:"connected"});
    ws.on("error",()=>emit({type:"socket-error"}));
    ws.on("close",()=>emit({type:"disconnected"}));
    ws.on("message",async (data,isBinary)=>{
      if(busy){emit({type:"ingest-error",code:1008,reason:"One outstanding batch only"});ws.close(1008,"One outstanding batch only");return;}
      if(isBinary){emit({type:"ingest-error",code:1003,reason:"Text JSON only"});ws.close(1003,"Text JSON only");return;}
      busy=true;
      const receivedAt=new Date().toISOString();
      try{
        const result=await gate.run(()=>handleBatch(data.toString("utf8"),{marketFields,sourceKind:INGRESS_SOURCE,persist,maxBytes:MAX_BYTES,receivedAt,onValidated:ingress.observe}));
        if(result.close){emit({type:"ingest-error",code:result.close,reason:result.reason});if(ws.readyState===1)ws.close(result.close,result.reason);}
        else {emit({type:result.reply.type,batchId:result.reply.batchId,code:result.reply.code});if(ws.readyState===1)ws.send(JSON.stringify(result.reply));}
      }catch{emit({type:"ingest-error",code:1011});if(ws.readyState===1)ws.close(1011,"Internal failure");}
      finally{busy=false;}
    });
  });
  return {
    server,wss,
    listen(){return new Promise((resolve,reject)=>{server.once("error",reject);server.listen(PORT,HOST,()=>{server.removeListener("error",reject);resolve(server.address());});});},
    close(){
      if(!closePromise){closing=true;const drain=gate.drain();for(const ws of wss.clients)ws.terminate();
        closePromise=Promise.all([drain,new Promise(resolve=>wss.close(resolve)),new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))]);}
      return closePromise;
    }
  };
}
