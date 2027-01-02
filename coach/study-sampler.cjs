'use strict';
// Private one-player retrospective study. No I/O other than caller-provided
// completed-history input and stdout. Sampling never uses realized results.
const {createHash}=require('node:crypto');

const {outcomeReceipt,pairingReceipt}=require('./grade-review.cjs');
const samplingMethod='one decision per hand by seeded rank; context/action-balanced; one tournament per stratum; not a representative estimate';
const flags=new Set(('headers duplicate valid_NLH invalid_header oversized invalid_date invalid_blind invalid_tournament '+
  'incomplete missing_blind position_mismatch unreconciled unknown_action illegal_state pot_mismatch payout_mismatch '+
  'invalid_amount invalid_cards invalid_recipient ambiguous_total ambiguous_ante blind_mismatch '+
  'raise_mismatch allin_mismatch open_round missing_runout '+
  'unsupported_PLO unsupported_non_tournament unsupported_other').split(' '));
function safeQuality(quality){
  const clean={};
  for(const [key,n] of Object.entries(quality)){
    if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid quality count');
    const label=flags.has(key)||/^unsupported_PLO [456]$/.test(key)?key:'unsupported_other';
    clean[label]=(clean[label]||0)+n;
  }
  return clean;
}
// Active seats only, all amounts in integer hundredths. A short BB
// establishes the nominal bring-in only while two stacks can still act.
function preflopBringIn(bb,seats){
  const high=Math.max(0,...seats.map(s=>s.put));
  return seats.filter(s=>s.behind>0).length>=2?Math.max(bb,high):high;
}
const stackBand=bb=>bb<=10?'<=10':bb<=20?'10-20':bb<=40?'20-40':'>40';
const sizeBand=bb=>bb<=2.01?'<=2':bb<=2.51?'2-2.5':bb<=3.01?'2.5-3':'>3';
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const chips=x=>Number((x/100).toFixed(2));
const bbs=(x,bb)=>Number((x/bb).toFixed(4));
const validCard=x=>/^[2-9TJQKA][cdhs]$/.test(x);
const validStreet={pre:0,flop:3,turn:4,river:5};

class StudySampler {
  constructor({seed='study-v1',perStratum=3,maxSamples=180}={}) {
    if(typeof seed!=='string'||!seed||seed.length>128)throw Error('Study seed must be 1–128 characters');
    if(!Number.isInteger(perStratum)||perStratum<1||perStratum>20)throw Error('Study limit must be 1–20');
    if(!Number.isInteger(maxSamples)||maxSamples<1||maxSamples>1000)throw Error('Study maximum must be 1–1000');
    this.seed=seed;this.perStratum=perStratum;this.maxSamples=maxSamples;
    this.buckets=new Map();this.eligibleHands=0;
    this.accepted=0;this.datasetAccumulator=Buffer.alloc(32);
  }
  observeAccepted(lines){
    // Order-independent receipt over accepted unique hands; differing exports
    // cannot silently pair decisions with outcomes. This is not authentication.
    const hash=createHash('sha256').update(JSON.stringify(lines)).digest();
    for(let i=0;i<hash.length;i++)this.datasetAccumulator[i]^=hash[i];
    this.accepted++;
  }
  offer({handId,tournamentId,ordinal,cohort,packet,chosen,result}) {
    if(!packet)return;
    // The streaming importer offers each accepted hand contiguously. Pick a
    // single candidate before stratifying, independent of actions and results.
    if(this.pending && this.pending.handId!==handId)this.flush();
    const rank=digest(this.seed,'blind-choice-v2',handId,ordinal);
    if(!this.pending || rank<this.pending.rank)
      this.pending={rank,handId,tournamentId,ordinal,cohort,packet,chosen,result};
  }
  flush(){
    if(!this.pending)return;
    const {handId,tournamentId,ordinal,cohort,packet,chosen,result}=this.pending;
    this.pending=null;
    this.eligibleHands++;
    // Action is used only to diversify the private sampling strata. It is kept
    // out of the blind packet, and never ranked by result, magnitude or winner.
    const stratum=JSON.stringify([cohort,chosen.action]);
    const order=digest(this.seed,'sample-rank-v1',handId,ordinal);
    const id=digest(this.seed,'sample-hand-v2',handId);
    const item={id,order,tournamentId,packet:{id,...packet},outcome:{id,sourceHandId:handId,decisionOrdinal:ordinal,chosen,result}};
    let rows=this.buckets.get(stratum)||[];
    const existing=rows.findIndex(row=>row.tournamentId===tournamentId);
    if(existing>=0){if(rows[existing].order<=order)return;rows.splice(existing,1);}
    rows.push(item);
    rows.sort((a,b)=>a.order.localeCompare(b.order));
    if(rows.length>this.perStratum)rows.pop();
    this.buckets.set(stratum,rows);
  }
  select(){
    this.flush();
    // Round-robin across strata, with seeded order; independent of input order.
    // Limit output while preserving broad context coverage.
    const buckets=[...this.buckets.entries()].sort((a,b)=>digest(this.seed,a[0]).localeCompare(digest(this.seed,b[0])));
    const selected=[];
    for(let i=0;i<this.perStratum&&selected.length<this.maxSamples;i++){
      for(const [,rows] of buckets){
        if(rows[i])selected.push(rows[i]);
        if(selected.length>=this.maxSamples)break;
      }
    }
    // Final ordering is by an unrelated opaque hash, not by action or outcome.
    if(new Set(selected.map(x=>x.id)).size!==selected.length)throw Error('Repeated hand in blind study');
    return selected.sort((a,b)=>a.id.localeCompare(b.id));
  }
  render(mode,quality){
    const selected=this.select();
    const datasetDigest=digest('accepted-hand-set-v1',this.accepted,this.datasetAccumulator.toString('hex'));
    const outcomes=selected.map(x=>x.outcome);
    const outcomeDigest=outcomeReceipt(outcomes);
    const decisions=selected.map(x=>x.packet);
    const sampling={method:samplingMethod,eligibleHands:this.eligibleHands,selected:selected.length,perStratum:this.perStratum,maxSamples:this.maxSamples};
    const pairingDigest=pairingReceipt({datasetDigest,outcomeDigest,sampling,decisions});
    const meta={schemaVersion:1,mode,datasetDigest,pairingDigest,outcomeDigest,scope:'private completed-hand personal study; no live use',quality:safeQuality(quality),sampling};
    return mode==='decisions'?{...meta,decisions}:{...meta,outcomes};
  }
}

