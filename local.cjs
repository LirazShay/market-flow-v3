"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {randomBytes, timingSafeEqual} = require("node:crypto");
const {createLab, ranges} = require("./lab.cjs");
const {demoBatches, fromExperiment005Cycle, readRecording, DEFAULTS} = require("./engine.js");

const LEUMI = "https://hb2.bankleumi.co.il";
const PORT = 18765;
const WebSocketServer=require("./vendor/ws.cjs");
const {recordedBatches,recordings,replay:evaluate}=require("./research.cjs");
const {createAdvisor}=require("./advisor.cjs");
const {createSimulator}=require("./simulator.cjs");
const {collector,dashboard,simulator,styles}=require("./assets.cjs");
const protocol = "2025-11-25";
const str = {type:"string"};
const object = (properties = {}, required = []) => ({type:"object",properties,required,additionalProperties:false});
const parameters = object(Object.fromEntries(Object.entries(ranges).map(([k,[minimum,maximum]]) =>
  [k,{type:(k.endsWith("Ms") || k==="minUpSteps" || maximum===1) ? "integer" : "number",minimum,maximum}])));
const tools = [
  ["market_status","Read feed health, the active paper account, recent trades and profile changes.", object(), true],
  ["market_leaders","Inspect ranked quotes and explanations for one profile.",object({id:str,limit:{type:"integer",minimum:1,maximum:100},offset:{type:"integer",minimum:0},query:str}),true],
  ["compare_profiles","Compare paper accounts after fees. Each new profile has a control starting on its first future tick.",object(),true],
  ["create_profile","Start testing a new ranking hypothesis on future quotes. Weights must sum to one.",object({id:str,base:str,parameters,reason:str},["id","base","parameters","reason"]),false],
  ["list_recordings","List earlier local session recordings for replay.",object(),true],
  ["research_replay","Evaluate one frozen profile against balanced on a chosen chronological slice of a previous recording.",object({recording:str,id:str,start:{type:"integer",minimum:1},count:{type:"integer",minimum:2,maximum:5000}},["recording","id","start","count"]),true],
  ["profile_schema","Available numeric profile settings, their valid ranges and defaults, and common portfolio assumptions.",object(),true],
  ["trade_log","Recent signals and outcomes in the active account or one shadow profile.",object({id:str}),true],
  ["quote_history","Latest 180 samples for a security, with receipt times.",object({securityId:str},["securityId"]),true],
  ["archive_profile","Finish an inactive challenger and release a research slot. Its final comparison is recorded.",object({id:str,reason:str},["id","reason"]),false],
  ["feed_control","Pause or resume collection and paper evaluation.",object({paused:{type:"boolean"}},["paused"]),false],
  ["activate_profile","Use this ranking for future entries in the running paper account. Existing trades keep their original attribution.",object({id:str,reason:str},["id","reason"]),false]
].map(([name,description,inputSchema,readOnlyHint]) => ({name,description,inputSchema,annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}}));

