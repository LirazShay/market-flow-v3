function createIngressGate(){
  let pending=null,closing=false;
  function run(work){
    if(closing||pending)return Promise.resolve({close:1013,reason:"Ingress busy or closing"});
    const task=Promise.resolve().then(work);pending=task;
    return task.finally(()=>{if(pending===task)pending=null;});
  }
  async function drain(){closing=true;if(pending)await pending.catch(()=>{});}
  return {run,drain,busy:()=>pending!==null,closing:()=>closing};
}
export {createIngressGate};
