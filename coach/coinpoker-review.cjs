
'use strict';
// Streaming offline-only review. Inputs are never modified or uploaded.
// Monetary token amounts are parsed into integer hundredths. Only reconciled NLH
// hands enter denominators. Frequencies are descriptive, never solver targets.
const {receipt,classify,scan}=require('./review-coverage.cjs');
const Clusters=require('./review-clusters.cjs');
const clusters=new Clusters(),coverage={...receipt(),files:[]};
const {preflopBringIn,StudySampler,makePacket,streetRoot,stackBand,sizeBand,chips}=require('./study-sampler.cjs');
const options=process.argv.slice(2);
const includeExamples=options.includes('--examples');
const decisionMode=options.includes('--study-decisions'), outcomeMode=options.includes('--study-outcomes');
const studyMode=decisionMode?'decisions':outcomeMode?'outcomes':null;
const config={};
for(const flag of options){
  if(flag.startsWith('--study-seed='))config.seed=flag.slice('--study-seed='.length);
  if(flag.startsWith('--study-limit='))config.perStratum=Number(flag.slice('--study-limit='.length));
  if(flag.startsWith('--study-max='))config.maxSamples=Number(flag.slice('--study-max='.length));
}
const files=options.filter(x=>!['--v1','--v2','--examples','--study-decisions','--study-outcomes','--confirm-client-closed'].includes(x)&&!/^--study-(seed|limit|max)=/.test(x));
function usage(message){
  if(message)console.error(message);
  console.error('Usage: node coach/coinpoker-review.cjs [--v1 | --v2] [--examples | --study-decisions | --study-outcomes] [--confirm-client-closed] [--study-seed=SEED --study-limit=N --study-max=N] <completed-history.txt> [more.txt ...]');
  process.exit(2);
}
if((options.includes('--v1')&&options.includes('--v2'))||!files.length||files.some(x=>x.startsWith('--'))||(decisionMode&&outcomeMode)||(includeExamples&&studyMode)||(!studyMode&&Object.keys(config).length))usage('Invalid or incompatible options.');
if((studyMode||includeExamples)&&!options.includes('--confirm-client-closed'))usage('Study packets require the CoinPoker client fully closed; confirm only when true.');
let sampler=null;
try{if(studyMode)sampler=new StudySampler(config);}catch(e){usage(e.message);}
// Reuse the packet receipt algorithm without collecting aggregate-mode samples.
const dataset=sampler??new StudySampler();
const seen=new Set(), tour=new Map(), months={}, groups={}, quality={}, examples={};
const bump=(o,k,v=1)=>o[k]=(o[k]||0)+v, money=s=>/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)?Math.round(Number(s.replace(/,/g,''))*100):NaN;
const rec=(key,act,net,more={})=>{let x=groups[key]??={n:0,netBB:0,actions:{},squares:0};x.n++;x.netBB+=net;x.squares+=net*net;bump(x.actions,act);bump(x.actionNet??={},act,net);for(const [k,v] of Object.entries(more))bump(x,k,v)};
const handre=/^CoinPoker Hand #(\d+):\s*(.*?) \(([^)]+)\) (\d{4}\/\d{2}\/\d{2})/;
const bins=s=>s<=10?'<=10bb':s<=20?'10-20bb':s<=40?'20-40bb':'>40bb';
function pos(seats,button,hero){
 let order=seats.slice().sort((a,b)=>a.num-b.num),idx=order.findIndex(x=>x.num===button);if(idx<0)return null;
 order=order.slice(idx+1).concat(order.slice(0,idx+1));
 let labels={2:['BB','BTN/SB'],3:['SB','BB','BTN'],4:['SB','BB','CO','BTN'],5:['SB','BB','HJ','CO','BTN'],6:['SB','BB','UTG','HJ','CO','BTN'],7:['SB','BB','UTG','LJ','HJ','CO','BTN'],8:['SB','BB','UTG','UTG+1','LJ','HJ','CO','BTN'],9:['SB','BB','UTG','UTG+1','UTG+2','LJ','HJ','CO','BTN']}[order.length];
 return labels?labels[order.findIndex(s=>s.player===hero)]??null:null;
}
function finish(lines,large,flag){

 if(!lines.length)return;
 const h=lines[0].match(handre);
 if(!h||h[1].length>64){flag('invalid_header');return;}
 if(seen.has(h[1])){flag('duplicate');return;}
 if(seen.size>=1000000)throw Error('hand limit');
 seen.add(h[1]);
 if(large){flag('oversized');return;}
 if(h[2]!=='NLH'){flag('unsupported_'+(/^PLO(?: [456])?$/.test(h[2])?h[2]:'other'));return;}
 const date=h[4].replaceAll('/','-'),timestamp=Date.parse(date);
 if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==date){flag('invalid_date');return;}
 let [sb,bb,ante=0]=h[3].split('/').map(money);
 if(!(bb>0)||![sb,bb,ante].every(x=>Number.isSafeInteger(x)&&x>=0)||!/^([\d,.]+\/){1,2}[\d,.]+$/.test(h[3])){flag('invalid_blind');return;}
 let tournament=lines[1]?.match(/^Tournament .* '(\d{1,64})' (\d+)-max Seat #(\d+) is the button/);if(!tournament){flag(lines[1]?.startsWith('Table ')?'unsupported_non_tournament':'invalid_tournament');return;}
 let seats=[],players=new Map(),active=new Set(),street='pre',summary=false,heroHole=null,heroSeat=null,totalPot=null,pot=0,unknown=0,violations=0,streetMax=0,raises=0,limps=0,openers=[],afterOpenCalls=0,preAgg=null,streetAgg=null,flopAgg=null,heroFirst={},heroVPIP=false,heroPFR=false,heroRFI=false,heroWas3Bet=false,heroPreActions=0,heroFolded=false,reachedFlop=false,reachedRiver=false,heroCollected=0,allCollected=0,heroShow=false,heroAllin=false,riverObs=null,spot=[],events=0,heroPost=0,heroFacedThisStreet=false,blinds={},lastAction=null,hasSummary=false,heroFlopSaw=false,heroTurnSaw=false,heroRiverSaw=false;
 const candidateNotes=[]; let openSize=0;
 const studyHistory=[],pendingStudy=[];let visibleBoard=[],root=null;
 const positionOf=name=>pos(seats,+tournament[3],name);
 function captureStudy(cohort,p,action,allin,delta,toCall){
   if(!sampler)return;
   const packet=makePacket({street,heroHole,visibleBoard,players,seats,active,positionOf,hero:p,bb,sb,ante,pot,toCall,history:studyHistory,root,cohort});
   pendingStudy.push({handId:h[1],tournamentId:tournament[1],ordinal:events,cohort,packet,
     chosen:{action,allin,chipsAdded:chips(delta),streetTotalChips:chips(p.put+delta)}});
 }
 const note=(k,act,more={})=>spot.push([k,act,more]);
 const acted=new Set(), faults=new Set(), exposed=new Map();
 let showdown=false;
 function bringIn(){
   return preflopBringIn(bb,seats.filter(s=>active.has(s.player)).map(s=>({put:s.put,behind:s.stack-s.tot})));
 }
 // Folded seats still contribute to the amount matched on this street.
 function excess(p){
   const matched=Math.max(0,...seats.filter(s=>s!==p).map(s=>s.put));
   return Math.max(0,p.put-matched);
 }
 function closeRound(settled=true){
   // A walk can be recorded with the full blind in the sole winner's pot.
   if(settled&&active.size>1&&seats.some(p=>excess(p)>0))violations++;
   if(active.size<2)return;
   const live=seats.filter(p=>active.has(p.player)&&p.tot<p.stack);
   if(live.some(p=>p.put<streetMax||(live.length>1&&!acted.has(p.player))))faults.add('open_round');
 }
 function checkCards(){
   const cards=[...visibleBoard,...exposed.values()].flat();
   if(cards.some(x=>!/^[2-9TJQKA][cdhs]$/.test(x))||new Set(cards).size!==cards.length)faults.add('invalid_cards');
 }
 let flopType=null,betBand='unknown',antePaid=0;
 const fraction=x=>x<=.35?'<=35%':x<=.75?'35-75%':x<=1.25?'75-125%':'>125%';
 for(let i=2;i<lines.length;i++){
  const line=lines[i];
  if(line==='*** SUMMARY ***'){summary=true;hasSummary=true;continue;}
  if(summary){
   const total=line.match(/^Total pot ([\d,.]+)(?:\s*\|.*)?$/);
   if(total){
     if(totalPot!==null)faults.add('ambiguous_total');
     totalPot=money(total[1]);
   }
   if(line.startsWith('Board ')&&line.match(/^Board \[([^\]]*)\]$/)?.[1].trim().replace(/\s+/g,' ')!==visibleBoard.join(' '))faults.add('invalid_cards');
   continue;
  }
  let m=line.match(/^Seat (\d+): (.+) \(([\d,.]+) in chips\)$/);
  if(m){let s={num:+m[1],player:m[2],stack:money(m[3]),put:0,tot:0,payout:0};if(players.has(s.player)||seats.some(other=>other.num===s.num)||seats.length>=9||!Number.isSafeInteger(s.stack)||s.stack<=0){violations++;continue;}
   seats.push(s);players.set(s.player,s);active.add(s.player);if(s.player==='Hero')heroSeat=s;continue;}
  m=line.match(/^Dealt to Hero \[([^\]]+)\]/);if(m){if(heroHole)faults.add('invalid_cards');heroHole=m[1];exposed.set('Hero',heroHole.split(' '));checkCards();continue;}
  if(line.startsWith('Dealt to '))continue;
  m=line.match(/^\*\*\* (FLOP|TURN|RIVER) \*\*\*/);
  if(m){closeRound();acted.clear();if(showdown||active.size<2)violations++;if(({pre:'FLOP',flop:'TURN',turn:'RIVER'})[street]!==m[1])violations++;
   if(street==='pre'){preAgg=streetAgg;reachedFlop=true;heroFlopSaw=active.has('Hero');if(heroFlopSaw)flopType=active.size===2?'HU':'MW';}
   if(street==='flop')flopAgg=streetAgg;
   street=m[1].toLowerCase();if(street==='turn')heroTurnSaw=active.has('Hero');if(street==='river'){reachedRiver=true;heroRiverSaw=active.has('Hero');}
   for(let p of players.values())p.put=0;streetMax=0;streetAgg=null;heroPost=0;heroFacedThisStreet=false;
   const next=[...line.matchAll(/\[([^\]]+)\]/g)].flatMap(x=>x[1].trim().split(/\s+/));
   if(!/^\*\*\* (?:FLOP|TURN|RIVER) \*\*\*(?:\s+\[[^\]]+\]){1,2}\s*$/.test(line)||
      next.length!==({flop:3,turn:4,river:5})[street]||visibleBoard.some((c,i)=>c!==next[i]))faults.add('invalid_cards');
   visibleBoard=next;
   checkCards();
   if(sampler){
     root=streetRoot({seats,active,players,button:+tournament[3],pot,board:visibleBoard});
   }
   continue;
  }
  if(line.startsWith('*** HOLE CARDS')){
    streetMax=bringIn();
    continue;
  }
  if(line.startsWith('*** SHOWDOWN')){closeRound(false);showdown=true;continue;}
  m=line.match(/^(.+) collected ([\d,.]+) from (?:pot|main pot|side pot|side-pot)(?:[ -]#?\d+)?$/);if(m){
   closeRound();showdown=true;
   let who=players.get(m[1]);let amount=money(m[2]);
   if(!who||!active.has(m[1])||!(amount>0))faults.add('invalid_recipient');
   else who.payout+=amount;
   allCollected+=amount;
   if(m[1]==='Hero')heroCollected+=amount;
   continue;
  }
  m=line.match(/^(.+?): (posts ante|posts small blind|posts big blind|folds|checks|calls|raises|bets|ALLIN|RETURN|shows|mucks)(?: (.*))?$/);
  if(!m){if(line.trim())unknown++;continue;}
  const [_,name,kind,tail='']=m,p=players.get(name);if(!p){violations++;continue;}
  const isHero=name==='Hero';
  if(kind==='shows'||kind==='mucks'){
   if(isHero)heroShow=true;
   const shown=tail.match(/^\[([^\]]+)\]/);
   if(shown){
     const cards=shown[1].trim().split(/\s+/);
     if(cards.length!==2||exposed.has(name)&&cards.some(c=>!exposed.get(name).includes(c)))faults.add('invalid_cards');
     exposed.set(name,cards);checkCards();
   }
   continue;
  }
  if(showdown&&kind!=='RETURN')violations++;
  const raise=kind==='raises'?tail.match(/^([\d,.]+) to ([\d,.]+)$/):null;
  const forcedAllin=kind.startsWith('posts ')&&tail.match(/^([\d,.]+) (?:and is )?all[ -]?in$/i);
  const amount=kind==='folds'||kind==='checks'?(tail?NaN:0):money(forcedAllin?.[1]??raise?.[1]??tail);
  if(!Number.isSafeInteger(amount)||amount===0&&!['folds','checks','posts ante','posts small blind'].includes(kind)){
    faults.add('invalid_amount');continue;
  }
  if(kind.startsWith('posts')){
   // Blinds are paid from the stack remaining after any ante.
   if(forcedAllin&&(amount<=0||amount!==p.stack-p.tot))faults.add('allin_mismatch');
   if(kind==='posts ante'){
     if(p.antePosted||ante>0&&amount!==Math.min(ante,p.stack-p.tot))faults.add('ambiguous_ante');
     p.antePosted=true;
     if(isHero)antePaid+=amount;
   }else{
     const expected=kind==='posts small blind'?sb:bb;
     if(amount!==Math.min(expected,p.stack-p.tot))faults.add('blind_mismatch');
   }
   if(p.tot+amount>p.stack||street!=='pre'||blinds[kind])violations++;
   p.tot+=amount;pot+=amount;
   if(kind!=='posts ante'){p.put+=amount;streetMax=Math.max(streetMax,p.put);blinds[kind]=name;}
   continue;
  }
  if(kind==='RETURN'){
   closeRound(false);
   if(!active.has(name)||allCollected>0||amount!==excess(p))violations++;
   if(sampler)studyHistory.push({street,actor:positionOf(name),action:'return',chipsAdded:-chips(amount),streetTotalChips:chips(p.put-amount),token:null});
   p.tot-=amount;p.put-=amount;pot-=amount;
   streetMax=Math.max(...seats.map(seat=>seat.put));if(p.tot<0||p.put<0)violations++;continue;
  }
  if(p.tot>=p.stack)violations++;
  acted.add(name);
  events++;
  const toCall=Math.max(0,streetMax-p.put),potBefore=pot,putBefore=p.put,activeCount=active.size,priorStreetAgg=streetAgg;
  let action=kind==='folds'?'fold':kind==='checks'?'check':kind==='calls'?'call':kind==='raises'?'raise':kind==='bets'?'bet':'allin',delta=0,allin=kind==='ALLIN';
  if(kind==='raises'){
   const target=raise?money(raise[2]):NaN;
   if(!Number.isSafeInteger(target)||target!==streetMax+amount){faults.add('raise_mismatch');continue;}
   delta=target-p.put;
  }
  else if(['calls','bets','ALLIN'].includes(kind))delta=amount;
  // Some exports show the nominal call and immediately refund the
  // unmatchable excess. Normalize the pair without modifying receipt lines.
  if(street==='pre'&&streetMax<bb&&kind==='calls'&&delta>toCall&&p.put+delta===bb&&p.tot+delta<=p.stack){
    const refund=lines[i+1]?.match(/^(.+?): RETURN ([\d,.]+)$/);
    if(refund?.[1]===name&&money(refund[2])===delta-toCall){
      delta=toCall;
      i++;
    }
  }
  if(allin&&p.tot+delta!==p.stack)faults.add('allin_mismatch');
  if(allin){action=p.put+delta>streetMax?(streetMax>0?'raise':'bet'):'call';}
  if(action==='raise'||action==='bet'){if(delta<=toCall)violations++;}
  if(action==='call'&&(delta<=0||delta>toCall||delta<toCall&&p.tot+delta!==p.stack))violations++;
  if(action==='check'&&toCall>0)violations++;
  if(delta<0||!Number.isSafeInteger(delta))violations++;
  if(!active.has(name))violations++;
  if(isHero){
    if(allin)heroAllin=true;
    const ps=pos(seats,+tournament[3],'Hero'),stack=heroSeat?.stack/bb,bin=bins(stack),prefix=street+'|'+ps;
    if(sampler){
      if(street==='pre'&&heroPreActions===0){
        if(raises===0&&limps===0&&ps!=='BB'){
          captureStudy(['unopened',ps,stackBand(stack)].join('|'),p,action,allin,delta,toCall);
        }else if(ps==='BB'&&raises===1&&limps===0&&afterOpenCalls===0&&activeCount===2&&openers[0]&&openers[0]!=='Hero'){
          const opener=players.get(openers[0]);
          const eff=Math.min(p.stack-p.tot+p.put,opener.stack-opener.tot+opener.put)/bb;
          captureStudy(['clean_bb_vs_open',positionOf(openers[0]),stackBand(eff),sizeBand(openSize)].join('|'),p,action,allin,delta,toCall);
        }
      }else if(street!=='pre'&&activeCount===2&&root?.activeCount===2&&root.effective>0){
        if((toCall>0&&!heroFacedThisStreet)||(toCall===0&&heroPost===0)){
          captureStudy(['headsup',street,root.heroRole,toCall>0?'facing_bet':'unbet',stackBand(root.effective/bb)].join('|'),p,action,allin,delta,toCall);
        }
      }
    }
    if(street==='pre'){
     const rival=activeCount===2?players.get([...active].find(n=>n!=='Hero')):null;
     const effective=rival?bins(Math.min(p.stack-p.tot+p.put,rival.stack-rival.tot+rival.put)/bb):'unknown';
     const context=[ps,bin,effective,activeCount,antePaid===0?'none':antePaid/bb<=.1?'<=0.1bb':'>0.1bb'].join('|');
     if(heroPreActions===0){
       note('first_context|'+context,action);
       if(!raises&&!limps&&ps!=='BB')note('unopened|'+context,action);
       if(raises===1){
         const key=[context,positionOf(openers[0]),sizeBand(openSize)].join('|');
         note('open_faced|'+key,action);
         if(!limps&&!afterOpenCalls)note('clean_open_faced|'+key,action);
       }
       note('pre_first|'+ps,action);
       if(raises===0&&limps===0&&ps!=='BB'){note('RFI|'+ps,action);note('RFI_stack|'+ps+'|'+bin,action);if(action==='raise'||action==='bet')heroRFI=true; if(ps==='BTN'||ps==='CO'||ps==='SB'){const cards=heroHole?.split(' '); if(cards?.length===2){let rs=cards.map(x=>'23456789TJQKA'.indexOf(x[0])),hi=Math.max(...rs),lo=Math.min(...rs),suited=cards[0][1]===cards[1][1],className=hi===lo?'pair':hi===12&&suited?'suited ace':hi>=8&&lo>=8?'broadway':suited&&hi>=6&&hi-lo<=2?'suited connected':'other';note('RFI_card|'+ps+'|'+className,action);if((action==='fold'&&className!=='other'&&stack>=20&&stack<=80)||(ps==='SB'&&action==='call'&&stack>=20))candidateNotes.push({type:'RFI '+ps+' '+className,act:action,stack});}}}
       if(raises===1){note('vs_open|'+ps,action);note('vs_open_stack|'+ps+'|'+bin,action);
         if(ps==='BB'&&afterOpenCalls===0){note('BB_vs_single_open',action);note('BB_vs_single_open|'+bin,action);const opener=pos(seats,+tournament[3],openers[0]);if(opener){note('BB_vs_position|'+opener,action);if(opener==='BTN'||opener==='SB'||opener==='CO'){note('BB_vs_late|'+bin,action);if(stack>=20&&stack<=80&&action==='fold'&&openSize<=2.5)candidateNotes.push({type:'BB vs '+opener,act:action,stack,openSize});}}}}
     }
     if(raises===1&&toCall>0&&p.stack-p.tot>toCall&&[...active].some(n=>{
       const other=players.get(n);
       return n!=='Hero'&&other.stack-other.tot+other.put>streetMax;
     }))note('three_bet_response|'+ps,action);
     if(raises===2&&toCall>0&&openers[0]==='Hero')note('opener_faced_three_bet|'+context,action);
     if(heroRFI&&raises===2&&!heroWas3Bet&&toCall>0){note('RFI_faced_3bet|'+ps,action);heroWas3Bet=true;}
     if(action==='call'||action==='raise'||action==='bet')heroVPIP=true;
     if(action==='raise'||action==='bet')heroPFR=true;
     heroPreActions++;
    }else{
      const hu=activeCount===2?'HU':'MW';
      if(action==='bet')note(['hero_bet_size',street,hu,fraction(delta/potBefore)].join('|'),action);
      if(toCall>0&&!heroFacedThisStreet)note(['street_response',street,flopType,hu,betBand].join('|'),action);
      if(heroPost===0){
       note('first_'+street+'|'+hu,action);
       if(street==='flop'&&preAgg==='Hero'&&streetMax===0){note('cbet|'+hu,action);note('cbet|'+hu+'|'+ps,action);}
       if(street==='turn'&&flopAgg==='Hero'&&streetMax===0)note('turn_followup|'+hu,action);
      }
      if(toCall>0&&!heroFacedThisStreet){heroFacedThisStreet=true;note('facing_bet|'+street+'|'+hu,action);if(street==='river'&&hu==='HU'){
           const frac=toCall/Math.max(1,potBefore-toCall), bucket=frac<=.35?'<=35%':frac<=.75?'35-75%':frac<=1.25?'75-125%':'>125%';
           note('river_facing|'+bucket,action);if(action==='call'&&delta===toCall){riverObs={cost:delta,potBefore,odds:delta/(potBefore+delta),bucket,post:events};}
       }}
      heroPost++;
    }
    if(action==='fold')heroFolded=true;
  }
  if(sampler){
    const total=p.put+delta;
    studyHistory.push({street,actor:positionOf(name),action,allin,chipsAdded:chips(delta),streetTotalChips:chips(total),
      token:allin?'allin':action==='raise'||action==='bet'?action+':'+chips(total):action});
  }
  if(action==='fold')active.delete(name);
  if(street==='pre'){if(action==='raise'||action==='bet'){raises++;openers.push(name);afterOpenCalls=0;if(raises===1)openSize=(p.put+delta)/bb;}else if(action==='call'){if(raises===0)limps++;else afterOpenCalls++;}}
  if(action==='raise'||action==='bet'){streetAgg=name;betBand=action==='bet'?fraction(delta/potBefore):'raise';}
  if(delta){p.put+=delta;p.tot+=delta;pot+=delta;streetMax=Math.max(streetMax,p.put);if(p.tot>p.stack)violations++;}
  if(street==='pre'&&streetMax<=bb)streetMax=bringIn();
  lastAction={name,action,events};
 }
 closeRound();
 if(ante>0&&!seats.some(p=>p.antePosted))faults.add('ambiguous_ante');
 if(active.size>1&&street!=='river')faults.add('missing_runout');
 for(const reason of faults)flag(reason);
 const incomplete=!heroSeat||!heroHole||!/^([2-9TJQKA][cdhs]) ([2-9TJQKA][cdhs])$/.test(heroHole)||heroHole.slice(0,2)===heroHole.slice(3)||!hasSummary||totalPot===null;
 if(![pot,allCollected].every(Number.isSafeInteger)||totalPot!==null&&!Number.isSafeInteger(totalPot))violations++;
 const mismatch=totalPot!==null&&Math.abs(pot-totalPot)>2,payoutMismatch=Math.abs(pot-allCollected)>2;
 const missingBlind=!blinds['posts small blind']||!blinds['posts big blind'];
 const ps=positionOf('Hero');
 const wrongPosition=!missingBlind&&(!ps||!['SB','BTN/SB'].includes(positionOf(blinds['posts small blind']))||positionOf(blinds['posts big blind'])!=='BB');
 if(incomplete)flag('incomplete');
 if(missingBlind)flag('missing_blind');
 if(wrongPosition)flag('position_mismatch');
 if(faults.size||unknown||violations||mismatch||payoutMismatch){
   flag('unreconciled');
   if(unknown)flag('unknown_action');
   if(violations)flag('illegal_state');
   if(mismatch)flag('pot_mismatch');
   if(payoutMismatch)flag('payout_mismatch');
   if(includeExamples&&(examples.unreconciled??=[]).length<6)
     examples.unreconciled.push({id:h[1],unknown,violations,potDiff:totalPot===null?null:pot-totalPot,payoutDiff:pot-allCollected});
   return;
 }
 if(incomplete||missingBlind||wrongPosition)return;
 flag('valid_NLH');const net=(heroCollected-heroSeat.tot)/bb,stack=heroSeat.stack/bb,bin=bins(stack);
 dataset.observeAccepted(lines);
 if(sampler){
   const result={wholeHandNetBB:+net.toFixed(4),lastStreet:heroRiverSaw?'river':heroTurnSaw?'turn':heroFlopSaw?'flop':'pre',showdown:heroShow,collectedChips:chips(heroCollected)};
   for(const candidate of pendingStudy)sampler.offer({...candidate,result});
 }
 tour.set(tournament[1],true);
 let month=h[4].slice(0,7);bump(months,month);
 if(!sampler){
   const joint='position_start|'+ps+'|'+bin;
   for(const key of ['overall','month|'+month,'position|'+ps,'stack|'+bin,joint])clusters.add(key,tournament[1],net);
   rec(joint,'hand',net);
   if(flopType)rec('saw_flop|'+flopType,'hand',net);
 }
 const overall={vpip:heroVPIP?1:0,pfr:heroPFR?1:0,flop:heroFlopSaw?1:0,turn:heroTurnSaw?1:0,river:heroRiverSaw?1:0,showdown:heroShow?1:0,sawFlopAndShow:heroFlopSaw&&heroShow?1:0,showWon:heroShow&&heroCollected>0?1:0,allin:heroAllin?1:0,wins:heroCollected>0?1:0};
 rec('overall','hand',net,overall);rec('position|'+ps,'hand',net,overall);rec('stack|'+bin,'hand',net,overall);rec('month|'+month,'hand',net,overall);
 for(const [key,action,more] of spot)rec(key,action,net,more);
 if(riverObs&&lastAction?.events===riverObs.post&&lastAction.name==='Hero'&&lastAction.action==='call'){
   const gain=(heroCollected-riverObs.cost)/bb, costBB=riverObs.cost/bb;
   rec('river_closed_call|'+riverObs.bucket,heroCollected>0?'collected':'lost',gain,{costBB,meanOdds:riverObs.odds,paidBB:heroCollected/bb});
 }
 const handDetail={id:h[1],position:ps,stackBB:+stack.toFixed(2),hole:heroHole,netBB:+net.toFixed(2),street:heroRiverSaw?'river':heroTurnSaw?'turn':heroFlopSaw?'flop':'pre'};
 if(includeExamples)for(const cn of candidateNotes){const a=examples[cn.type]??=[];if(a.length<15)a.push({...handDetail,act:cn.act,...(cn.openSize?{openSize:cn.openSize}:{})});} if(includeExamples&&net< -15){const cat=heroAllin?'allin':'not_allin';let arr=examples[cat]??=[];arr.push(handDetail);arr.sort((a,b)=>a.netBB-b.netBB);if(arr.length>10)arr.pop();}
}
function consume(lines,row,large){
 const flags=[];
 bump(quality,'headers');
 finish(lines,large,key=>{flags.push(key);bump(quality,key);});
 const date=lines[0].match(handre)?.[4];
 classify(row,flags,date);classify(coverage,flags,date);
}
(async()=>{
 for(const file of files){
   const row=await scan(file,coverage.files.length+1,consume);
   coverage.files.push(row);
   if(row.status!=='read'){
     if(sampler)throw Error('incomplete study input');
     process.exitCode=1;
   }
 }
 if(sampler){console.log(JSON.stringify(sampler.render(studyMode,quality)));return;}
 for(const v of Object.values(groups)){v.netBB=+v.netBB.toFixed(3);v.squares=+v.squares.toFixed(3);}
 const legacy=!options.includes('--v2');
 const {datasetDigest}=dataset.render('decisions',quality);
 const g=Object.fromEntries(Object.entries(groups).filter(([k])=>!k.startsWith('pre_first|')&&
   !(legacy&&/^(position_start|saw_flop|first_context|unopened|open_faced|clean_open_faced|three_bet_response|opener_faced_three_bet|hero_bet_size|street_response)\|/.test(k))));
 const v2={coverage,clusters:clusters.render(),tournamentContext:{stage:'unknown',ICM:'unknown',PKO:'unknown'},
   measures:{netBB:'Observed whole hand including forced bets except river_closed_call',
     actionNet:'Sum by chosen action, conditional on observed selection. Divide by actions[action] for mean.',
     river_closed_call:'Incremental collected minus final call only, excludes sunk contributions',
     context:'position | hero starting BB | HU effective street-start BB after antes or unknown | active including hero | hero ante | optional opener position and raise-to BB band'}};
 console.log(JSON.stringify({schemaVersion:legacy?1:2,datasetDigest,source:'CoinPoker completed hand histories',scope:'NLH tournament chip results, not financial ROI or solver EV',quality,distinctTournamentIds:tour.size,months,groups:g,...(legacy?{}:v2),...(includeExamples?{examples}:{})}));
})().catch(()=>{console.error('Review stopped: check completed input files and import limits.');process.exitCode=1;});
