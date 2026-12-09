import {createCollector} from "./collector.mjs";
import {createWebSocketSender} from "./websocket-sender.mjs";
import {createLeumiSource} from "./leumi-source.mjs";

function startLeumiClient({origin,localToken,source=createLeumiSource({origin}),collectorFactory=createCollector,senderFactory=createWebSocketSender,socketFactory=(url,protocols)=>new WebSocket(url,protocols),onEvent=()=>{}}={}){
  if(typeof localToken!=="string"||!/^[a-f0-9]{64}$/.test(localToken))throw TypeError("Invalid local ingestion key");
  let failed=false,enabled=true,collector;
  function emit(event){try{onEvent(event);}catch{}}
  function stopAcquisition(){collector?.stop();}
  function maybeStart(){
    const state=sender.state();
    if(enabled&&!failed&&state.running&&state.connected&&state.pendingBatches===0)collector.start();
  }
  const sender=senderFactory({sourceKind:"leumi",socketFactory:url=>socketFactory(url,["marketflow-v1","mf-"+localToken]),onEvent:event=>{
    if(["disconnected","stopped","rejected"].includes(event.type))stopAcquisition();
    if(["rejected","overflow","invalid-batch"].includes(event.type)){failed=true;stopAcquisition();}
    if(["connected","persisted"].includes(event.type))maybeStart();
    emit(event);
  }});
  collector=collectorFactory({sourceKind:"leumi",source,send:batch=>sender.enqueue(batch),intervalMs:1000,acquisitionTimeoutMs:30000,onEvent:event=>{
    if(event.type==="error"){failed=true;stopAcquisition();}
    emit(event);
  }});
  try{sender.start();}catch(error){enabled=false;stopAcquisition();sender.stop();throw error;}
  return {
    stop(){enabled=false;stopAcquisition();sender.stop();},
    resume(){enabled=true;sender.start();maybeStart();},
    state(){return {...sender.state(),sourceFailed:failed};}
  };
}
export {startLeumiClient};
