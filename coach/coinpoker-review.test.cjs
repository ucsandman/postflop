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
 const args=[cli,...(examples?['--examples']:[]),fixture];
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
 assert.equal(d.schemaVersion,1);assert.equal(d.quality.valid_NLH,1);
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
