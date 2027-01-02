
'use strict';
// Streaming offline-only review. Inputs are never modified or uploaded.
// Monetary token amounts are parsed into integer hundredths. Only reconciled NLH
// hands enter denominators. Frequencies are descriptive, never solver targets.
const fs=require('fs'),readline=require('readline');
const {StudySampler,makePacket,streetRoot,stackBand,sizeBand,chips}=require('./study-sampler.cjs');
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
const files=options.filter(x=>!['--examples','--study-decisions','--study-outcomes','--confirm-client-closed'].includes(x)&&!/^--study-(seed|limit|max)=/.test(x));
function usage(message){
  if(message)console.error(message);
  console.error('Usage: node coach/coinpoker-review.cjs [--examples | --study-decisions | --study-outcomes] [--confirm-client-closed] [--study-seed=SEED --study-limit=N --study-max=N] <completed-history.txt> [more.txt ...]');
  process.exit(2);
}
if(!files.length||files.some(x=>x.startsWith('--'))||(decisionMode&&outcomeMode)||(includeExamples&&studyMode)||(!studyMode&&Object.keys(config).length))usage('Invalid or incompatible options.');
if(studyMode&&!options.includes('--confirm-client-closed'))usage('Study packets require the CoinPoker client fully closed; confirm only when true.');
let sampler=null;
try{if(studyMode)sampler=new StudySampler(config);}catch(e){usage(e.message);}
const seen=new Set(), tour=new Map(), months={}, groups={}, quality={}, examples={}, results={};
const bump=(o,k,v=1)=>o[k]=(o[k]||0)+v, money=s=>Math.round(Number(s.replace(/,/g,''))*100);
const rec=(key,act,net,more={})=>{let x=groups[key]??={n:0,netBB:0,actions:{},squares:0};x.n++;x.netBB+=net;x.squares+=net*net;bump(x.actions,act);bump(x.actionNet??={},act,net);for(const [k,v] of Object.entries(more))bump(x,k,v)};
const handre=/^CoinPoker Hand #(\d+):\s*(.*?) \(([^)]+)\) (\d{4}\/\d{2}\/\d{2})/;
const bins=s=>s<=10?'<=10bb':s<=20?'10-20bb':s<=40?'20-40bb':'>40bb';
function pos(seats,button,hero){
 let order=seats.slice().sort((a,b)=>a.num-b.num),idx=order.findIndex(x=>x.num===button);if(idx<0)return null;
 order=order.slice(idx+1).concat(order.slice(0,idx+1));
 let labels={2:['BB','BTN/SB'],3:['SB','BB','BTN'],4:['SB','BB','CO','BTN'],5:['SB','BB','HJ','CO','BTN'],6:['SB','BB','UTG','HJ','CO','BTN'],7:['SB','BB','UTG','LJ','HJ','CO','BTN'],8:['SB','BB','UTG','UTG+1','LJ','HJ','CO','BTN'],9:['SB','BB','UTG','UTG+1','UTG+2','LJ','HJ','CO','BTN']}[order.length];
 return labels?labels[order.findIndex(s=>s.player===hero)]??null:null;
}
function finish(lines){
 if(!lines.length)return;
 const h=lines[0].match(handre);if(!h){bump(quality,'invalid_header');return;}
 bump(quality,'headers');if(seen.has(h[1])){bump(quality,'duplicate');return;}seen.add(h[1]);
 if(h[2]!=='NLH'){bump(quality,'unsupported_'+h[2]);return;}
 let [sb,bb,ante]=h[3].split('/').map(money);if(!(bb>0)){bump(quality,'invalid_blind');return;}
 let tournament=lines[1]?.match(/^Tournament .* '(\d+)' (\d+)-max Seat #(\d+) is the button/);if(!tournament){bump(quality,'invalid_tournament');return;}
 let seats=[],players=new Map(),active=new Set(),street='pre',summary=false,heroHole=null,heroSeat=null,totalPot=null,pot=0,unknown=0,violations=0,streetMax=0,raises=0,limps=0,openers=[],afterOpenCalls=0,preAgg=null,streetAgg=null,flopAgg=null,heroFirst={},heroVPIP=false,heroPFR=false,heroRFI=false,heroWas3Bet=false,heroPreActions=0,heroFolded=false,reachedFlop=false,reachedRiver=false,heroCollected=0,allCollected=0,heroShow=false,heroAllin=false,riverObs=null,spot=[],events=0,heroPost=0,heroFacedThisStreet=false,blinds={},lastAction=null,hasSummary=false,heroFlopSaw=false,heroTurnSaw=false,heroRiverSaw=false;
 const board=[]; const candidateNotes=[]; let openSize=0;
 const studyHistory=[],pendingStudy=[];let visibleBoard=[],root=null;
 const positionOf=name=>pos(seats,+tournament[3],name);
 function captureStudy(cohort,p,action,allin,delta,toCall){
   if(!sampler)return;
   const packet=makePacket({street,heroHole,visibleBoard,players,seats,active,positionOf,hero:p,bb,sb,ante,pot,toCall,history:studyHistory,root,cohort});
   pendingStudy.push({handId:h[1],tournamentId:tournament[1],ordinal:events,cohort,packet,
     chosen:{action,allin,chipsAdded:chips(delta),streetTotalChips:chips(p.put+delta)}});
 }
 const note=(k,act,more={})=>spot.push([k,act,more]);
 const loss=(q)=>{bump(quality,q);};
 for(let line of lines.slice(2)){
  if(line==='*** SUMMARY ***'){summary=true;hasSummary=true;continue;}
  if(summary){let m=line.match(/^Total pot ([\d,.]+)/);if(m)totalPot=money(m[1]);continue;}
  let m=line.match(/^Seat (\d+): (.+) \(([\d,.]+) in chips\)$/);
  if(m){let s={num:+m[1],player:m[2],stack:money(m[3]),put:0,tot:0,payout:0};seats.push(s);players.set(s.player,s);active.add(s.player);if(s.player==='Hero')heroSeat=s;continue;}
  m=line.match(/^Dealt to Hero \[([^\]]+)\]/);if(m){heroHole=m[1];continue;}
  if(line.startsWith('Dealt to '))continue;
  m=line.match(/^\*\*\* (FLOP|TURN|RIVER) \*\*\*/);
  if(m){if(street==='pre'){preAgg=streetAgg;reachedFlop=true;heroFlopSaw=active.has('Hero');}
   if(street==='flop')flopAgg=streetAgg;
   street=m[1].toLowerCase();if(street==='turn')heroTurnSaw=active.has('Hero');if(street==='river'){reachedRiver=true;heroRiverSaw=active.has('Hero');}
   for(let p of players.values())p.put=0;streetMax=0;streetAgg=null;heroPost=0;heroFacedThisStreet=false;
   board.push(line);
   if(sampler){
     visibleBoard=[...line.matchAll(/\[([^\]]+)\]/g)].flatMap(x=>x[1].trim().split(/\s+/));
     root=streetRoot({seats,active,players,button:+tournament[3],pot,board:visibleBoard});
   }
   continue;
  }
  if(line.startsWith('*** HOLE CARDS')||line.startsWith('*** SHOWDOWN'))continue;
  m=line.match(/^(.+) collected ([\d,.]+) from pot/);if(m){let who=players.get(m[1]);let amount=money(m[2]);if(!who)violations++;else who.payout+=amount;allCollected+=amount;if(m[1]==='Hero')heroCollected+=amount;continue;}
  m=line.match(/^(.+?): (posts ante|posts small blind|posts big blind|folds|checks|calls|raises|bets|ALLIN|RETURN|shows|mucks)(?: (.*))?$/);
  if(!m){if(line.trim())unknown++;continue;}
  const [_,name,kind,tail='']=m,p=players.get(name);if(!p){violations++;continue;}
  const n=tail.match(/^[\d,.]+/),amount=n?money(n[0]):0, isHero=name==='Hero';
  if(kind==='shows'||kind==='mucks'){if(isHero)heroShow=true;continue;}
  if(kind.startsWith('posts')){p.tot+=amount;pot+=amount;if(kind!=='posts ante'){p.put+=amount;streetMax=Math.max(streetMax,p.put);blinds[kind]=name;}continue;}
  if(kind==='RETURN'){
   if(sampler)studyHistory.push({street,actor:positionOf(name),action:'return',chipsAdded:-chips(amount),streetTotalChips:chips(p.put-amount),token:null});
   p.tot-=amount;p.put-=amount;pot-=amount;if(p.tot<0||p.put<0)violations++;continue;
  }
  events++;
  const toCall=Math.max(0,streetMax-p.put),potBefore=pot,putBefore=p.put,activeCount=active.size,priorStreetAgg=streetAgg;
  let action=kind==='folds'?'fold':kind==='checks'?'check':kind==='calls'?'call':kind==='raises'?'raise':kind==='bets'?'bet':'allin',delta=0,allin=kind==='ALLIN';
  if(kind==='raises'){let to=tail.match(/ to ([\d,.]+)/);if(!to){violations++;continue;}delta=money(to[1])-p.put;}
  else if(['calls','bets','ALLIN'].includes(kind))delta=amount;
  if(allin){action=p.put+delta>streetMax?(streetMax>0?'raise':'bet'):'call';}
  if(action==='raise'||action==='bet'){if(delta<=toCall)violations++;}
  if(action==='call'&&delta>toCall+1)violations++;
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
     if(heroPreActions===0){
       note('pre_first|'+ps,action);
       if(raises===0&&limps===0&&ps!=='BB'){note('RFI|'+ps,action);note('RFI_stack|'+ps+'|'+bin,action);if(action==='raise'||action==='bet')heroRFI=true; if(ps==='BTN'||ps==='CO'||ps==='SB'){const cards=heroHole?.split(' '); if(cards?.length===2){let rs=cards.map(x=>'23456789TJQKA'.indexOf(x[0])),hi=Math.max(...rs),lo=Math.min(...rs),suited=cards[0][1]===cards[1][1],className=hi===lo?'pair':hi===12&&suited?'suited ace':hi>=8&&lo>=8?'broadway':suited&&hi>=6&&hi-lo<=2?'suited connected':'other';note('RFI_card|'+ps+'|'+className,action);if((action==='fold'&&className!=='other'&&stack>=20&&stack<=80)||(ps==='SB'&&action==='call'&&stack>=20))candidateNotes.push({type:'RFI '+ps+' '+className,act:action,stack});}}}
       if(raises===1){note('vs_open|'+ps,action);note('vs_open_stack|'+ps+'|'+bin,action);
         if(ps==='BB'&&afterOpenCalls===0){note('BB_vs_single_open',action);note('BB_vs_single_open|'+bin,action);const opener=pos(seats,+tournament[3],openers[0]);if(opener){note('BB_vs_position|'+opener,action);if(opener==='BTN'||opener==='SB'||opener==='CO'){note('BB_vs_late|'+bin,action);if(stack>=20&&stack<=80&&action==='fold'&&openSize<=2.5)candidateNotes.push({type:'BB vs '+opener,act:action,stack,openSize});}}}}
     }
     if(heroRFI&&raises===2&&!heroWas3Bet&&toCall>0){note('RFI_faced_3bet|'+ps,action);heroWas3Bet=true;}
     if(action==='call'||action==='raise'||action==='bet')heroVPIP=true;
     if(action==='raise'||action==='bet')heroPFR=true;
     heroPreActions++;
    }else{
      const hu=activeCount===2?'HU':'MW';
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
  if(action==='raise'||action==='bet'){streetAgg=name;}
  if(delta){p.put+=delta;p.tot+=delta;pot+=delta;streetMax=Math.max(streetMax,p.put);if(p.tot>p.stack+2)violations++;}
  lastAction={name,action,events};
 }
 if(!heroSeat||!heroHole||!/^([2-9TJQKA][cdhs]) ([2-9TJQKA][cdhs])$/.test(heroHole)||heroHole.slice(0,2)===heroHole.slice(3)||!hasSummary||totalPot===null){bump(quality,'incomplete');return;}
 if(unknown||violations||Math.abs(pot-totalPot)>2||Math.abs(pot-allCollected)>2){bump(quality,'unreconciled');if(unknown)bump(quality,'unknown_action');if(violations)bump(quality,'illegal_state');if(Math.abs(pot-totalPot)>2)bump(quality,'pot_mismatch');if(Math.abs(pot-allCollected)>2)bump(quality,'payout_mismatch');if((examples.unreconciled??=[]).length<6)examples.unreconciled.push({id:h[1],unknown,violations,potDiff:pot-totalPot,payoutDiff:pot-allCollected});return;}
 if(!blinds['posts small blind']||!blinds['posts big blind']){bump(quality,'missing_blind');return;}
 let ps=pos(seats,+tournament[3],'Hero');if(!ps||((ps==='SB'||ps==='BTN/SB')!==(blinds['posts small blind']==='Hero'))||((ps==='BB')!==(blinds['posts big blind']==='Hero'))){bump(quality,'position_mismatch');return;}
 bump(quality,'valid_NLH');const net=(heroCollected-heroSeat.tot)/bb,stack=heroSeat.stack/bb,bin=bins(stack);
 if(sampler){
   sampler.observeAccepted(lines);
   const result={wholeHandNetBB:+net.toFixed(4),lastStreet:heroRiverSaw?'river':heroTurnSaw?'turn':heroFlopSaw?'flop':'pre',showdown:heroShow,collectedChips:chips(heroCollected)};
   for(const candidate of pendingStudy)sampler.offer({...candidate,result});
 }
 let t=tour.get(tournament[1])??{hands:0,net:0};t.hands++;t.net+=net;tour.set(tournament[1],t);
 let month=h[4].slice(0,7);bump(months,month);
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
(async()=>{for(const file of files){let current=[];for await(const line of readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})){if(line.startsWith('CoinPoker Hand #')){finish(current);current=[line];}else if(current.length&&line.trim())current.push(line);}finish(current);}
for(const v of Object.values(groups)){v.netBB=+v.netBB.toFixed(3);v.squares=+v.squares.toFixed(3);} const g=Object.fromEntries(Object.entries(groups).filter(([k])=>!k.startsWith('pre_first|')));
if(sampler){console.log(JSON.stringify(sampler.render(studyMode,quality)));return;}
console.log(JSON.stringify({schemaVersion:1,source:'CoinPoker completed hand histories',scope:'NLH tournament chip results, not financial ROI or solver EV',quality,distinctTournamentIds:tour.size,months,groups:g,...(includeExamples?{examples}:{})}));})().catch(e=>{console.error(e.stack);process.exit(1)});
