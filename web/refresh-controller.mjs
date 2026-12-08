import {requireSourceKind} from "../browser/contract.mjs";

function createRefreshController({request,onData,onError,onBusy=()=>{},limit=25,sourceKind="synthetic"}){
  requireSourceKind(sourceKind);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error("Invalid page");
  let offset=0,revision=0,needsTable=true,reading=false;
  async function refresh(){
    if(reading)return;
    reading=true;onBusy(true);
    const rev=revision,page={limit,offset,sourceKind},table=offset===0||needsTable;
    try{
      const data=await request(table?page:{limit:1,offset:0,sourceKind:page.sourceKind});
      if(rev===revision){
        onData(data,{table,offset,sourceKind:page.sourceKind});
        if(table)needsTable=false;
      }
    }catch(error){if(rev===revision)onError(error,{table,offset,sourceKind:page.sourceKind});}
    finally{
      reading=false;onBusy(false);
      if(rev!==revision)void refresh();
    }
  }
  function navigate(nextOffset,nextLimit=limit){
    if(!Number.isSafeInteger(nextOffset)||nextOffset<0||nextOffset>Number.MAX_SAFE_INTEGER-100||!Number.isSafeInteger(nextLimit)||nextLimit<1||nextLimit>100)throw Error("Invalid page");
    offset=nextOffset;limit=nextLimit;revision++;needsTable=true;void refresh();
  }
  function selectSource(nextSource,nextLimit=limit){
    requireSourceKind(nextSource);
    if(nextSource===sourceKind)return;
    if(!Number.isSafeInteger(nextLimit)||nextLimit<1||nextLimit>100)throw Error("Invalid page");
    sourceKind=nextSource;offset=0;limit=nextLimit;revision++;needsTable=true;void refresh();
  }
  return {refresh,navigate,selectSource,state:()=>({offset,limit,sourceKind,reading,needsTable})};
}
export {createRefreshController};
