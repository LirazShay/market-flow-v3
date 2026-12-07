import { createCollector } from "./collector.mjs";
import { createSyntheticSource, fields } from "./synthetic-source.mjs";
import { createWebSocketSender } from "./websocket-sender.mjs";

// Call only from a local synthetic test page; no bank access.
export function startSyntheticClient({count=3, onEvent=event=>console.info("[MarketFlow]",event)}={}) {
  const sender=createWebSocketSender({onEvent});
  const collector=createCollector({
    source:createSyntheticSource({fields,count}),
    send:batch=>sender.enqueue(batch),
    onEvent
  });
  sender.start();
  collector.start();
  return {
    stop(){collector.stop();sender.stop();},
    resume(){sender.start();collector.start();},
    state:sender.state
  };
}
