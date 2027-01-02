'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {lock,unblind}=require('./grade-review.cjs');
const {spawnSync}=require('node:child_process');
const path=require('path');
const A='1'.repeat(64), B='2'.repeat(64), C='3'.repeat(64), pair='f'.repeat(64), dataset='d'.repeat(64);
const decisions={schemaVersion:1,mode:'decisions',pairingDigest:pair,datasetDigest:dataset,decisions:[
 {id:A,cohort:'unopened|BTN|20-40',street:'pre',heroCards:['Ah','2h']},
 {id:B,cohort:'headsup|river|OOP|facing_bet|10-20',street:'river',board:['Ad','3h','7c','8c','Kd']},
 {id:C,cohort:'headsup|turn|IP|unbet|10-20',street:'turn'}
]};
const grades={schemaVersion:1,pairingDigest:pair,grades:[
 {id:A,status:'hypothesis',preferredActions:['raise'],rationale:'Study opening range; exact ICM unknown.',assumptions:['chip model']},
 {id:B,status:'hypothesis',preferredActions:['call'],rationale:'Compare range assumptions.',assumptions:['opponent range unknown']},
 {id:C,status:'unknown',preferredActions:[],rationale:'No supported model or ranges.',assumptions:[]}
]};
const outcomes={schemaVersion:1,mode:'outcomes',datasetDigest:dataset,pairingDigest:pair,outcomes:[
 {id:A,sourceHandId:'101',chosen:{action:'fold',allin:false,chipsAdded:0},result:{wholeHandNetBB:-0.1}},
 {id:B,sourceHandId:'102',chosen:{action:'call',allin:false,chipsAdded:100},result:{wholeHandNetBB:4}},
 {id:C,sourceHandId:'103',chosen:{action:'check',allin:false,chipsAdded:0},result:{wholeHandNetBB:0}}
]};
test('lock and unblind separate private files; agreement is descriptive only',()=>{
 const sealed=lock(decisions,grades);
 assert.equal(sealed.mode,'locked_review');assert.equal(sealed.reviewDigest.length,64);
 const encoded=JSON.stringify(sealed);
 for(const k of ['sourceHandId','wholeHandNetBB','chosen','actualAction','collectedChips'])assert.ok(!encoded.includes(k));
 const result=unblind(sealed,outcomes);
 assert.deepEqual(result.total,{sampled:3,unknown:1,agreement:1,disagreement:1});
 assert.equal(result.rows.find(x=>x.id===A).category,'disagreement');
 assert.equal(result.rows.find(x=>x.id===B).category,'agreement');
 assert.equal(result.rows.find(x=>x.id===C).category,'unknown');
 assert.match(result.notice,/Not solver-proven errors/);
});
test('grade IDs exhaustive and unique; reject outcomes disguised in grades',()=>{
 assert.throws(()=>lock(decisions,{...grades,grades:grades.grades.slice(0,2)}),/every decision/);
 assert.throws(()=>lock(decisions,{...grades,grades:[grades.grades[0],grades.grades[0],grades.grades[2]]}),/duplicate/);
 const withResult=structuredClone(grades);withResult.grades[0].wholeHandNetBB=99;
 assert.throws(()=>lock(decisions,withResult),/unexpected/);
 const bogus=structuredClone(grades);bogus.grades[2].preferredActions=['fold'];
 assert.throws(()=>lock(decisions,bogus),/unknown must not/);
});
test('receipt mismatch and tampered locked review fail closed',()=>{
 const sealed=lock(decisions,grades);
 assert.throws(()=>unblind(sealed,{...outcomes,pairingDigest:'e'.repeat(64)}),/receipt mismatch/);
 assert.throws(()=>unblind(sealed,{...outcomes,outcomes:outcomes.outcomes.slice(1)}),/every locked/);
 const tampered=structuredClone(sealed);tampered.grades[0].preferredActions=['fold'];
 assert.throws(()=>unblind(tampered,outcomes),/digest changed/);
});
test('all-in preference matches normalized all-in action but not ordinary raise',()=>{
 const g=structuredClone(grades);g.grades[0].preferredActions=['allin'];
 const o=structuredClone(outcomes);o.outcomes[0].chosen={action:'raise',allin:true,chipsAdded:100};
 const sealed=lock(decisions,g);
 assert.equal(unblind(sealed,o).rows.find(x=>x.id===A).category,'agreement');
 o.outcomes[0].chosen.allin=false;
 assert.equal(unblind(sealed,o).rows.find(x=>x.id===A).category,'disagreement');
});
test('CLI requires explicit offline acknowledgment',()=>{
 const r=spawnSync(process.execPath,[path.join(__dirname,'grade-review.cjs'),'lock','not-read.json','not-read.json'],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,/Close the poker client/);assert.equal(r.stdout,'');
});
