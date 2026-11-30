const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const {createLab} = require("./lab.cjs");
const {createService} = require("./local.cjs");
const {demoBatches} = require("./engine.js");
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

test("a newly proposed candidate and its frozen control start on the next sample", () => {
  const lab=createLab(), feed=demoBatches();
  feed.slice(0,10).forEach(q=>lab.ingest(q));
  lab.propose({id:"challenger",base:"active",parameters:{minRiseBps:16},reason:"Try a higher floor"});
  const get=()=>lab.comparison().find(p=>p.id==="challenger");
  assert.equal(get().result.count,0);
  assert.equal(get().referenceId,"balanced");
  assert.equal(get().reference.count,0);
  feed.slice(10,20).forEach(q=>lab.ingest(q));
  const {startMs,result,reference,forwardDeltaNis}=get();
  assert.equal(startMs,10000);
  assert.equal(result.count,10);assert.equal(reference.count,10);
  assert.equal(forwardDeltaNis,result.netNis-reference.netNis);
  lab.activate({id:"active",reason:"Observe the more responsive profile"});
  assert.equal(get().referenceId,"balanced");
  assert.throws(()=>lab.propose({id:"challenger",base:"active",parameters:{minRiseBps:5},reason:"same name"}));
  assert.throws(()=>lab.propose({id:"invalid",base:"active",parameters:{budgetNis:20},reason:"bad"}));
  assert.throws(()=>lab.propose({id:"invalid",base:"active",parameters:{lastWeight:0.9},reason:"bad weights"}));
});

test("activation preserves capital and attributes closing trades to their entry profile", () => {
  const lab=createLab(), feed=demoBatches();
  feed.slice(0,5).forEach(q=>lab.ingest(q));
  const before=lab.status();
  assert.ok(before.account.position);
  lab.activate({id:"patient",reason:"Switch while holding"});
  const after=lab.status();
  assert.deepEqual(after.account,before.account);assert.equal(after.activeEntryProfile,"balanced");
  feed.slice(5).forEach(q=>lab.ingest(q));
  assert.equal(lab.status().trades.find(t=>t.type==="sell-filled").profile,"balanced");
  assert.ok(lab.status().trades.some(t=>t.type==="buy-filled"&&t.profile==="patient"));
  assert.ok(lab.status().account.drawdownNis>0);
  const count=lab.status().count;
  assert.throws(()=>lab.ingest({timeMs:200000,quotes:[{id:"a"},{id:"a"}]}));
  assert.equal(lab.status().count,count);
});

async function local(t, opts) {
  const service=createService(opts);
  await new Promise(resolve=>service.server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{service.disconnect();return new Promise(resolve=>service.server.close(resolve));});
  const url="http://127.0.0.1:"+service.server.address().port;
  const post=(route,data,extra={})=>fetch(url+route,{method:"POST",headers:{"Content-Type":"application/json",...extra},body:JSON.stringify(data)});
  return {service,url,post};
}

