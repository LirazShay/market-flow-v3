function createIngressMetrics({now=()=>Date.now(),windowSeconds=10}={}){
  if(!Number.isSafeInteger(windowSeconds)||windowSeconds<1||windowSeconds>60)throw Error("Invalid window");
  const buckets=Array.from({length:windowSeconds},()=>({second:-1,count:0}));
  let last=null,previousSecond=null;
  function current(){
    const second=Math.floor(now()/1000);
    if(previousSecond!==null&&second<previousSecond)for(const b of buckets){b.second=-1;b.count=0;}
    previousSecond=second;return second;
  }
  function observe(batch,receivedAt){
    const second=current(),bucket=buckets[((second%windowSeconds)+windowSeconds)%windowSeconds];
    if(bucket.second!==second){bucket.second=second;bucket.count=0;}
    bucket.count+=batch.receivedCount;
    last={batchId:batch.batchId,receivedCount:batch.receivedCount,expectedCount:batch.expectedCount,complete:batch.complete,receivedAt};
  }
  function snapshot(){
    const second=current();
    return {last:last?{...last}:null,rowsPerSecond:buckets.reduce((sum,b)=>sum+(b.second<=second&&b.second>second-windowSeconds?b.count:0),0)/windowSeconds,windowSeconds};
  }
  return {observe,snapshot};
}
export {createIngressMetrics};
