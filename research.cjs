"use strict";
const fs=require("node:fs");
const path=require("node:path");
const readline=require("node:readline");
const {setImmediate:yieldLoop}=require("node:timers/promises");
const {account}=require("./lab.cjs");

async function* recordedBatches(file){
  const input=fs.createReadStream(file);
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{for await(const line of lines){if(!line.trim())continue;const row=JSON.parse(line);if(row.type==="quotes")yield row.batch;}}
  finally{lines.close();input.destroy();}
}
function recordings(dir,current){
  if(!dir||!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&/^\d{4}-[\w.-]+\.jsonl$/.test(e.name)&&e.name!==current).map(e=>e.name).sort().reverse();
}
async function replay({dir,current,recording,id,start,count,profiles}){
  if(!recordings(dir,current).includes(recording))throw Error("Choose a completed recording listed by list_recordings");
  if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<2||count>5000)throw Error("Invalid window: start >= 1, count 2–5000");
  const config=profiles.find(p=>p.id===id)?.parameters;
  if(!config)throw Error("Unknown profile");
  const candidate=account(config),control=account(profiles.find(p=>p.id==="balanced").parameters);
  let i=0,samples=0,firstMs=null,lastMs=null;
  for await(const batch of recordedBatches(path.join(dir,recording))){
    if(++i<start)continue;
    firstMs??=batch.timeMs;lastMs=batch.timeMs;candidate.ingest(batch);control.ingest(batch);samples++;
    if(samples===count)break;
    if(samples%16===0)await yieldLoop();
  }
  if(samples<2)throw Error("Fewer than two samples available in this window");
  const a=candidate.metrics(),b=control.metrics();
  return {recording,id,start,samples,firstMs,lastMs,parameters:config,candidate:a,control:b,
    deltaNis:a.netNis===null||b.netNis===null?null:a.netNis-b.netNis};
}
module.exports={recordedBatches,recordings,replay};
