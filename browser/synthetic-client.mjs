import {createCollector,createSourceClient} from "./collector.mjs";
import {createSyntheticSource,fields} from "./synthetic-source.mjs";
import {createWebSocketSender} from "./websocket-sender.mjs";

function createSyntheticClient({collectorFactory,senderFactory,source,onEvent}){
  return createSourceClient({sourceKind:"synthetic",collectorFactory,senderFactory,source,onEvent});
}
export {createSyntheticClient};
export function startSyntheticClient({count=3,onEvent=event=>console.info("[MarketFlow]",event)}={}){
  return createSyntheticClient({collectorFactory:createCollector,senderFactory:createWebSocketSender,source:createSyntheticSource({fields,count}),onEvent});
}
