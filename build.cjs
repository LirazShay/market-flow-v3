const {readFileSync, writeFileSync} = require("node:fs");
const {join} = require("node:path");
const read = path => readFileSync(join(__dirname, path), "utf8");
function output(name,body){
  if(process.argv.includes("--check")) {
    if(read(name)!==body)throw Error("Rebuild "+name+" with node build.cjs");
  } else writeFileSync(join(__dirname,name),body);
}
const bridge="(function(module){\n"+["leumi/source-core.js","leumi/source-adapter.js","browser.js"].map(read).join("\n")+"\n})();\n";
output("leumi-feed.js",bridge);
const files=["engine.js","vendor/ws.cjs","lab.cjs","simulator.cjs","research.cjs","advisor.cjs","local.cjs"];
const entries=files.map(p=>JSON.stringify("./"+p)+":function(module,require){\n"+read(p)+"\n}");
const source="// Market Flow v3 · standalone local Node server. Run: node market-flow-v3.js\n"+
  "(function(){\nif(typeof require!=='function'||typeof module!=='object'){throw Error('Run with Node. Copy the Leumi collector from the local dashboard.');}\n"+
  "const files={"+entries.join(",\n")+"};\n"+
  "const cache=new Map();\nfunction load(id){\nif(id==='./assets.cjs')return {collector:"+JSON.stringify(bridge)+",dashboard:"+JSON.stringify(read("dashboard.html"))+",simulator:"+JSON.stringify(read("simulator.html"))+",styles:"+JSON.stringify(read("style.css"))+"};\n"+
  "if(!Object.hasOwn(files,id))return require(id);\nif(!cache.has(id)){const entry={exports:{}};cache.set(id,entry);files[id](entry,load);}\nreturn cache.get(id).exports;\n}\n"+
  "if(require.main===module)load('./local.cjs').startLocal();\n})();\n";
output("market-flow-v3.js",source);