function sameSecret(given, expected) {
  return typeof given === "string" && given.length === expected.length &&
    Buffer.byteLength(given) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
function createService({demo = false, source = demo ? "demo" : "leumi", dir=null, current=null, rotateRecord=null, profileStore=null, model=null, writeRecord = () => {}, token = randomBytes(20).toString("hex")} = {}) {
  let lab = createLab();
  const sim=createSimulator();
  const advisor=createAdvisor(model);
  if(profileStore && fs.existsSync(profileStore)){
    const saved=JSON.parse(fs.readFileSync(profileStore,"utf8"));
    for(const definition of saved.profiles)lab.propose(definition);
    lab.activate({id:saved.selected,reason:"הפרופיל נשמר מההרצה הקודמת"});
  }
  function saveProfiles(){
    if(!profileStore)return;
    const temp=profileStore+"."+process.pid+".tmp";
    fs.writeFileSync(temp,JSON.stringify(lab.definitions()),{mode:0o600});fs.renameSync(temp,profileStore);
  }
  let sourceLocked=source!=="leumi", evaluating=false;
  let received = null, peer = null, paused = false, feedError = null;
  function status() {return {...lab.status(),source,sourceLocked,advisor:advisor.status(),lastReceivedAt:received,connected:!!peer,paused,feedError};}
  function ingest(batch) {
    if(paused)return;
    lab.ingest(batch);
    writeRecord({type:"quotes",batch});
    received = Date.now();
    const state=lab.status();
    if (state.count%60===0){
      const profiles=lab.comparison();writeRecord({type:"sample-summary",status:status(),profiles});
      void advisor.review(state.count,profiles,state.selected,args=>toolCall("create_profile",args));
    }
  }
  async function toolCall(name,args) {
    const spec = tools.find(t => t.name === name);
    if (!spec || !args || Array.isArray(args) || typeof args !== "object" ||
        Object.keys(args).some(k=>!Object.hasOwn(spec.inputSchema.properties,k)) ||
        spec.inputSchema.required.some(k=>!Object.hasOwn(args,k))) throw Error("Invalid tool or arguments");
    if (name === "market_status") return status();
    if (name === "market_leaders") return {rows:lab.leaders(args.id,args.limit,args.offset,args.query)};
    if (name === "compare_profiles") return {source,profiles:lab.comparison()};
    if(name==="list_recordings")return {recordings:recordings(dir,current)};
    if(name==="research_replay"){
      if(evaluating)throw Error("Another replay is running");evaluating=true;
      try{return await evaluate({dir,current,...args,profiles:lab.comparison()});}finally{evaluating=false;}
    }
    if(name==="trade_log")return {events:lab.journal(args.id)};
    if(name==="quote_history")return {samples:lab.samples(args.securityId)};
    if(name==="profile_schema")return {defaults:DEFAULTS,ranges,pricing:"LAST",common:{budgetNis:DEFAULTS.budgetNis,feeRate:DEFAULTS.feeRate,minFeeNis:DEFAULTS.minFeeNis}};
    if(name==="feed_control"){
      if(typeof args.paused!=="boolean")throw Error("paused must be boolean");
      paused=args.paused;if(peer)peer.send(JSON.stringify({type:"control",paused}));
      writeRecord({type:"feed_control",paused,at:Date.now()});return {paused};
    }
    const change = name==="archive_profile" ? lab.archive(args) : name === "create_profile" ? lab.propose(args) : lab.activate(args);
    saveProfiles();writeRecord({type:name,args,change,at:Date.now()});
    return change;
  }
  async function rpc(msg) {
    const id = msg?.id ?? null;
    const error = (code,message) => ({jsonrpc:"2.0",id,error:{code,message}});
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600,"Invalid Request");
    if (msg.id === undefined) return null;
    let result;
    switch (msg.method) {
      case "initialize": result={protocolVersion: ["2025-03-26","2025-06-18",protocol].includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : protocol,
        capabilities:{tools:{listChanged:false}},serverInfo:{name:"market-flow-v3",version:"3.1.0"},instructions:"Read profile_schema, compare_profiles and market_status. Record a hypothesis with create_profile and evaluate on new samples next to its paired reference. Use research_replay on chronological windows of separate sessions. Compare net P&L, drawdown, target/timeout/stop counts and coverage before activate_profile. LAST fills are hypothetical."};break;
      case "ping": result={};break;
      case "tools/list": result={tools};break;
      case "tools/call":
        try {const data=await toolCall(msg.params?.name,msg.params?.arguments??{});
          result={content:[{type:"text",text:JSON.stringify(data)}]};}
        catch(e){result={isError:true,content:[{type:"text",text:e.message}]};}break;
      default:return error(-32601,"Method not found");
    }
    return {jsonrpc:"2.0",id,result};
  }
  const server=http.createServer(async(req,res)=>{
    const send=(code,data,kind="application/json")=>{res.writeHead(code,{"Content-Type":kind+"; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(data==null?"":kind==="text/html"?data:JSON.stringify(data));};
    const host="127.0.0.1:"+server.address().port, origin=req.headers.origin, url=req.url;
    if (req.headers.host!==host) return send(403,{error:"Use the loopback address"});
    if(origin && origin!=="http://"+host) return send(403,{error:"Unexpected origin"});
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    const address=new URL(url,"http://"+host);
    if(req.method==="GET" && url==="/simulator")return send(200,simulator,"text/html");
    if(req.method==="GET" && url==="/style.css"){res.writeHead(200,{"Content-Type":"text/css; charset=utf-8"});return res.end(styles);}
    if(req.method==="GET" && url==="/sim-state")return send(200,{...sim.state(),connected:source==="simulator"&&!!peer,received:source==="simulator"?lab.status().count:0});
    if(req.method==="GET" && address.pathname.startsWith("/lti/")){const result=sim.api(address);return send(result?200:404,result);}
    if(req.method==="GET" && (url==="/collector" || url==="/sim-feed.js")){
      if(req.headers["sec-fetch-site"]==="cross-site")return send(403);
      res.writeHead(200,{"Content-Type":(url==="/collector"?"text/plain":"application/javascript")+"; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      return res.end(collector.replaceAll("__MARKET_FLOW_PAIR_KEY__",token));
    }
    if (req.method==="GET" && url==="/") return send(200,dashboard,"text/html");
    if (req.method==="GET" && url==="/status") return send(200,{...status(),profiles:lab.comparison()});
    if (url!=="/mcp" && url!=="/sim-settings") return send(404,{error:"Unknown route"});
    if (req.method!=="POST") {res.setHeader("Allow","POST");return send(405);}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]??"")) return send(415);
    let bytes=0;const chunks=[];
    try {
      for await(const chunk of req){bytes+=chunk.length;if(bytes>1024*1024)return send(413);chunks.push(chunk);}
      let body;
      try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return send(400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}});}
      if(url==="/sim-settings"){
        if(peer && source==="simulator")return send(409,{error:"עצור שידור לפני שינוי תרחיש"});
        const next=sim.set(body);
        if(source==="simulator" && lab.status().count){
          writeRecord({type:"end-scenario",status:status(),profiles:lab.comparison()});
          const previous=lab.definitions();lab=createLab();
          for(const definition of previous.profiles)lab.propose(definition);
          lab.activate({id:previous.selected,reason:"תחילת תרחיש חדש"});
          received=null;paused=false;feedError=null;
          if(rotateRecord)current=rotateRecord();
        }
        writeRecord({type:"simulator-settings",config:next.config,at:Date.now()});
        return send(200,next);
      }
      const reply=await rpc(body);return send(reply?200:202,reply);
    } catch(e){return send(400,{error:e.message});}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
  server.on("upgrade",(req,socket,head)=>{
    const host="127.0.0.1:"+server.address().port;
    const incoming=req.headers.origin===LEUMI?"leumi":req.headers.origin==="http://"+host?"simulator":null;
    if(!incoming || (sourceLocked && incoming!==source) || req.url!=="/feed" || req.headers.host!==host){
      return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
    wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,incoming));
  });
  wss.on("connection",(ws,incoming)=>{
    const timer=setTimeout(()=>ws.close(1008,"pairing timeout"),5000);
    let seq=0;
    ws.on("error",()=>{});
    ws.on("close",()=>{clearTimeout(timer);if(peer===ws)peer=null;});
    ws.on("message",(data,binary)=>{
      try {
        if(binary)throw Error("Expected JSON text");
        const msg=JSON.parse(data);
        if(peer!==ws){
          if(peer || (sourceLocked && source!==incoming) || msg.type!=="pair" || !sameSecret(msg.key,token))return ws.close(1008,"pairing refused");
          peer=ws;source=incoming;sourceLocked=true;clearTimeout(timer);feedError=null;writeRecord({type:"source",source,at:Date.now()});
          return ws.send(JSON.stringify({type:"ready",paused}));
        }
        if(msg.type==="source-error"){feedError=String(msg.error).slice(0,150);return;}
        if(msg.type!=="quotes" || msg.seq!==seq+1 || !Number.isFinite(msg.timeOrigin) || !Array.isArray(msg.cycle?.samples) || msg.cycle.samples.length>1000)
          throw Error("Invalid feed sequence or quote payload");
        if(!paused){
          const names=new Map(msg.cycle.samples.map(s=>[String(s.securityId),String(s.name??s.securityId).slice(0,120)]));
          const batch=fromExperiment005Cycle(msg.cycle,names);
          batch.timeMs+=msg.timeOrigin;
          for(const q of batch.quotes) if(q.observedMs!==null)q.observedMs+=msg.timeOrigin;
          ingest(batch);
        }
        seq=msg.seq;ws.send(JSON.stringify({type:"ack",seq}));
      }catch(e){feedError=e.message;ws.send(JSON.stringify({type:"error",message:feedError}));ws.close(1008,"invalid feed");}
    });
  });
  return {server,token,get lab(){return lab;},ingest,status,disconnect:()=>{for(const client of wss.clients)client.terminate();wss.close();}};
}

