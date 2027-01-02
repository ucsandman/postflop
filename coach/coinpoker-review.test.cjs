'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const cli=path.join(__dirname,'coinpoker-review.cjs');
function run(t,contents,examples=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'completed-hands-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const fixture=path.join(dir,'fictional.txt');fs.writeFileSync(fixture,contents);
 const flags=Array.isArray(examples)?examples:examples?['--v2','--examples','--confirm-client-closed']:['--v2'];
 const args=[cli,...flags,fixture];
 const r=spawnSync(process.execPath,args,{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(fs.readFileSync(fixture,'utf8'),contents);
 return JSON.parse(r.stdout);
}
const A=String.raw`CoinPoker Hand #1: NLH (50/100/10) 2026/01/01 12:00:00 EST
Tournament 'Fictional Private Study' '1' 3-max Seat #1 is the button
Seat 1: Hero (3,000 in chips)
Seat 2: fictional-SB (3,000 in chips)
Seat 3: fictional-BB (3,000 in chips)
Hero: posts ante 10
fictional-SB: posts ante 10
fictional-BB: posts ante 10
fictional-SB: posts small blind 50
fictional-BB: posts big blind 100
*** HOLE CARDS ***
Dealt to Hero [As 2s]
Hero: raises 100 to 200
fictional-SB: folds
fictional-BB: folds
Hero: RETURN 100
*** SHOWDOWN ***
Hero collected 280 from pot
*** SUMMARY ***
Total pot 280
Board [ ]
`;
const B=String.raw`CoinPoker Hand #2: NLH (50/100/10) 2026/01/01 12:00:00 EST
Tournament 'Fictional Private Study' '2' 3-max Seat #1 is the button
Seat 1: fictional-BTN (3,000 in chips)
Seat 2: fictional-SB (3,000 in chips)
Seat 3: Hero (3,000 in chips)
fictional-BTN: posts ante 10
fictional-SB: posts ante 10
Hero: posts ante 10
fictional-SB: posts small blind 50
Hero: posts big blind 100
*** HOLE CARDS ***
Dealt to Hero [Qs Js]
fictional-BTN: raises 100 to 200
fictional-SB: folds
Hero: calls 100
*** FLOP *** [Jd 5c 2d]
Hero: checks
fictional-BTN: checks
*** TURN *** [Jd 5c 2d] [4h]
Hero: checks
fictional-BTN: checks
*** RIVER *** [Jd 5c 2d 4h] [7h]
Hero: checks
fictional-BTN: bets 200
Hero: calls 200
*** SHOWDOWN ***
fictional-BTN: shows [Ac Ad] (One Pair)
Hero: shows [Qs Js] (One Pair)
fictional-BTN collected 880 from pot
*** SUMMARY ***
Total pot 880
Board [ Jd 5c 2d 4h 7h ]
`;
const C=String.raw`CoinPoker Hand #3: NLH (50/100/10) 2026/01/01 12:00:00 EST
Tournament 'Fictional HU Practice' '3' 2-max Seat #1 is the button
Seat 1: fictional-SB (2,000 in chips)
Seat 2: Hero (1,000 in chips)
fictional-SB: posts ante 10
Hero: posts ante 10
fictional-SB: posts small blind 50
Hero: posts big blind 100
*** HOLE CARDS ***
Dealt to Hero [Ah Kh]
fictional-SB: raises 100 to 200
Hero: ALLIN 890
fictional-SB: folds
Hero: RETURN 790
*** SHOWDOWN ***
Hero collected 420 from pot
*** SUMMARY ***
Total pot 420
`;
test('unopened BTN raise, pot and payout in hundredths; output aggregate-only by default',t=>{
 const d=run(t,A);
 assert.equal(d.schemaVersion,2);assert.equal(d.quality.valid_NLH,1);
 assert.equal(d.groups['RFI|BTN'].actions.raise,1);
 assert.equal(d.groups.overall.netBB,1.7);assert.equal(d.groups.overall.vpip,1);
 assert.equal(d.groups.overall.pfr,1);assert.equal(d.examples,undefined);
 assert.ok(!JSON.stringify(d).includes('fictional-SB'));
});
test('single open, BB call and closed HU river call accounting',t=>{
 const d=run(t,B);
 assert.equal(d.quality.valid_NLH,1);
 assert.equal(d.groups['BB_vs_single_open'].actions.call,1);
 assert.equal(d.groups['BB_vs_position|BTN'].n,1);
 assert.equal(d.groups.overall.netBB,-4.1);
 assert.equal(d.groups['river_closed_call|35-75%'].netBB,-2);
 assert.equal(d.groups.overall.showdown,1);
});
test('incremental ALLIN amount and uncalled return, heads-up seat mapping',t=>{
 const d=run(t,C);
 assert.equal(d.quality.valid_NLH,1);
 assert.equal(d.groups.overall.allin,1);
 assert.equal(d.groups.overall.netBB,2.1);
 assert.equal(d.groups['BB_vs_single_open'].actions.raise,1);
});
test('duplicates, unsupported variants and pot mismatch are excluded',t=>{
 const malformed=A.replace('#1:', '#4:').replace('Total pot 280','Total pot 281');
 const plo=A.replace('#1: NLH','#5: PLO 4');
 const d=run(t,[A,A,malformed,plo].join('\n\n'),true);
 assert.equal(d.quality.headers,4);
 assert.equal(d.quality.duplicate,1);
 assert.equal(d.quality.valid_NLH,1);
 assert.equal(d.quality.unreconciled,1);
 assert.equal(d.quality.pot_mismatch,1);
 assert.equal(d.quality['unsupported_PLO 4'],1);
 assert.equal(d.examples.unreconciled[0].id,'4');
});
test('rejects extra unknown action instead of silently claiming hands validated',t=>{
 const malformed=A.replace('Hero: raises 100 to 200','Hero: phantom action\nHero: raises 100 to 200');
 const d=run(t,malformed);
 assert.equal(d.quality.valid_NLH,undefined);
 assert.equal(d.quality.unknown_action,1);
});
const D=String.raw`CoinPoker Hand #9: NLH (50/100/10) 2026/01/01 12:00:00 EST
Tournament 'Fictional Limped Pot' '9' 4-max Seat #2 is the button
Seat 1: fictional-CO (3,000 in chips)
Seat 2: fictional-BTN (3,000 in chips)
Seat 3: fictional-SB (3,000 in chips)
Seat 4: Hero (3,000 in chips)
fictional-CO: posts ante 10
fictional-BTN: posts ante 10
fictional-SB: posts ante 10
Hero: posts ante 10
fictional-SB: posts small blind 50
Hero: posts big blind 100
*** HOLE CARDS ***
Dealt to Hero [As 3s]
fictional-CO: calls 100
fictional-BTN: raises 100 to 200
fictional-SB: folds
Hero: folds
fictional-CO: folds
fictional-BTN: RETURN 100
*** SHOWDOWN ***
fictional-BTN collected 390 from pot
*** SUMMARY ***
Total pot 390
`;
const decisions=['--study-decisions','--confirm-client-closed'];
const outcomes=['--study-outcomes','--confirm-client-closed'];
test('blind sample and separate outcomes join by opaque ID, with no decision or future-card leakage',t=>{
 // With the default seed, hand 5 supplies the flop and hand 4 the river.
 // Keep their runouts distinct so the river packet cannot reveal the flop hand's future.
 const flopHand=B.replace('#2:', '#5:');
 const riverHand=B.replace('#2:', '#4:').replaceAll('Qs Js','Qh Jh')
   .replaceAll('4h','6s').replaceAll('7h','9c');
 const history=[A,flopHand,riverHand,C].join('\n\n');
 const d=run(t,history,decisions);
 const o=run(t,history,outcomes);
 assert.equal(d.mode,'decisions');assert.equal(o.mode,'outcomes');
 assert.equal(d.outcomes,undefined);assert.equal(o.decisions,undefined);
 assert.deepEqual(d.decisions.map(x=>x.id),o.outcomes.map(x=>x.id));
 assert.equal(d.pairingDigest,o.pairingDigest);assert.equal(d.datasetDigest,o.datasetDigest);
 const json=JSON.stringify(d);
 for(const forbidden of ['sourceHandId','wholeHandNetBB','lastStreet','collectedChips','showdown','chosen','fictional-BTN','fictional-SB','fictional-BB','Ac","Ad','Fictional Private Study']){
   assert.ok(!json.includes(forbidden),forbidden);
 }
 const btn=d.decisions.find(x=>x.cohort.startsWith('unopened|BTN'));
 assert.deepEqual(btn.heroCards,['As','2s']);assert.deepEqual(btn.actionHistory,[]);
 assert.equal(btn.solver.reason,'preflop_not_supported');
 const answer=o.outcomes.find(x=>x.id===btn.id);
 assert.equal(answer.sourceHandId,'1');assert.equal(answer.chosen.action,'raise');
 assert.equal(answer.result.wholeHandNetBB,1.7);
 const flop=d.decisions.find(x=>x.street==='flop'&&x.heroCards[0]==='Qs');
 assert.equal(o.outcomes.find(x=>x.id===flop.id).sourceHandId,'5');
 assert.deepEqual(flop.board,['Jd','5c','2d']);
 assert.ok(!JSON.stringify(flop).includes('"4h"'));assert.ok(!JSON.stringify(flop).includes('"7h"'));
 assert.equal(flop.solver.status,'requires_explicit_model');assert.equal(flop.solver.heroRole,'OOP');
 const river=d.decisions.find(x=>x.street==='river'&&x.toCallChips===200&&x.heroCards[0]==='Qh');
 assert.equal(o.outcomes.find(x=>x.id===river.id).sourceHandId,'4');
 assert.deepEqual(river.board,['Jd','5c','2d','6s','9c']);
 assert.equal(river.solver.lineChips,'check,bet:200');
 assert.equal(river.solver.startingPotChips,480);
 assert.equal(river.solver.effectiveStackChips,2790);
 assert.equal(river.potBeforeDecisionChips,680);
 assert.equal(river.effectiveRemainingBB,25.9);
 assert.equal(river.actionHistory.filter(x=>x.street==='river').length,2);
 assert.equal(o.outcomes.find(x=>x.id===river.id).chosen.action,'call');
});
test('clean BB cohort excludes limpers and uses effective stack, not hero nominal stack',t=>{
 const d=run(t,[B,C,D].join('\n\n'),decisions);
 assert.equal(d.quality.valid_NLH,3);
 const clean=d.decisions.filter(x=>x.cohort.startsWith('clean_bb_vs_open'));
 assert.equal(clean.length,2);
 assert.ok(clean.some(x=>x.cohort==='clean_bb_vs_open|BTN/SB|<=10|<=2'));
 assert.ok(clean.some(x=>x.cohort==='clean_bb_vs_open|BTN|20-40|<=2'));
 assert.ok(!d.decisions.some(x=>x.heroCards.join(' ')==='As 3s'));
 const short=clean.find(x=>x.cohort.includes('BTN/SB'));
 assert.equal(short.heroStackBehindChips,890);assert.equal(short.effectiveRemainingBB,8.9);
});
test('stable sampled IDs across input order, one tournament per stratum, bounded selection',t=>{
 const sameTournament=A.replace('#1:','#21:');
 const different=A.replace('#1:','#22:').replace("'1' 3-max","'22' 3-max");
 const third=A.replace('#1:','#23:').replace("'1' 3-max","'23' 3-max");
 const a=[...decisions,'--study-seed=fictional','--study-limit=2','--study-max=2'];
 const first=run(t,[A,sameTournament,different,third].join('\n\n'),a);
 const rev=run(t,[third,different,sameTournament,A].join('\n\n'),a);
 assert.deepEqual(first,rev);
 assert.equal(first.decisions.length,2);
 const answers=run(t,[A,sameTournament,different,third].join('\n\n'),[...outcomes,'--study-seed=fictional','--study-limit=2','--study-max=2']);
 const ids=answers.outcomes.map(x=>x.sourceHandId);
 assert.ok(!(ids.includes('1')&&ids.includes('21')));
 assert.deepEqual(first.decisions.map(x=>x.id),answers.outcomes.map(x=>x.id));
});
test('rejected hands and unsupported games never enter the study sample',t=>{
 const d=run(t,[A,A.replace('#1:','#18:').replace('Total pot 280','Total pot 281'),A.replace('#1: NLH','#33: PLO 4')].join('\n\n'),decisions);
 assert.equal(d.decisions.length,1);
 assert.equal(d.quality.unreconciled,1);
 assert.equal(d.quality['unsupported_PLO 4'],1);
});
test('study output requires explicit closed-client acknowledgment and incompatible flags fail',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'completed-hands-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const f=path.join(dir,'fictional.txt');fs.writeFileSync(f,A);
 for(const args of [
 ['--study-decisions'],
 ['--examples'],
 ['--study-decisions','--study-outcomes','--confirm-client-closed'],
 ['--study-decisions','--examples','--confirm-client-closed'],
 ['--study-decisions','--confirm-client-closed','--study-limit=999'],
 ]){
  const r=spawnSync(process.execPath,[cli,...args,f],{encoding:'utf8'});
  assert.equal(r.status,2,r.stderr);
  assert.equal(r.stdout,'');
 }
});

test('pairing receipt changes if accepted hand content changes while IDs are unchanged',t=>{
 const before=run(t,A,decisions);
 const after=run(t,A.replace('12:00:00','12:01:00'),outcomes);
 assert.equal(before.decisions[0].id,after.outcomes[0].id);
 assert.notEqual(before.datasetDigest,after.datasetDigest);
 assert.notEqual(before.pairingDigest,after.pairingDigest);
});

test('receipt covers original bytes, duplicate overlap, unknown formats and missing inputs privately',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'receipt-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bad=A.replace('#1:', '#77:').replace('Hero: raises','Hero: checks\nHero: raises')
   .replace('Total pot 280','Total pot 281').replace('collected 280','collected 270');
 const bytes='\uFEFF'+A.replaceAll('\n','\r\n');
 const paths=[bytes,A+bad+B.replace('NLH','private-name')+'CoinPoker Hand #oops\n','garbage',''].map((s,i)=>{
   const file=path.join(dir,'private-name'+i);
   fs.writeFileSync(file,s);return file;
 });
 paths.push(path.join(dir,'private-name-missing'));
 const r=spawnSync(process.execPath,[cli,'--v2',...paths],{encoding:'utf8'});
 assert.equal(r.status,1);
 assert.doesNotMatch(r.stdout+r.stderr,/private-name|fictional|As 2s|#77/);
 const {coverage:c}=JSON.parse(r.stdout);
 assert.deepEqual(c.files.map(x=>x.status),['read','read','unrecognized','empty','missing']);
 assert.equal(c.files[0].bytes,Buffer.byteLength(bytes));
 assert.equal(c.files[0].sha256,require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual([c.headers,c.unique,c.duplicates,c.unidentified,c.accepted,c.quarantined,c.unsupported],[5,3,1,1,1,2,1]);
 assert.equal(c.files[1].duplicates,1);
 assert.equal(c.reasonCombinations['illegal_state+payout_mismatch+pot_mismatch'],1);
});
test('oversize, date and incomplete quarantines recover at next header',t=>{
 const d=run(t,A.replace('Hero: raises','x'.repeat(300000)+'\nHero: raises')+
   B.replace('01/01','02/30')+C.split('*** SUMMARY')[0]+D);
 assert.deepEqual(d.coverage.reasons,{oversized:1,invalid_date:1,incomplete:1});
 assert.equal(d.coverage.accepted,1);
});
test('clean first response, HU effective after antes and multiway with callers',t=>{
 const short=B.replace('fictional-BTN (3,000','fictional-BTN (1,010');
 const multi=B.replace('#2:', '#33:').replace('fictional-SB: folds','fictional-SB: calls 150')
   .replaceAll('Hero: checks','fictional-SB: checks\nHero: checks')
   .replace('Hero: calls 200','fictional-SB: calls 200\nHero: calls 200').replaceAll('880','1230');
 const {groups:g}=run(t,short+multi+D+C);
 assert.equal(g['clean_open_faced|BB|20-40bb|<=10bb|2|<=0.1bb|BTN|<=2'].actions.call,1);
 assert.equal(g['open_faced|BB|20-40bb|unknown|3|<=0.1bb|BTN|<=2'].n,2);
 assert.equal(Object.keys(g).filter(k=>k.startsWith('clean_open_faced|')).length,2);
 assert.equal(g['three_bet_response|BB'].actions.raise,1);
 assert.equal(g['saw_flop|MW'].n,1);
 assert.equal(g['saw_flop|HU'].n,1);
 assert.equal(g['street_response|river|MW|MW|<=35%'].actions.call,1);
 assert.equal(g['street_response|river|HU|HU|35-75%'].actionNet.call,-4.1);
 assert.equal(g['river_closed_call|35-75%'].netBB,-2);
});
test('opener faces three-bet and folds, own bet fraction uses pot before bet',t=>{
 const raised=A.replace('fictional-BB: folds\nHero: RETURN 100','fictional-BB: raises 300 to 500\nHero: folds\nfictional-BB: RETURN 300')
   .replace('Hero collected','fictional-BB collected').replaceAll('280','480');
 const bet=B.replace('Hero: checks\nfictional-BTN: bets 200\nHero: calls 200','Hero: bets 200\nfictional-BTN: calls 200');
 const {groups:g}=run(t,raised+bet);
 assert.equal(g['opener_faced_three_bet|BTN|20-40bb|20-40bb|2|<=0.1bb'].actions.fold,1);
 assert.equal(g['hero_bet_size|river|HU|35-75%'].n,1);
});
test('tournament deletion recomputes hand-weighted rates and dates across months',t=>{
 const d=run(t,A+A.replace('#1:', '#91:')+B.replace('01/01','03/02'));
 assert.equal(d.coverage.firstDate,'2026/01/01');
 assert.equal(d.coverage.lastDate,'2026/03/02');
 assert.deepEqual(d.coverage.acceptedMonths,{'2026/01':2,'2026/03':1});
 const {rollups,hypotheses}=d.clusters;
 assert.deepEqual(rollups.overall.omitOneTournamentBB100,[-410,170]);
 assert.equal(rollups.overall.observedBB100,-23.3333);
 assert.equal(rollups['month|2026/01'].omitOneTournamentBB100,null);
 assert.equal(hypotheses[0].group,'position_start|BB|20-40bb');
 assert.equal(hypotheses[0].evidence.hands,1);
 const v1=run(t,A,['--v1']);
 assert.equal(v1.schemaVersion,1);assert.equal(v1.coverage,undefined);
 assert.equal(v1.groups['position_start|BTN|20-40bb'],undefined);
});

const corruptions=[
 ['blind mismatch',A.replace('50/100/10','25/50/10')],
 ['card collision',B.replaceAll('Jd','Qs')],
 ['folded recipient',A.replace('Hero collected','fictional-SB collected')],
 ['incomplete ALLIN',C.replace('1,000 in chips','1,100 in chips')],
 ['junk suffix',B.replace('calls 100','calls 100oops')],
 ['raise arithmetic',A.replace('raises 100','raises 150')],
 ['missing response',B.replace('Hero: calls 100\n','').replaceAll('880','780')],
];
for(const [reason,hand] of corruptions)test('quarantine '+reason,t=>{
 const result=run(t,hand);
 assert.equal(result.coverage.quarantined,1);
 assert.equal(result.groups.overall,undefined);
});

test('fractional stakes, ante-adjusted short blind and separate main/side awards reconcile',t=>{
 const fractional=A.replace('50/100/10','0.25/0.50/0.05')
   .replaceAll('ante 10','ante 0.05').replace('blind 50','blind 0.25').replace('blind 100','blind 0.50')
   .replace('raises 100 to 200','raises 0.50 to 1.00').replace('RETURN 100','RETURN 0.50')
   .replaceAll('280','1.40');
 const side=B.replace('fictional-SB (3,000','fictional-SB (160').replace('fictional-SB: folds','fictional-SB: ALLIN 100')
   .replace('fictional-BTN collected 880 from pot','fictional-SB collected 480 from main pot\nfictional-BTN collected 500 from side pot #1')
   .replace('Total pot 880','Total pot 980');
 const short=B.replace('#2:', '#31:').replace('Hero (3,000','Hero (80').replace('blind 100','blind 70')
   .replace('Hero: calls 100','fictional-BTN: RETURN 130')
   .replaceAll(/^(?:Hero|fictional-BTN): (?:checks|bets 200|calls 200)\n/gm,'').replaceAll('880','220');
 const d=run(t,fractional+side+short);
 assert.equal(d.coverage.accepted,3,JSON.stringify(d.quality));
 assert.equal(d.groups.overall.netBB,-3.2);
});
test('aggregate and packet digests cover only unique accepted content across modes and order',t=>{
 const unsupported=C.replace('NLH','private-label-As-789');
 const v1=run(t,A+B,[]),v2=run(t,B+A+A+unsupported),blind=run(t,A+B,decisions);
 assert.equal(v1.schemaVersion,1);
 assert.match(v2.datasetDigest,/^[a-f0-9]{64}$/);
 assert.equal(v1.datasetDigest,blind.datasetDigest);
 assert.equal(v2.datasetDigest,blind.datasetDigest);
 assert.notEqual(v2.datasetDigest,run(t,A+B.replace('12:00:00','13:00:00')).datasetDigest);
 assert.equal(v2.quality.unsupported_other,1);
 assert.doesNotMatch(JSON.stringify(v2),/private-label|fictional-|As 2s|Qs Js|sourceHandId|Fictional Private/);
});
test('quarantined hands never enter blind packets or the dataset receipt',t=>{
 const bad=corruptions.map(([,hand],i)=>hand.replace(/Hand #\d+:/,'Hand #'+(100+i)+':')).join('');
 const packet=run(t,bad+A,decisions);
 assert.equal(packet.quality.valid_NLH,1);
 assert.equal(packet.datasetDigest,run(t,A).datasetDigest);
 assert.equal(packet.decisions.length,1);
});
test('ambiguous formats stay out of the accepted dataset',t=>{
 const mutations=[
   A.replace('posts ante 10','posts ante 11'),
   B.replace('calls 100','calls 100 extra'),
   B.replace('880 from pot','880junk from pot'),
   B.replace('[Jd 5c 2d] [4h]','[Jd 5c 2d] [Jd]'),
   B.replace('Hero: calls 200\n','').replaceAll('880','680'),
   B.replace('*** RIVER ***','*** SECOND RIVER ***'),
 ];
 const d=run(t,mutations.map((hand,i)=>hand.replace(/Hand #\d+:/,'Hand #'+(200+i)+':')).join(''));
 assert.equal(d.coverage.quarantined,mutations.length);
 assert.equal(d.coverage.reasons.ambiguous_ante,1);
 assert.ok(d.coverage.reasons.open_round>=1);
});

test('folded seats cannot reclaim matched chips, even with adjusted pot and payout',t=>{
 const folded=A.replace('Hero: RETURN 100','Hero: RETURN 100\nfictional-BB: RETURN 100').replaceAll('280','180');
 const result=run(t,folded);
 assert.equal(result.coverage.quarantined,1);
 assert.equal(result.quality.illegal_state,1);
});
test('pot tolerance cannot authorize even a one-hundredth stack overrun',t=>{
 const stack=amount=>B.replace('Hero (3,000','Hero ('+amount);
 assert.equal(run(t,stack('410.00')).coverage.accepted,1);
 assert.equal(run(t,stack('409.99')).quality.illegal_state,1);
});

test('blind quality retains known validation faults while suppressing private game labels',t=>{
 const blind=run(t,A+B.replaceAll('Jd','Qs')+C.replace('NLH','private-game-label'),decisions);
 assert.equal(blind.quality.invalid_cards,1);
 assert.equal(blind.quality.unsupported_other,1);
 assert.doesNotMatch(JSON.stringify(blind),/private-game-label/);
});

// All three forced posts leave no chips behind. The blind seats have
// already paid their antes, and only Hero has a voluntary decision.
const forced=String.raw`CoinPoker Hand #701: NLH (0.25/0.50/0.05) 2031/04/12 14:00:00 EST
Tournament 'Fictional Fractional Posts' '701' 4-max Seat #1 is the button
Seat 1: FictionButton (0.03 in chips)
Seat 2: FictionSmall (0.22 in chips)
Seat 3: FictionBig (0.22 in chips)
Seat 4: Hero (9.75 in chips)
FictionButton: posts ante 0.03 ALLIN
FictionSmall: posts ante 0.05
FictionBig: posts ante 0.05
Hero: posts ante 0.05
FictionSmall: posts small blind 0.17 ALLIN
FictionBig: posts big blind 0.17 ALLIN
*** HOLE CARDS ***
Dealt to Hero [8c 8h]
Hero: calls 0.17
*** FLOP *** [8d 5c 3h]
*** TURN *** [8d 5c 3h] [4c]
*** RIVER *** [8d 5c 3h 4c] [Ts]
*** SHOWDOWN ***
Hero collected 0.69 from pot
*** SUMMARY ***
Total pot 0.69
`;
test('annotated fractional ante and short blinds reconcile like their plain equivalents',t=>{
 const plain=run(t,forced.replaceAll(' ALLIN',''));
 assert.equal(plain.coverage.accepted,1);
 const annotated=run(t,forced);
 const spelled=run(t,forced.replace('0.03 ALLIN','0.03 and is all-in')
   .replace('0.17 ALLIN','0.17 all in').replace('0.17 ALLIN','0.17 all-in'));
 assert.deepEqual(spelled.groups,plain.groups);
 assert.equal(annotated.coverage.accepted,1);
 assert.deepEqual(annotated.groups,plain.groups);
 assert.equal(annotated.groups.overall.netBB,0.94);
 assert.notEqual(annotated.datasetDigest,plain.datasetDigest);
});
test('an annotated forced post must consume exactly the remaining stack',t=>{
 const cases=[
   ['FictionButton','0.03','0.02','0.04'],
   ['FictionSmall','0.22','0.21','0.23'],
   ['FictionBig','0.22','0.21','0.23']
 ].flatMap(([name,original,less,more])=>[less,more].map(stack=>
   forced.replace(name+' ('+original,name+' ('+stack)));
 const d=run(t,cases.map((hand,i)=>hand.replace('#701:','#'+(710+i)+':')).join(''));
 assert.equal(d.coverage.quarantined,6);
 assert.equal(d.quality.allin_mismatch,6);
});
test('forced-post annotation cannot excuse junk, invalid amounts or annotated calls',t=>{
 const cases=['0.03 ALLIN junk','0.03 and is all-in junk','0.03 all_in','0.03 is ALLIN','0.03 ALLIN ALLIN','0.03junk ALLIN','0.030 ALLIN','0.03  ALLIN','0.03 ALLIN ']
   .map(token=>forced.replace('0.03 ALLIN',token));
 cases.push(forced.replace('calls 0.17','calls 0.17 ALLIN'));
 const d=run(t,cases.map((hand,i)=>hand.replace('#701:','#'+(730+i)+':')).join(''));
 assert.equal(d.coverage.quarantined,cases.length);
 assert.equal(d.quality.invalid_amount,cases.length);
});

test('a valid full post with chips behind cannot be labelled all-in',t=>{
 const cases=['Hero: posts ante 10','fictional-SB: posts small blind 50','fictional-BB: posts big blind 100']
   .map((post,i)=>A.replace('#1:','#'+(760+i)+':').replace(post,post+' ALLIN'));
 const d=run(t,cases.join(''));
 assert.equal(d.coverage.accepted,0);
 assert.deepEqual(d.coverage.reasonCombinations,{allin_mismatch:3});
});
