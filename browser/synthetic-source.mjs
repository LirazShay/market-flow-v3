// Field names match the historical sample; all values and IDs are synthetic.
import {marketFields} from "./contract.mjs";
export const fields=marketFields;

function createSyntheticSource({fields, count=3, now=()=>new Date().toISOString()}) {
  if (!Array.isArray(fields) || !Number.isSafeInteger(count) || count<1 || count>10000) throw new TypeError("Invalid synthetic configuration");
  const fieldList=[...fields];
  const ids=Array.from({length:count},(_,i)=>"SYN-"+String(i+1).padStart(4,"0"));
  return async () => {
    const measuredAt=now();
    return {expectedIds:[...ids],records:ids.map((securityId,i)=>({
      securityId,securityName:"Synthetic "+(i+1),measuredAt,
      sourceTimes:{LastKnownRateDate:"2026-01-01 10:00",trade_time:"2026-01-01 10:00",LastDealTimeOnly:""},
      market:{...Object.fromEntries(fieldList.map(key=>[key,null])),Key:securityId,ItemType:"Equity",type:1,
        LastKnownRate:1000+i,DailyDealsQuantity:0,BuyLimit1:null,SellLimit1:1001+i,
        LastKnownRateDate:"2026-01-01 10:00",trade_time:"2026-01-01 10:00",LastDealTimeOnly:""}
    }))};
  };
}

export { createSyntheticSource };