function makePacket({street,heroHole,visibleBoard,players,seats,active,positionOf,hero,bb,sb,ante,pot,toCall,history,root,cohort}){
  const cards=heroHole?.split(' ')||[];
  if(cards.length!==2||visibleBoard.length!==validStreet[street]||![...cards,...visibleBoard].every(validCard)||new Set([...cards,...visibleBoard]).size!==cards.length+visibleBoard.length)return null;
  const activePlayers=[...active].map(name=>{const p=players.get(name);return {position:positionOf(name),stackBehindChips:chips(p.stack-p.tot),committedThisStreetChips:chips(p.put)};});
  if(activePlayers.some(p=>!p.position||p.stackBehindChips<0||p.committedThisStreetChips<0))return null;
  const heroBehind=hero.stack-hero.tot;
  if(heroBehind<0||!Number.isFinite(bb)||bb<=0||!Number.isSafeInteger(pot)||pot<0||!Number.isSafeInteger(toCall)||toCall<0)return null;
  const other=[...active].filter(name=>name!=='Hero').map(name=>players.get(name).stack-players.get(name).tot);
  const eff=other.map(n=>Math.min(n,heroBehind));
  const solver={status:'unsupported',reason:street==='pre'?'preflop_not_supported':'multiway_or_missing_root'};
  // Use exact street-root state only. Ranges, ICM state and legal counterfactual
  // sizes are deliberately NOT inferred from actual results or showdown cards.
  if(street!=='pre'&&root?.activeCount===2&&active.size===2&&root.heroRole&&root.effective>0&&root.pot>0&&root.board.join(' ')===visibleBoard.join(' ')){
    const line=history.filter(a=>a.street===street).map(a=>a.token);
    if(line.every(t=>typeof t==='string'&&t.length>0)){
      Object.assign(solver,{status:'requires_explicit_model',reason:'headsup_street_root; ranges_and_counterfactual_sizes_required; no inferred ICM_or_bounties',
        board:root.board.slice(),startingPotChips:chips(root.pot),effectiveStackChips:chips(root.effective),
        heroRole:root.heroRole,lineChips:line.join(','),payoffUnit:'chips_unless_explicit_valid_tournament_model'});
    }
  }
  // Build a deep copy of decision-time facts only. No showdown cards, winner,
  // end street, result, actual hero choice or raw opponent names.
  return {cohort,street,heroPosition:positionOf('Hero'),heroCards:cards,board:visibleBoard.slice(),
    occupiedSeats:seats.length,blinds:{smallChips:chips(sb),bigChips:chips(bb),anteChips:chips(Number.isFinite(ante)?ante:0)},
    potBeforeDecisionChips:chips(pot),toCallChips:chips(Math.min(toCall,heroBehind)),heroStackBehindChips:chips(heroBehind),
    effectiveRemainingBB:eff.length===1?bbs(eff[0],bb):null,
    effectiveRemainingRangeBB:eff.length?{min:bbs(Math.min(...eff),bb),max:bbs(Math.max(...eff),bb)}:null,
    seats:activePlayers.sort((a,b)=>a.position.localeCompare(b.position)),actionHistory:history.map(a=>({...a})),solver};
}
function streetRoot({seats,active,players,button,pot,board}){
  const ordered=seats.slice().sort((a,b)=>a.num-b.num),idx=ordered.findIndex(p=>p.num===button);
  if(idx<0)return null;
  const order=ordered.slice(idx+1).concat(ordered.slice(0,idx+1)).filter(p=>active.has(p.player));
  if(order.length!==2||!active.has('Hero'))return {activeCount:order.length};
  const behind=order.map(p=>players.get(p.player).stack-players.get(p.player).tot);
  return {activeCount:2,pot,effective:Math.min(...behind),heroRole:order[0].player==='Hero'?'OOP':'IP',board:board.slice()};
}
module.exports={preflopBringIn,safeQuality,samplingMethod,StudySampler,makePacket,streetRoot,stackBand,sizeBand,chips,bbs};