function startLocal(args = process.argv.slice(2)) {
  const replay=args.length===2 && args[0]==="--replay";
  if(!replay && !(args.length===0 || args.length===1 && ["--demo","--sim"].includes(args[0])))throw Error("Usage: node market-flow-v3.js [--sim | --demo | --replay FILE]");
  const demo=args.includes("--demo"), source=replay?"replay":demo?"demo":args.includes("--sim")?"simulator":"leumi",dir=path.resolve("market-flow-runs");
  fs.mkdirSync(dir,{recursive:true});
  const newFile=()=>path.join(dir,new Date().toISOString().replace(/:/g,"-")+"-"+randomBytes(3).toString("hex")+".jsonl");
  let file=newFile();
  const writeRecord=data=>fs.appendFileSync(file,JSON.stringify(data)+"\n",{mode:0o600});
  let feed;
  if(replay){
    const filename=path.resolve(args[1]);fs.accessSync(filename,fs.constants.R_OK);
    if(filename.endsWith(".jsonl"))feed=recordedBatches(filename);
    else {
      if(fs.statSync(filename).size>64*1024*1024)throw Error("Use JSONL for recordings over 64 MB");
      feed=readRecording(JSON.parse(fs.readFileSync(filename,"utf8")));
    }
  }
  const service=createService({demo,source,dir,current:path.basename(file),rotateRecord:()=>{file=newFile();writeRecord({type:"start",source:"simulator",at:Date.now()});return path.basename(file);},profileStore:path.join(dir,"profiles.json"),model:process.env.MARKETFLOW_OLLAMA_MODEL,writeRecord});
  let timer;
  service.server.on("error",err=>{console.error(err.message);process.exitCode=1;clearInterval(timer);});
  service.server.listen(PORT,"127.0.0.1",()=>{
    console.log("Dashboard: http://127.0.0.1:"+PORT+"\nMCP: http://127.0.0.1:"+PORT+"/mcp\nSession: "+file);
    writeRecord({type:"start",source,at:Date.now()});
    if(demo || replay){
      const it=feed??demoBatches().values();let busy=false;
      const tick=async()=>{if(busy||service.status().paused)return;busy=true;
        try{const {done,value}=await it.next();if(done){clearInterval(timer);writeRecord({type:"replay-end",profiles:service.lab.comparison()});}
          else service.ingest(value);}
        catch(e){clearInterval(timer);console.error(e.message);}finally{busy=false;}};
      timer=setInterval(tick,1000);void tick();
    }else console.log("Simulator: http://127.0.0.1:"+PORT+"/simulator\nCollector pairing key: "+service.token);
  });
  function close(){service.disconnect();clearInterval(timer);writeRecord({type:"stop",status:service.status(),profiles:service.lab.comparison()});service.server.close();}
  process.once("SIGINT",close);process.once("SIGTERM",close);
}
module.exports={createService,startLocal};
if(require.main===module)startLocal();
