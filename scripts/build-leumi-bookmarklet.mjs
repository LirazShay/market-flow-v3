import {readFile,writeFile} from "node:fs/promises";
import {BOOKMARKLET_MODULES,buildLeumiBookmarklet} from "../browser/bookmarklet-build.mjs";
const sources=await Promise.all(BOOKMARKLET_MODULES.map(name=>readFile(new URL("../browser/"+name,import.meta.url),"utf8")));
await writeFile(new URL("../browser/leumi-bookmarklet.txt",import.meta.url),buildLeumiBookmarklet(sources)+"\n","utf8");
console.log("Generated browser/leumi-bookmarklet.txt");
