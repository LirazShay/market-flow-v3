import http from "node:http";
import { readFile } from "node:fs/promises";
import { WebSocketServer } from "ws";
import { marketFields, allowUpgrade, handleBatch } from "./protocol.mjs";

const HOST = "127.0.0.1", PORT = 8765, MAX_BYTES = 4 * 1024 * 1024;
const staticFiles = new Set(["collector.mjs","synthetic-source.mjs","websocket-sender.mjs","synthetic-client.mjs"]);

export function createLocalServer({persist=null, onEvent=event=>console.info("[MarketFlow]",event)}={}) {
  const emit = event => { try { onEvent(event); } catch {} };
  const server = http.createServer(async (req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    if(req.headers.host!==HOST+":"+PORT){res.writeHead(403).end();return;}
    if(req.method!=="GET"){res.writeHead(405).end();return;}
    if(req.url==="/"||req.url==="/health"){
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({service:"market-flow-v3",sourceKind:"synthetic",storageConfigured:typeof persist==="function",connected:wss.clients.size}));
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
  const wss=new WebSocketServer({noServer:true,maxPayload:MAX_BYTES,perMessageDeflate:false});
  server.on("upgrade",(req,socket,head)=>{
    if(!allowUpgrade({host:req.headers.host,origin:req.headers.origin,path:req.url})||req.socket.remoteAddress!==HOST||wss.clients.size>=1){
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
      if(busy){ws.close(1008,"One outstanding batch only");return;}
      if(isBinary){ws.close(1003,"Text JSON only");return;}
      busy=true;
      const receivedAt=new Date().toISOString();
      try{
        const result=await handleBatch(data.toString("utf8"),{marketFields,persist,maxBytes:MAX_BYTES,receivedAt});
        if(ws.readyState!==1)return;
        if(result.close){emit({type:"ingest-error",code:result.close,reason:result.reason});ws.close(result.close,result.reason);}
        else {ws.send(JSON.stringify(result.reply));emit({type:result.reply.type,batchId:result.reply.batchId});}
      }catch{emit({type:"ingest-error",code:1011});if(ws.readyState===1)ws.close(1011,"Internal failure");}
      finally{busy=false;}
    });
  });
  return {
    server,wss,
    listen(){return new Promise((resolve,reject)=>{server.once("error",reject);server.listen(PORT,HOST,()=>{server.removeListener("error",reject);resolve(server.address());});});},
    async close(){for(const ws of wss.clients)ws.terminate();await new Promise(resolve=>wss.close(resolve));await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  };
}
