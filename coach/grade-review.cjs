'use strict';
// Two-phase private review: record judgments before seeing actual choices/results.
// This tool reads local JSON, writes stdout, and never runs a model or poker client.
const fs=require('node:fs');
const {createHash}=require('node:crypto');

const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const outcomeReceipt=rows=>hash(['outcomes-v1',rows]);
// Both exports can compute this from the same selected blind rows. The
// private seed is already represented by seed-derived opaque hand IDs.
function pairingReceipt({datasetDigest,outcomeDigest,sampling,decisions}){
 return hash(['study-pair-v3',datasetDigest,outcomeDigest,sampling,decisions]);
}
function readLocal(file,limit=32*1024*1024){
 requireThat(typeof file==='string'&&!/^[\\/]{2}|^[a-z]+:\/\//i.test(file),'Expected local file');
 const stat=fs.statSync(file);
 requireThat(stat.isFile()&&stat.size<=limit,'Expected bounded regular file');
 const fd=fs.openSync(file,'r');
 try{
  const size=fs.fstatSync(fd).size;
  requireThat(size===stat.size,'File changed');
  const buf=Buffer.alloc(size);
  let pos=0;
  while(pos<size){
   const n=fs.readSync(fd,buf,pos,size-pos,null);
   requireThat(n>0,'Truncated file');
   pos+=n;
  }
  return buf;
 }finally{fs.closeSync(fd);}
}
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value!==null&&typeof value==='object'){
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
 }
 return value;
}
const idPattern=/^[0-9a-f]{64}$/;
const actions=new Set(['fold','check','call','bet','raise','allin']);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function requireThat(ok,msg){if(!ok)throw Error(msg);}
function text(value,max){return typeof value==='string'&&value.trim().length>0&&value.length<=max;}
function indexed(rows,label){
 requireThat(Array.isArray(rows)&&rows.length<=1000,label+' must be an array of at most 1000 rows');
 const map=new Map();
 for(const r of rows){
  requireThat(r&&idPattern.test(r.id||''),label+' has an invalid opaque ID');
  requireThat(!map.has(r.id),label+' has duplicate ID '+r.id);
  map.set(r.id,r);
 }
 return map;
}
function sameIds(a,b){return a.size===b.size&&[...a.keys()].every(id=>b.has(id));}
function validatePacket(d){
 requireThat(d&&d.schemaVersion===1&&d.mode==='decisions'&&Array.isArray(d.decisions)&&!Object.hasOwn(d,'outcomes'),'expected a blind decisions file, not outcomes');
 requireThat(idPattern.test(d.datasetDigest||'')&&idPattern.test(d.pairingDigest||''),'missing decision receipt');
 if(d.sampling||d.outcomeDigest!==undefined)
  requireThat(typeof d.outcomeDigest==='string'&&idPattern.test(d.outcomeDigest),'regenerate blind packet with outcome receipt');
 if(d.sampling||d.outcomeDigest!==undefined)
  requireThat(d.pairingDigest===pairingReceipt(d),'decision content receipt mismatch; regenerate study packets');
 const map=indexed(d.decisions,'decisions');
 requireThat(map.size>0,'no sampled decisions to review');
 for(const p of map.values()){
  requireThat(text(p.cohort,256)&&text(p.street,16),'missing decision context');
  for(const k of ['chosen','result','sourceHandId','netBB','lastStreet','winner','showdown','outcome'])requireThat(!Object.hasOwn(p,k),'blind decision contains '+k);
 }
 return map;
}
function lock(decisions,grades){
 const d=validatePacket(decisions);
 requireThat(exact(grades,['schemaVersion','pairingDigest','grades'])&&grades.schemaVersion===1&&grades.pairingDigest===decisions.pairingDigest,'grades must name the blind packet receipt');
 const g=indexed(grades.grades,'grades');
 requireThat(sameIds(d,g),'grade every decision exactly once; use unknown rather than guessing');
 const rows=[];
 for(const id of [...d.keys()].sort()){
  const grade=g.get(id);
  requireThat(exact(grade,['id','status','preferredActions','rationale','assumptions']),'grade '+id+' has unexpected/missing fields');
  requireThat(grade.status==='hypothesis'||grade.status==='unknown','grade status must be hypothesis or unknown');
  requireThat(Array.isArray(grade.preferredActions)&&grade.preferredActions.length<=6&&new Set(grade.preferredActions).size===grade.preferredActions.length&&grade.preferredActions.every(a=>actions.has(a)),'invalid preferred actions for '+id);
  requireThat(grade.status==='unknown'?grade.preferredActions.length===0:grade.preferredActions.length>0,'unknown must not make a recommendation; hypothesis must name action(s)');
  requireThat(text(grade.rationale,2000),'missing or oversized rationale '+id);
  requireThat(Array.isArray(grade.assumptions)&&grade.assumptions.length<=8&&grade.assumptions.every(a=>text(a,400)),'invalid assumptions '+id);
  // Copy a deliberately narrow schema. No hidden future state or personal
  // identifiers outside the opaque join key; no unsupported solver EV claims.
  rows.push({id,cohort:d.get(id).cohort,status:grade.status,preferredActions:grade.preferredActions.slice().sort(),rationale:grade.rationale,assumptions:grade.assumptions.slice()});
 }
 const payload={schemaVersion:1,mode:'locked_review',pairingDigest:decisions.pairingDigest,datasetDigest:decisions.datasetDigest,decisionDigest:hash(decisions),grades:rows,
  ...(decisions.outcomeDigest?{outcomeDigest:decisions.outcomeDigest}:{}),
  notice:'Reviewer hypotheses, not verified solver EV. This digest detects accidental edits, not malicious rewriting or external authenticity.'};
 return {...payload,reviewDigest:hash(payload)};
}
function unblind(sealed,outcomes){
 requireThat(sealed&&sealed.schemaVersion===1&&sealed.mode==='locked_review'&&idPattern.test(sealed.reviewDigest||''),'expected locked review');
 const {reviewDigest,...payload}=sealed;
 requireThat(hash(payload)===reviewDigest,'locked review digest changed; do not unblind');
 requireThat(outcomes&&outcomes.schemaVersion===1&&outcomes.mode==='outcomes'&&!Object.hasOwn(outcomes,'decisions'),'expected separate outcomes file');
 requireThat(sealed.pairingDigest===outcomes.pairingDigest&&sealed.datasetDigest===outcomes.datasetDigest,'decision/outcome pairing receipt mismatch');
 const g=indexed(sealed.grades,'locked grades'),o=indexed(outcomes.outcomes,'outcomes');
 requireThat(sameIds(g,o),'outcomes must match every locked decision exactly once');
 if(sealed.outcomeDigest||outcomes.sampling||outcomes.outcomeDigest){
  requireThat(sealed.outcomeDigest===outcomes.outcomeDigest&&sealed.outcomeDigest===outcomeReceipt(outcomes.outcomes),'outcome content receipt mismatch');
  requireThat(new Set(outcomes.outcomes.map(x=>x.sourceHandId)).size===o.size,'repeated hand in outcomes');
 }
 const total={sampled:g.size,unknown:0,agreement:0,disagreement:0},cohorts=new Map(),rows=[];
 for(const id of [...g.keys()].sort()){
  const grade=g.get(id),observed=o.get(id);
  requireThat(observed.chosen&&actions.has(observed.chosen.action)&&typeof observed.chosen.allin==='boolean'&&Number.isFinite(observed.chosen.chipsAdded)&&observed.chosen.chipsAdded>=0,'invalid recorded action '+id);
  requireThat(typeof observed.sourceHandId==='string'&&/^\d+$/.test(observed.sourceHandId),'invalid source hand ID '+id);
  requireThat(observed.result&&Number.isFinite(observed.result.wholeHandNetBB),'invalid realized result '+id);
  const category=grade.status==='unknown'?'unknown':
   grade.preferredActions.includes(observed.chosen.action)||(observed.chosen.allin&&grade.preferredActions.includes('allin'))?'agreement':'disagreement';
  total[category]++;
  const c=cohorts.get(grade.cohort)||{cohort:grade.cohort,sampled:0,unknown:0,agreement:0,disagreement:0};
  c.sampled++;c[category]++;cohorts.set(grade.cohort,c);
  rows.push({id,sourceHandId:observed.sourceHandId,cohort:grade.cohort,category,hypothesis:grade.status==='hypothesis',preferredActions:grade.preferredActions,
    actualAction:observed.chosen.action,actualAllin:observed.chosen.allin,actualChipsAdded:observed.chosen.chipsAdded,realizedWholeHandNetBB:observed.result.wholeHandNetBB,
    rationale:grade.rationale,assumptions:grade.assumptions});
 }
 return {schemaVersion:1,mode:'unblinded_review',pairingDigest:sealed.pairingDigest,reviewDigest,
  notice:'Coarse action-family agreement with hypotheses in a deliberately balanced sample. Not solver-proven errors, unbiased population frequencies or EV loss. Realized chips are not dollars or quality labels. Review counterfactual sizings separately.',
  total,cohorts:[...cohorts.values()].sort((a,b)=>b.disagreement-a.disagreement||a.cohort.localeCompare(b.cohort)),rows};
}
function main(){
 const args=process.argv.slice(2);
 if(!args.includes('--confirm-client-closed'))throw Error('Close the poker client completely before study, then supply --confirm-client-closed.');
 const [mode,first,second,...rest]=args.filter(a=>a!=='--confirm-client-closed');
 if(rest.length||!first||!second||!['lock','unblind'].includes(mode))throw Error('Usage: node coach/grade-review.cjs --confirm-client-closed lock decisions.json grades.json | unblind locked-review.json outcomes.json');
 const a=JSON.parse(readLocal(first)),b=JSON.parse(readLocal(second));
 console.log(JSON.stringify(mode==='lock'?lock(a,b):unblind(a,b)));
}
if(require.main===module){try{main();}catch(e){console.error(e.name==='Error'&&!e.code?'Review error: '+e.message:'Invalid local review file');process.exitCode=1;}}
module.exports={lock,unblind,outcomeReceipt,pairingReceipt,readLocal};