test("HTTP MCP handshake, discovery, live commands, readout and collection isolation", async t => {
  const {service,post,url}=await local(t);
  const request=(method,params)=>({jsonrpc:"2.0",id:1,method,params});
  const rpc=async(method,params)=>(await (await post("/mcp",request(method,params))).json()).result;
  const call=async(name,args={})=>JSON.parse((await rpc("tools/call",{name,arguments:args})).content[0].text);
  assert.match(await (await fetch(url)).text(),/מעבדת פרופילי דירוג/);
  assert.equal((await rpc("initialize",{protocolVersion:"2025-11-25"})).protocolVersion,"2025-11-25");
  assert.equal((await post("/mcp",{jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
  const toolNames=(await rpc("tools/list")).tools.map(t=>t.name);
  for(const name of ["market_status","profile_schema","quote_history","create_profile","archive_profile","research_replay","feed_control","activate_profile"])assert.ok(toolNames.includes(name));
  assert.equal((await post("/mcp",request("tools/list"),{Origin:"https://example.org"})).status,403);
  assert.equal((await fetch(url+"/sim-feed.js")).status,200);
  service.ingest(demoBatches()[0]);
  assert.equal((await call("market_status")).count,1);
  assert.equal((await call("market_leaders",{limit:1})).rows.length,1);
  assert.equal((await call("create_profile",{id:"trial",base:"balanced",parameters:{lookbackMs:15000},reason:"longer window"})).afterBatch,1);
  await call("activate_profile",{id:"trial",reason:"new signals"});
  assert.equal((await call("market_status")).selected,"trial");
  const snapshot=await call("compare_profiles");
  assert.equal(snapshot.profiles.find(p=>p.id==="trial").result.count,0);
  assert.equal((await rpc("tools/call",{name:"activate_profile",arguments:{id:"absent",reason:"test"}})).isError,true);
});

const {createSimulator}=require("./simulator.cjs");
const {recordings,replay}=require("./research.cjs");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");

test("configured simulator API returns deterministic grouped quotes and multiple distinct scenarios",()=>{
  let now=1000;const sim=createSimulator(()=>now);
  const run=scenario=>{
    sim.set({stocks:6,scenario,volatilityBps:0,trendBps:10,spreadBps:5,seed:77});
    const start=sim.state().quotes;now+=5000;
    return [start,sim.state().quotes];
  };
  const rising=run("rise"),falling=run("fall");
  assert.ok(rising[1].every((q,i)=>q.LastKnownRate>rising[0][i].LastKnownRate));
  assert.ok(falling[1].every((q,i)=>q.LastKnownRate<falling[0][i].LastKnownRate));
  assert.deepEqual(run("rise"),rising);
  const at=p=>sim.api(new URL(p,"http://127.0.0.1"));
  assert.equal(at("/lti/lti-app/api/MarketFast/MapHeat2?pageCount=1").data.MapHeat.recordCount,6);
  assert.equal(at("/lti/lti-app/api/SecuritiesFast/GetSecuritiesData?securityIds=900005,900001").data.SecuritiesData.Table.Security.length,2);
  assert.throws(()=>sim.set({stocks:-1}));
});

test("historical replay reads only the selected chronological slice with a matched control", async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mf-replay-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const recording="2026-01-01-demo.jsonl",feed=demoBatches();
  fs.writeFileSync(path.join(dir,recording),feed.map(batch=>JSON.stringify({type:"quotes",batch})).join("\n"));
  assert.deepEqual(recordings(dir,null),[recording]);assert.deepEqual(recordings(dir,recording),[]);
  const result=await replay({dir,recording,id:"balanced",start:11,count:40,profiles:createLab().comparison()});
  assert.equal(result.firstMs,10000);assert.equal(result.lastMs,49000);
  assert.equal(result.samples,40);assert.equal(result.deltaNis,0);
});

test("collector uses the simulator API and real WebSocket, then the MCP sees ranked stocks and a simulated LAST sale",async t=>{
  const {service,url,post}=await local(t);
  const config=await post("/sim-settings",{scenario:"rise",stocks:10,seed:12,trendBps:25,volatilityBps:0});
  assert.equal(config.status,200);
  const html=await (await fetch(url+"/simulator")).text();assert.match(html,/התחל שידור/);
  const script=await (await fetch(url+"/sim-feed.js")).text();
  const Native=globalThis.WebSocket, requests=[];
  const context=vm.createContext({location:new URL(url+"/simulator"),performance,console:{info(){}},setTimeout,clearTimeout,AbortController,
    WebSocket:class extends Native{constructor(address){super(address,{headers:{origin:url}});}},
    fetch:async(address,opts)=>{requests.push(address);return fetch(new URL(address,url),opts);}});
  vm.runInContext(script,context);
  t.after(()=>context.MarketFlowFeed.stop());
  const until=async(fn,ms=6500)=>{const deadline=Date.now()+ms;while(!fn()&&Date.now()<deadline)await wait(30);assert.ok(fn(),JSON.stringify(service.status()));};
  await until(()=>service.status().account.closed>=1);
  assert.ok(requests.some(r=>r.includes("MapHeat2")));assert.ok(requests.some(r=>r.includes("GetSecuritiesData")));
  assert.equal(service.status().source,"simulator");assert.equal(service.lab.leaders("balanced",20).length,10);
  assert.ok(service.status().trades.some(e=>e.type==="sell-filled"&&e.reason==="target"));
  assert.equal((await post("/sim-settings",{stocks:3})).status,409);
  const cmd=paused=>post("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"feed_control",arguments:{paused}}});
  await cmd(true);const previous=service.status().count;await wait(1100);assert.equal(service.status().count,previous);
  await cmd(false);await until(()=>service.status().count>previous,2200);
  context.MarketFlowFeed.stop();await until(()=>!service.status().connected,1000);
});

test("advisor accepts a valid local-model proposal, skips empty responses and reports invalid output",async()=>{
  const {createAdvisor}=require("./advisor.cjs");
  const lab=createLab();
  let output="{}",calls=0;
  const advisor=createAdvisor("local-model",async(url,opts)=>{
    assert.equal(url,"http://127.0.0.1:11434/api/chat");
    assert.equal(JSON.parse(opts.body).model,"local-model");calls++;
    return {ok:true,json:async()=>({message:{content:output}})};
  });
  const run=count=>advisor.review(count,lab.comparison(),"balanced",args=>lab.propose(args));
  await run(1);assert.equal(calls,0);await run(60);assert.equal(calls,1);
  output=JSON.stringify({base:"balanced",parameters:{holdMs:150000},reason:"Test an earlier deadline"});
  await run(120);assert.equal(lab.comparison().find(p=>p.id==="ai-120").parameters.holdMs,150000);
  assert.equal(lab.status().selected,"balanced");
  output="bad";await run(180);assert.match(advisor.status().lastMessage,/לא התקבלה/);
});

test("WebSocket rejects wrong origin or pairing key and keeps simulator and Leumi data apart",async t=>{
  const {service,url}=await local(t);
  const open=(origin,key)=>new Promise((resolve,reject)=>{
    const socket=new WebSocket(url.replace("http:","ws:")+"/feed",{headers:{Origin:origin}});
    const timer=setTimeout(()=>reject(Error("websocket timeout")),1300);
    const finish=value=>{clearTimeout(timer);resolve(value);};
    socket.onopen=()=>socket.send(JSON.stringify({type:"pair",key}));
    socket.onmessage=e=>finish({socket,msg:JSON.parse(e.data)});
    socket.onerror=()=>finish({rejected:true});
    socket.onclose=e=>finish({closed:e.code});
  });
  assert.ok((await open("https://example.org","wrong")).rejected);
  assert.equal((await open(url,"wrong")).closed,1008);
  const valid=await open("https://hb2.bankleumi.co.il",service.token);
  assert.equal(valid.msg.type,"ready");assert.equal(service.status().source,"leumi");
  valid.socket.close();
  assert.ok((await open(url,service.token)).rejected);
});

test("profile definitions persist while a new session starts each account at the stated budget",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mf-profiles-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const profileStore=path.join(dir,"profiles.json");
  const {post}=await local(t,{profileStore});
  const call=(name,args)=>post("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}});
  await call("create_profile",{base:"active",id:"trial",reason:"Test different exit rule",parameters:{targetNis:2,holdMs:120000}});
  await call("activate_profile",{id:"trial",reason:"Use for next entries"});
  const resumed=await local(t,{profileStore});
  assert.equal(resumed.service.status().selected,"trial");
  assert.equal(resumed.service.status().account.cashNis,5000);
  assert.equal(resumed.service.lab.comparison().find(p=>p.id==="trial").parameters.targetNis,2);
});
