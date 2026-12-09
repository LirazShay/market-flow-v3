import {startLeumiClient} from "./leumi-client.mjs";

function runLeumiBookmarklet(page,{startClient=startLeumiClient}={}){
  const key="marketFlowLeumi";
  const previous=page[key];
  if(previous){
    const state=previous.state();
    if(state.running){previous.stop();page.alert("MarketFlow stopped. Unconfirmed batches remain in this tab.");return previous;}
    if(!state.sourceFailed||state.pendingBatches>0){previous.resume();page.alert("MarketFlow transport resumed. Check console for status.");return previous;}
    // Failed source can be reinitialized only after the pending queue is empty.
  }
  const origin=page.location.origin;
  if(!origin.startsWith("https://")){page.alert("Use only an approved HTTPS market-data page.");return null;}
  const localToken=page.prompt("Enter the 64-hex LOCAL MarketFlow ingestion key. Never enter a bank password or any bank credential.");
  if(localToken===null)return null;
  if(!/^[a-f0-9]{64}$/.test(localToken)){page.alert("Invalid local ingestion key.");return null;}
  let client,warning=false;
  function beforeLeave(event){if(client?.state().pendingBatches>0){event.preventDefault();event.returnValue="";}}
  function syncWarning(){
    const pending=(client?.state().pendingBatches??0)>0;
    if(pending===warning)return;
    warning=pending;
    if(pending)page.addEventListener("beforeunload",beforeLeave);
    else page.removeEventListener("beforeunload",beforeLeave);
  }
  try{
    client=startClient({origin,localToken,onEvent:event=>{if(event.type!=="skipped")page.console.info("[MarketFlow]",event);syncWarning();}});
    page[key]=client;syncWarning();
    page.alert("MarketFlow started. Collection waits for local server connection. Click the bookmark again to stop. Check console for status.");
    return client;
  }catch{page.alert("MarketFlow could not start.");return null;}
}
export {runLeumiBookmarklet};
