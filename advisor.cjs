"use strict";
const {ranges}=require("./lab.cjs");

// Optional local model. Each suggestion becomes a forward-only shadow trial.
// The MCP client or dashboard controls activation.
function createAdvisor(model,request=fetch) {
  let busy=false,lastReview=0,lastMessage=null;
  async function review(count, profiles, current, propose) {
    if(!model||busy||count-lastReview<60||profiles.length>=15)return;
    lastReview=count;busy=true;
    try{
      const summary=profiles.map(p=>({id:p.id,settings:p.parameters,observations:p.result.count,
        trades:p.result.closed,netNis:p.result.netNis,drawdownNis:p.result.drawdownNis,exits:p.result.exits,pairedDelta:p.forwardDeltaNis}));
      const response=await request("http://127.0.0.1:11434/api/chat",{
        method:"POST",signal:AbortSignal.timeout(45000),headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model,stream:false,format:"json",messages:[
          {role:"system",content:"Propose one testable paper-trading hypothesis or return {} to wait for evidence. Return only JSON with base, parameters and reason (under 240 characters). Use only supplied ranking/exit settings. All three positive weights must sum to 1. Seek positive net results including losses, fees, drawdown and coverage. Do not claim certainty."},
          {role:"user",content:JSON.stringify({current,ranges,profiles:summary})}]})
      });
      if(!response.ok)throw Error("HTTP "+response.status);
      const idea=JSON.parse((await response.json()).message.content);
      if(!Object.keys(idea).length){lastMessage="המודל ממתין לעוד תצפיות";return;}
      const id="ai-"+count;
      await propose({id,base:idea.base,parameters:idea.parameters,reason:idea.reason});
      lastMessage="נפתח ניסוי "+id;
    }catch(e){lastMessage="הצעת המודל לא התקבלה · "+e.message;}
    finally{busy=false;}
  }
  return {review,status:()=>({enabled:!!model,model:model??null,busy,lastReview,lastMessage})};
}
module.exports={createAdvisor};
