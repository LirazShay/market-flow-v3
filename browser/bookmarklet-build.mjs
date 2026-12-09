// Deterministic bundle from the repository's existing browser modules.
const BOOKMARKLET_MODULES=["contract.mjs","collector.mjs","websocket-sender.mjs","leumi-source.mjs","leumi-client.mjs","leumi-bookmarklet-entry.mjs"];
function buildLeumiBookmarklet(sources){
  if(!Array.isArray(sources)||sources.length!==BOOKMARKLET_MODULES.length||sources.some(s=>typeof s!=="string"||!s.trim()))throw Error("Missing bookmarklet module");
  const stripped=sources.map(s=>s.replace(/^import .*;\s*$/gm,"").replace(/^export \{.*\};\s*$/gm,"").replace(/^export /gm,""));
  const body="(()=>{\n"+stripped.join("\n")+"\nrunLeumiBookmarklet(window);\n})()";
  if(/^\s*(?:import|export)\s/m.test(body))throw Error("Unsupported module declaration");
  return "javascript:"+encodeURIComponent(body);
}
export {BOOKMARKLET_MODULES,buildLeumiBookmarklet};
