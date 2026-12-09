import {startSyntheticClient} from "../browser/synthetic-client.mjs";
import {displayValue,marketColumns,requireSourceView} from "./display.mjs";
import {createRefreshController} from "./refresh-controller.mjs";
function mountDashboard({document,fetch,schedule=setInterval,startClient=startSyntheticClient,timeoutSignal=()=>AbortSignal.timeout(4000),eventTarget=typeof window==="undefined"?null:window,testMode=true}){
const $=id=>document.getElementById(id);
const put=(id,value)=>{$(id).textContent=value??"—";};
let selectedSource=testMode?"synthetic":"leumi",ingressSource=null,client=null,offset=0,readFailed=false,clientFailure=null,serverFailure=null,tableKey=null,tableFailed=false,viewRevision=0;
function errors(){
  const all=[readFailed?"קריאה ממסד הנתונים נכשלה; הערכים המוצגים עשויים להיות ישנים.":null,serverFailure].filter(Boolean);
  $("error").hidden=!all.length;put("error",all.join("\n"));
  if(testMode){$("collector-error").hidden=!clientFailure;put("collector-error",clientFailure);}
}
let leaveWarning=false;
function warnBeforeLeave(event){if((client?.state().pendingBatches??0)>0){event.preventDefault();event.returnValue="";}}
function controls(){
  if(!testMode)return;
  $("start").disabled=!!client||ingressSource!=="synthetic";$("count").disabled=$("start").disabled;
  $("stop").disabled=!client||!client.state().running;
  $("resume").disabled=!client||client.state().running||ingressSource!=="synthetic";
  const s=client?.state(),pending=(s?.pendingBatches??0)>0;
  if(s)put("queue","אצוות ללא אישור: "+s.pendingBatches+" | אצוות שאושרו: "+s.confirmedBatches+" | לא התקבלו לתור: "+s.droppedBatches);
  $("pending-warning").hidden=!pending;
  if(pending!==leaveWarning){
    if(pending)eventTarget?.addEventListener("beforeunload",warnBeforeLeave);
    else eventTarget?.removeEventListener("beforeunload",warnBeforeLeave);
    leaveWarning=pending;
  }
}
function onEvent(e){
  put("client-event",e.type+(e.code?" ("+e.code+")":"")+(e.reason?" — "+e.reason:"")+(e.message?" — "+e.message:""));
  if(["error","invalid-batch","overflow","rejected","disconnected","skipped","cancelled"].includes(e.type))clientFailure="אירוע משדר אחרון: "+e.type+" "+(e.reason??e.message??"");
  errors();controls();
}
if(testMode){
$("start").onclick=()=>{if(ingressSource!=="synthetic")return;const count=Number($("count").value);if(!Number.isInteger(count)||count<1||count>10000){clientFailure="יש להזין מספר שלם בין 1 ל־10000";errors();return;}try{clientFailure=null;client=startClient({count,onEvent});errors();controls();}catch{clientFailure="הפעלת משדר נכשלה";errors();}};
$("stop").onclick=()=>{client?.stop();controls();};
$("resume").onclick=()=>{if(ingressSource!=="synthetic")return;try{client?.resume();}catch{clientFailure="חידוש האיסוף נכשל";errors();}controls();};
}
function cell(tag,value){const node=document.createElement(tag);node.textContent=String(value??"—");return node;}
function renderMetrics(data,meta){
  ingressSource=data.ingressSourceKind;
  const active=data.ingressSourceKind===selectedSource;
  put("source-status",active?"מקור הקליטה המוגדר: "+sourceLabel(selectedSource):"תצוגת היסטוריה בלבד — מקור הקליטה המוגדר: "+sourceLabel(data.ingressSourceKind));
  put("connection",active?(data.connected?"מחובר":"מנותק"):"קליטה לא מופעלת");
  put("total",data.total);put("coverage",data.last?data.last.receivedCount+" / "+data.last.expectedCount:"—");
  put("receive-rate",data.receivedRate.toFixed(1));put("store-rate",data.storedRate.toFixed(1));
  put("interval",data.measurementIntervalMs===null?"—":data.measurementIntervalMs.toFixed(0));
  put("measured",data.measuredAt);put("received",data.receivedAt);put("stored",data.storedAt);
  put("ingress-rate",data.ingress?.rowsPerSecond?.toFixed(1));
  put("ingress-last",data.ingress?.last?.receivedAt);put("ingress-count",data.ingress?.last?data.ingress.last.receivedCount+" / "+data.ingress.last.expectedCount:"—");
  put("missing",data.last?(data.last.missingIds.join(", ")||"אין"):"—");
  put("read-status","קריאת מדדים מתוך DuckDB: "+data.readAt+(meta.offset?" (טבלת ההיסטוריה מוקפאת)":""));
  serverFailure=data.lastError?"שגיאת שרת אחרונה: "+data.lastError.type+" "+(data.lastError.code??"")+" "+(data.lastError.reason??"")+" "+data.lastError.at:null;
}
function renderRows(data){
  offset=data.offset;
  const key=JSON.stringify([selectedSource,data.offset,data.limit,data.rows]);
  if(key!==tableKey){
  const revision=++viewRevision;
  const cols=marketColumns(data.rows),head=document.createElement("tr");
  for(const key of ["נייר","שם","זמן מדידה","זמן קליטה","זמן שמירה","פרטים",...cols])head.append(cell("th",key));
  $("head").replaceChildren(head);
  const rows=data.rows.map(r=>{const tr=document.createElement("tr");for(const v of [r.securityId,r.securityNamePresent?(r.securityName??"null"):"חסר",r.measuredAt,r.receivedAt,r.storedAt])tr.append(cell("td",v));
    const td=document.createElement("td"),button=document.createElement("button");button.textContent="פרטים";button.onclick=()=>{if(revision!==viewRevision||r.sourceKind!==selectedSource)return;$("detail").hidden=false;$("detail").open=true;put("raw",JSON.stringify(r,null,2));};td.append(button);tr.append(td);
    for(const key of cols){const td=cell("td",displayValue(r.market,key));td.title=td.textContent;tr.append(td);}return tr;});
  $("body").replaceChildren(...rows);tableKey=key;
  }
  tableFailed=false;put("table-status","קריאת טבלה: "+data.readAt);
  put("page",data.rows.length?(offset+1)+"–"+(offset+data.rows.length)+" מתוך "+data.total+" בעת הקריאה":"אין רשומות בעמוד");
  nextDisabled=BigInt(offset+data.rows.length)>=BigInt(data.total)||data.rows.length===0;
}
const controller=createRefreshController({
  sourceKind:selectedSource,
  request:async({limit,offset,sourceKind})=>{
    const response=await fetch("/api/dashboard?limit="+limit+"&offset="+offset+"&sourceKind="+encodeURIComponent(sourceKind),{cache:"no-store",signal:timeoutSignal()});
    if(!response.ok)throw Error("HTTP "+response.status);
    return requireSourceView(await response.json(),sourceKind,{limit,offset});
  },
  onData:(data,meta)=>{if(meta.sourceKind!==selectedSource)return;renderMetrics(data,meta);if(meta.table)renderRows(data);readFailed=false;errors();controls();},
  onError:(error,meta)=>{if(meta.sourceKind!==selectedSource)return;readFailed=true;ingressSource=null;controls();put("read-status","קריאה נכשלה: "+String(error?.message??error));put("connection","לא ידוע");put("source-status","מצב מקור לא ידוע — הקריאה נכשלה");if(meta.table){tableFailed=true;put("table-status",tableKey===null?"טעינת העמוד נכשלה; אין נתונים מוצגים":"טעינת העמוד נכשלה; מוצג העמוד הקודם");}errors();},
  onBusy:busy=>{$("prev").disabled=busy||offset===0;$("next").disabled=busy||tableFailed||nextDisabled;}
});
let nextDisabled=true;
function sourceLabel(kind){return kind==="synthetic"?"סימולטור":kind==="leumi"?"לאומי":"לא ידוע";}
function clearSourceView(){
  viewRevision++;offset=0;tableKey=null;tableFailed=false;nextDisabled=true;readFailed=false;serverFailure=null;
  for(const id of ["connection","total","coverage","ingress-rate","receive-rate","store-rate","interval","measured","received","stored","ingress-last","ingress-count","missing","page"])put(id,null);
  $("head").replaceChildren();$("body").replaceChildren();$("detail").hidden=true;$("detail").open=false;put("raw","");
  $("prev").disabled=true;$("next").disabled=true;
  put("history-title","היסטוריית מדידות — "+sourceLabel(selectedSource));put("source-status","טוען מצב מקור");
  put("read-status","טוען מדדים למקור הנבחר");put("table-status","טוען היסטוריה למקור הנבחר");errors();
}
if(testMode)$("source-kind").onchange=()=>{
  const next=$("source-kind").value;if(next===selectedSource)return;
  if(next!=="synthetic"&&next!=="leumi"){$("source-kind").value=selectedSource;return;}
  selectedSource=next;clearSourceView();controller.selectSource(next,Number($("limit").value));
};
function navigate(target){controller.navigate(target,Number($("limit").value));}
$("latest").onclick=()=>navigate(0);
$("prev").onclick=()=>navigate(Math.max(0,offset-Number($("limit").value)));
$("next").onclick=()=>navigate(offset+Number($("limit").value));
$("reload").onclick=()=>navigate(controller.state().offset);
$("limit").onchange=()=>navigate(0);
void controller.refresh();schedule(controller.refresh,1000);
}
if(typeof document!=="undefined")mountDashboard({document,fetch,testMode:false});
export {mountDashboard};

