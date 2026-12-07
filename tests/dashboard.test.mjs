import {parsePage,mapDashboard} from '../server/dashboard-core.mjs';
import {displayValue,marketColumns} from '../web/display.mjs';
function testDashboard({parsePage,mapDashboard,displayValue,marketColumns,params}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  check(JSON.stringify(parsePage(params("")))==='{"limit":25,"offset":0}',"default pagination");
  check(parsePage(params("limit=100&offset=200")).offset===200,"bounded page");
  for(const q of ["limit=0","limit=101","offset=-1","offset=1.5","offset=9007199254740992","limit=1&limit=2","sql=select","offset=1e3"]){let threw=false;try{parsePage(params(q));}catch{threw=true;}check(threw,"reject "+q);}
  const empty=mapDashboard(["0",0,0,null,null,null],null,null,[],{limit:25,offset:0});
  check(empty.total==="0"&&empty.last===null&&empty.measurementIntervalMs===null&&empty.rows.length===0,"empty database no invented timestamps");
  const raw=["m","b","SYN-0001",null,false,"mTime","cTime","rTime","sTime","synthetic",'{"zero":0,"nil":null,"empty":"","SyntheticNew":9}','{"trade_time":"10:00"}',false,2,1,'["SYN-0002"]',"hash"];
  const data=mapDashboard(["9007199254740993",1.2,0.8,"m","r","s"],["b",1,2,false,'["SYN-0002"]',"c"],1000,[raw],{limit:25,offset:0});
  check(data.total==="9007199254740993"&&data.receivedRate===1.2&&data.storedRate===0.8,"precise count and separate rate metrics");
  check(data.last.complete===false&&data.last.missingIds[0]==="SYN-0002"&&data.measurementIntervalMs===1000,"partial batch and interval");
  check(data.rows[0].securityNamePresent===false&&data.rows[0].sourceTimes.trade_time==="10:00"&&data.rows[0].batchHash==="hash","full stored metadata");
  check(displayValue(data.rows[0].market,"zero")==="0"&&displayValue(data.rows[0].market,"nil")==="null"&&displayValue(data.rows[0].market,"empty")==='""'&&displayValue(data.rows[0].market,"missing")==="חסר","four distinct values");
  check(marketColumns([...data.rows,{market:{Other:1}}]).includes("Other")&&marketColumns(data.rows).includes("SyntheticNew"),"dynamic market columns");
  check(displayValue({x:"<img onerror=alert(1)>"},"x")===JSON.stringify("<img onerror=alert(1)>"),"literal display string for textContent");
  return checks;
}
const checks=testDashboard({parsePage,mapDashboard,displayValue,marketColumns,params:s=>new URLSearchParams(s)});
for(const label of checks)console.log('PASS',label);
