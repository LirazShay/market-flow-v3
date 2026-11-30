const fs=require("node:fs");
const path=require("node:path");
const read=name=>fs.readFileSync(path.join(__dirname,name),"utf8");
module.exports={collector:read("leumi-feed.js"),dashboard:read("dashboard.html"),simulator:read("simulator.html"),styles:read("style.css")};
