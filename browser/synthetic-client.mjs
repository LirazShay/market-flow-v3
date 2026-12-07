import {createCollector} from "./collector.mjs";
import {createSyntheticSource,fields} from "./synthetic-source.mjs";
import {createWebSocketSender} from "./websocket-sender.mjs";

function createSyntheticClient({collectorFactory,senderFactory,source,onEvent}){
  let collector;
  const emit=e=>{try{onEvent(e);}catch{}};
  const sender=senderFactory({onEvent:e=>{if(e.type==="rejected")collector?.stop();emit(e);}});
  collector=collectorFactory({source,send:batch=>sender.enqueue(batch),onEvent:emit});
  sender.start();collector.start();
  return {stop(){collector.stop();sender.stop();},resume(){sender.start();collector.start();},state:sender.state};
}
export {createSyntheticClient};
export function startSyntheticClient({count=3,onEvent=event=>console.info("[MarketFlow]",event)}={}){
  return createSyntheticClient({collectorFactory:createCollector,senderFactory:createWebSocketSender,source:createSyntheticSource({fields,count}),onEvent});
}
