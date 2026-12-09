import {marketFields,denseArray,requireSourceSecurityId,requireUtc,validateRecord} from "./contract.mjs";

// Read-only market-data adapter. Use only a provider-approved HTTPS market-data
// origin that permits credential-free requests. Never use a banking session.
const universePath="/lti/lti-app/api/MarketFast/MapHeat2";
const detailPath="/lti/lti-app/api/SecuritiesFast/GetSecuritiesData";
const timeFields=["LastKnownRateDate","trade_time","LastDealTimeOnly"];
const allowedFields=new Set(marketFields);
const filters={indexIdArray:0,sectorIdAndTatSectorArray:"0;0",showOnlyDual:0,lowChngPrcDay:-999999999,highChngPrcDay:999999999,lowChngPrcStartYear:-999999999,highChngPrcStartYear:999999999,highLow52:0,lowDailyAverageVolume:-999999999,highDailyAverageVolume:999999999,lowDivYield:-999999999,highDivYield:999999999,lowMarketValue:-999999999999999,highMarketValue:999999999999999,esdRatingModeSelected:0,EsdRatingModeValueSelected:0,page:1,orderFieldName:"DailyNumDeals",order:"DESC",rt:true};
function cancelled(signal){if(signal?.aborted)throw Error("Market acquisition cancelled");}
function wait(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error("Market acquisition cancelled"));return;}
    const abort=()=>{clearTimeout(id);signal?.removeEventListener("abort",abort);reject(Error("Market acquisition cancelled"));};
    const id=setTimeout(()=>{signal?.removeEventListener("abort",abort);resolve();},ms);
    signal?.addEventListener("abort",abort,{once:true});
  });
}
function query(params){return Object.entries(params).map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(String(v))).join("&");}
function parseUniverse(body){
  const map=body?.data?.MapHeat;
  if(!map||!Number.isSafeInteger(map.recordCount)||map.recordCount<1||map.recordCount>10000)throw Error("Invalid market universe count");
  const records=denseArray(map.records);
  if(records.length<1||records.length>map.recordCount)throw Error("Invalid market universe coverage");
  const entries=new Map();
  for(const record of records){
    if(!Number.isSafeInteger(record?.PaperId)||record.PaperId<1)throw Error("Invalid universe ID");
    const id=requireSourceSecurityId(String(record.PaperId),"leumi");
    if(entries.has(id))throw Error("Duplicate universe ID");
    const name=record.PaperName;
    if(name!==undefined&&name!==null&&(typeof name!=="string"||name.length>256||/[\u0000-\u001f\u007f-\u009f]/.test(name)))throw Error("Invalid universe name");
    entries.set(id,name);
  }
  return {count:map.recordCount,entries};
}
function parseDetails(body,expected,measuredAt,names){
  requireUtc(measuredAt);
  const records=denseArray(body?.data?.SecuritiesData?.Table?.Security);
  const seen=new Set(),out=[];
  for(const raw of records){
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid market record");
    const id=requireSourceSecurityId(raw.Key,"leumi");
    if(!expected.has(id)||seen.has(id))throw Error("Unexpected or duplicate detail ID");
    seen.add(id);
    const market={},sourceTimes={};
    for(const key of Object.keys(raw)){
      if(!allowedFields.has(key))throw Error("Unexpected detail field");
      market[key]=raw[key];
      if(timeFields.includes(key))sourceTimes[key]=raw[key];
    }
    const record={securityId:id,measuredAt,market,sourceTimes};
    if(names.get(id)!==undefined)record.securityName=names.get(id);
    validateRecord(record,measuredAt,marketFields,null,"leumi");
    out.push(record);
  }
  return out;
}
function createLeumiSource({origin,fetchImpl=(url,options)=>fetch(url,options),now=()=>new Date().toISOString(),clock=()=>Date.now(),delay=wait,requestSpacingMs=1000,refreshUniverseMs=60000}={}){
  if(typeof origin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/i.test(origin))throw TypeError("Explicit approved HTTPS origin required");
  if(typeof fetchImpl!=="function"||typeof delay!=="function"||!Number.isSafeInteger(requestSpacingMs)||requestSpacingMs<1000||requestSpacingMs>60000||!Number.isSafeInteger(refreshUniverseMs)||refreshUniverseMs<60000)throw TypeError("Invalid market source configuration");
  let names=null,lastUniverse=0,lastRequest=null,active=false,blocked=false;
  async function get(path,params,signal){
    cancelled(signal);
    if(lastRequest!==null){const remaining=requestSpacingMs-(clock()-lastRequest);if(remaining>0)await delay(Math.min(remaining,requestSpacingMs),signal);}
    cancelled(signal);lastRequest=clock();
    const response=await fetchImpl(origin+path+"?"+query(params),{method:"GET",credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal});
    if(!response.ok||response.status!==200)throw Error("Market endpoint refused request");
    const body=await response.json();cancelled(signal);return body;
  }
  async function universe(signal){
    let result=parseUniverse(await get(universePath,{...filters,pageCount:25},signal));
    if(result.entries.size!==result.count){
      const total=result.count;
      result=parseUniverse(await get(universePath,{...filters,pageCount:total},signal));
      if(result.count!==total||result.entries.size!==total)throw Error("Universe incomplete or changed");
    }
    return result.entries;
  }
  return async function readMarketSnapshot({signal}={}){
    if(blocked)throw Error("Market source stopped after failure; explicit restart required");
    if(active)throw Error("Market source already active");
    active=true;
    try{
      cancelled(signal);
      if(!names||clock()-lastUniverse>=refreshUniverseMs){names=await universe(signal);lastUniverse=clock();}
      const expectedIds=[...names.keys()],records=[];
      for(let i=0;i<expectedIds.length;i+=187){
        const ids=expectedIds.slice(i,i+187);
        const body=await get(detailPath,{securityIds:ids.join(","),responseType:1,is_gto:true,force:false},signal);
        records.push(...parseDetails(body,new Set(ids),now(),names));
      }
      cancelled(signal);
      return {expectedIds,records};
    }catch(error){
      if(!signal?.aborted)blocked=true;
      // Do not expose raw provider errors or retry a refused request.
      throw Error(signal?.aborted?"Market acquisition cancelled":"Market source failed; stopped until explicit restart");
    }finally{active=false;}
  };
}
export {createLeumiSource,parseUniverse,parseDetails};
