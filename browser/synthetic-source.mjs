// Field names match the historical sample; all values and IDs are synthetic.
export const fields = [
  "Key",
  "LastKnownRate",
  "type",
  "ItemType",
  "ContinuousLastDealRate",
  "BaseRateChangePercentage",
  "LastDealRateBaseRateChangePercentage",
  "LastKnownRateDate",
  "DailyTurnover",
  "DailyNISRevenue",
  "DailyLowestRate",
  "DailyHighestRate",
  "LastDealVolume",
  "DailyDealsQuantity",
  "BaseRate",
  "SellLimit1",
  "BuyLimit1",
  "SellVolume1",
  "BuyVolume1",
  "trade_time",
  "LastDealTimeOnly",
  "DailyAvrageRate",
  "DailyAvrageRateMaof",
  "ChangeBaseRateBuy1",
  "ChangeBaseRateSell1",
  "BuyReturn1",
  "SellReturn1",
  "SellLimit2",
  "BuyLimit2",
  "SellVolume2",
  "BuyVolume2",
  "ChangeBaseRateBuy2",
  "ChangeBaseRateSell2",
  "SellLimit3",
  "BuyLimit3",
  "SellVolume3",
  "BuyVolume3",
  "ChangeBaseRateBuy3",
  "ChangeBaseRateSell3",
  "SellLimit4",
  "BuyLimit4",
  "SellVolume4",
  "BuyVolume4",
  "ChangeBaseRateBuy4",
  "ChangeBaseRateSell4",
  "SellLimit5",
  "BuyLimit5",
  "SellVolume5",
  "BuyVolume5",
  "ChangeBaseRateBuy5",
  "ChangeBaseRateSell5",
  "BnS_Bursa",
  "BnSVega",
  "BnSDelta",
  "BnSGamma",
  "BnSOmega",
  "BnSTheta",
  "OpenPositions",
  "GalumPrice",
  "GalumChangePercentage"
];

function createSyntheticSource({fields, count=3, now=()=>new Date().toISOString()}) {
  if (!Array.isArray(fields) || !Number.isSafeInteger(count) || count<1 || count>10000) throw new TypeError("Invalid synthetic configuration");
  const ids=Array.from({length:count},(_,i)=>"SYN-"+String(i+1).padStart(4,"0"));
  return async () => {
    const measuredAt=now();
    return {expectedIds:[...ids],records:ids.map((securityId,i)=>({
      securityId,securityName:"Synthetic "+(i+1),measuredAt,
      sourceTimes:{LastKnownRateDate:"2026-01-01 10:00",trade_time:"2026-01-01 10:00",LastDealTimeOnly:""},
      market:{...Object.fromEntries(fields.map(key=>[key,null])),Key:securityId,ItemType:"Equity",type:1,
        LastKnownRate:1000+i,DailyDealsQuantity:0,BuyLimit1:null,SellLimit1:1001+i,
        LastKnownRateDate:"2026-01-01 10:00",trade_time:"2026-01-01 10:00",LastDealTimeOnly:""}
    }))};
  };
}

export { createSyntheticSource };
