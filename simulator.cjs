"use strict";

const initial = Object.freeze({scenario:"rotating",stocks:8,seed:42,volatilityBps:2,trendBps:2.5,spreadBps:6,periodSec:70});
const limits={stocks:[1,180],seed:[1,10000000],volatilityBps:[0,100],trendBps:[0,100],spreadBps:[0.1,200],periodSec:[5,600]};
const scenarios=["rotating","rise","range","reversal","fall"];
function createSimulator(clock=Date.now){
  let config={...initial}, started=clock(), frozenAt=null, mid=[], step=0, randomState=0, quotes=[];
  const random=()=>{randomState=(Math.imul(1664525,randomState)+1013904223)>>>0;return randomState/4294967296;};
  const names=["אופק","שקד","תמר","אביב","סער","ארז","גל","מור"];
  function name(i){return "דמה · "+names[i%names.length]+" "+(i+1);}
  function refresh(move){
    const leader=Math.floor(step/config.periodSec)%config.stocks;
    const scale=config.trendBps/10000,noise=config.volatilityBps/10000;
    quotes=mid.map((price,i)=>{
      const phase=(step+i*11)%config.periodSec;
      const direction=config.scenario==="rise"?0.5+(i%4)/4:config.scenario==="fall"?-1:config.scenario==="range"?0:
        config.scenario==="reversal"?(phase<config.periodSec*0.6?1:-1.8):i===leader?1:-0.06;
      if(move)mid[i]=Math.min(1000000,Math.max(1,price*(1+direction*scale+(random()*2-1)*noise)));
      const ag=Math.round(mid[i]*100),half=Math.max(1,Math.round(ag*config.spreadBps/20000));
      return {Key:900000+i,LastKnownRate:ag,BuyLimit1:Math.max(1,ag-half),SellLimit1:ag+half,
        BuyVolume1:100+Math.floor(random()*4900),SellVolume1:100+Math.floor(random()*4900)};
    });
  }
  function reset(){started=clock();frozenAt=null;step=0;randomState=config.seed;
    mid=Array.from({length:config.stocks},(_,i)=>10+i*1.75);refresh(false);}
  function set(changes){
    if(!changes || typeof changes!=="object" || Array.isArray(changes))throw Error("Invalid simulator settings");
    for(const [k,v] of Object.entries(changes)){
      if(k==="scenario"){if(!scenarios.includes(v))throw Error("Unknown scenario");continue;}
      if(!Object.hasOwn(limits,k)||!Number.isFinite(v)||v<limits[k][0]||v>limits[k][1]||
          (["stocks","seed","periodSec"].includes(k)&&!Number.isInteger(v)))throw Error("Invalid simulator setting: "+k);
    }
    config={...config,...changes};reset();return state();
  }
  function tick(){
    if(frozenAt!==null)return;
    const due=Math.floor((clock()-started)/1000);
    // Skip idle wall time after the simulator was left closed for a long period.
    if(due-step>120)started=clock()-step*1000;
    else while(step<due){step++;refresh(true);}
  }
  function pause(value){if(value && frozenAt===null){tick();frozenAt=clock();}
    else if(!value && frozenAt!==null){started+=clock()-frozenAt;frozenAt=null;}}
  function state(){tick();return {config:{...config},step,paused:frozenAt!==null,
    quotes:quotes.map((r,i)=>({name:name(i),...r}))};}
  function api(url){
    tick();
    if(url.pathname==="/lti/lti-app/api/MarketFast/MapHeat2"){
      const size=Math.max(1,Number(url.searchParams.get("pageCount"))||1);
      return {data:{MapHeat:{recordCount:quotes.length,records:quotes.slice(0,size).map((r,i)=>({PaperId:r.Key,PaperName:name(i)}))}}};
    }
    if(url.pathname==="/lti/lti-app/api/SecuritiesFast/GetSecuritiesData"){
      const ids=new Set((url.searchParams.get("securityIds")??"").split(","));
      return {data:{SecuritiesData:{Table:{AsOfDate:new Date(started+step*1000).toISOString(),Security:quotes.filter(r=>ids.has(String(r.Key)))}}}};
    }
    return null;
  }
  reset();return {set,state,api,pause};
}
module.exports={createSimulator};
