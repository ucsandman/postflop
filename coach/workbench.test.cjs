'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync,execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {main}=require('./workbench.cjs');
const flag='--confirm-client-closed';
const cli=path.join(__dirname,'workbench.cjs');
const fixture=path.join(__dirname,'..','fixture-river.json');
const solver=path.join(__dirname,'..','target','release',process.platform==='win32'?'solver.exe':'solver');
const hand=`CoinPoker Hand #999991: NLH (1/2) 2026/01/01 12:00:00 EST
Tournament 'Fiction' '999991' 2-max Seat #1 is the button
Seat 1: Fiction (25 in chips)
Seat 2: Hero (25 in chips)
Fiction: posts small blind 1
Hero: posts big blind 2
*** HOLE CARDS ***
Dealt to Hero [Kh Kd]
Fiction: raises 3 to 5
Hero: calls 3
*** FLOP *** [Ks 7d 2c]
Hero: checks
Fiction: checks
*** TURN *** [Ks 7d 2c] [8h]
Hero: checks
Fiction: checks
*** RIVER *** [Ks 7d 2c 8h] [3d]
Hero: checks
Fiction: bets 10
Hero: calls 10
*** SHOWDOWN ***
Fiction: shows [Jc Jh]
Hero collected 30 from pot
*** SUMMARY ***
Total pot 30
`;
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'offline-review-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function save(name,data) {
    const file=path.join(dir,name);
    fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data));
    return file;
  }
  const input=save('fixture',hand+hand.replaceAll('999991','999992'));
  const run=(...args)=>execFileSync(process.execPath,[cli,flag,...args],{encoding:'utf8'});
  const packet=(name,...flags)=>save(name,execFileSync(process.execPath,
    [path.join(__dirname,'coinpoker-review.cjs'),flag,...flags,input],{encoding:'utf8'}));
  const d=packet('d','--study-decisions'), data=JSON.parse(fs.readFileSync(d));
  const grades=JSON.parse(run('template',d));
  for (const g of grades.grades) g.rationale='Unknown ![](https://invalid.example/x)';
  Object.assign(grades.grades[0],{status:'hypothesis',preferredActions:['call']});
  const g=save('g',grades);
  const l=save('l',run('lock',d,g));
  const o=packet('o','--study-outcomes'),a=packet('a');
  return {run,d,data,g,l,o,a,save};
}

test('real importer through CLI, private blind queue and offline report',t=>{
  const {run,d,data,l,o,a,save}=setup(t);
  const blind=run('queue',d);
  assert.match(blind,/2 sampled · repeated context/);
  assert.match(blind,/Kh Kd/);
  assert.doesNotMatch(blind,/Fiction|999991|Jc|Jh|showdown|collected|winner|wholeHand|2026/);
  const first=blind.split('### '+data.decisions.find(x=>x.street==='flop').id)[1].split(/##/)[0];
  assert.doesNotMatch(first,/8h|3d/);
  const report=run('report',d,l,o,a);
  assert.match(report,/9 unknown \(1 hypotheses of 10\)/);
  assert.match(report,/position BB \| 2/);
  assert.match(report,/month 2026\/01 \| 2/);
  assert.match(report,/stack 10-20bb \| 2/);
  assert.doesNotMatch(report,/https?:|!\[|<script|999991|Fiction|Jc|Jh/);
  data.decisions.reverse();
  assert.equal(run('queue',save('reverse',data)),blind);
  assert.notEqual(spawnSync(process.execPath,[cli,'queue',d]).status,0);
  assert.throws(()=>main([flag,'queue',d,o]));
  assert.throws(()=>main([flag,'queue',o]));
});

test('reject leaked context, edited receipts, impossible lines and aggregate injection',t=>{
  const {d,data,l,o,a,save}=setup(t);
  for (const change of [
    p=>p.seats[0].hole=['Jc','Jh'],p=>p.board.push('2s'),p=>p.heroCards[0]=p.board[0],
    p=>p.solver.lineChips='check,bet',p=>p.actionHistory.at(-1).actor='Winner',
    p=>p.actionHistory[0].token='https://invalid.example',p=>p.solver.board.reverse(),
    p=>p.cohort+='|showdown',p=>p.seats.push({...p.seats[0],position:'CO'}),
    p=>p.actionHistory.at(-1).street='pre',p=>p.solver.startingPotChips++
  ]) {
    const corrupted=structuredClone(data);
    change(corrupted.decisions.find(x=>x.street==='river' && x.toCallChips));
    assert.throws(()=>main([flag,'queue',save('bad',corrupted)]));
  }
  for (const [file,key] of [[l,'decisionDigest'],[l,'reviewDigest'],[d,'datasetDigest'],[o,'pairingDigest']]) {
    const changed=JSON.parse(fs.readFileSync(file));
    changed[key]='0'.repeat(64);
    assert.throws(()=>main([flag,'report',...[d,l,o,a].map(x=>x===file?save('bad',changed):x)]));
  }
  const aggregate=JSON.parse(fs.readFileSync(a));
  aggregate.groups['month|![x](https://invalid.example)']=aggregate.groups.overall;
  assert.throws(()=>main([flag,'report',d,l,o,save('bad',aggregate)]));
});

test('native saved-tree evidence requires exact model, combo, action and reach',
  {skip:!fs.existsSync(solver)},t=>{
  const {run,d,data,l,o,a,save}=setup(t);
  const river=data.decisions.find(x=>x.street==='river' && !x.toCallChips);
  const model={id:river.id,solution:fixture,sha256:createHash('sha256').update(fs.readFileSync(fixture)).digest('hex'),
    engineVersion:'0.1.0',formatVersion:1,oopRange:'KK,A4s,A5s',ipRange:'TT,JJ',payoff:'chips'};
  const output=run('report',d,l,o,a,save('batch',[model]));
  assert.match(output,/conditional EV 5\./);
  assert.match(output,/spread unknown/);
  const facing=data.decisions.find(x=>x.street==='river' && x.toCallChips);
  const both=run('report',d,l,o,a,save('batch',[model,{...model,id:facing.id}]));
  assert.match(both,/conditional EV 15 chips/);
  const evaluate=(patch={},outcomes=o)=>main([flag,'report',d,l,outcomes,a,save('batch',[{...model,...patch}])]);
  for (const patch of [{id:data.decisions.find(x=>x.street==='pre').id},{payoff:'PKO'},{payoff:'ICM'},
    {oopRange:''},{ipRange:'AA'},{formatVersion:3},{engineVersion:'0.9.1'},{sha256:'0'.repeat(64)},
    {id:data.decisions.find(x=>x.street==='turn').id}]) assert.throws(()=>evaluate(patch));
  const changed=JSON.parse(fs.readFileSync(o));
  Object.assign(changed.outcomes.find(x=>x.id===river.id).chosen,{action:'bet',chipsAdded:9,streetTotalChips:9});
  assert.throws(()=>evaluate({},save('changed',changed)),/exact action/);
  const altered=JSON.parse(fs.readFileSync(fixture));
  altered.meta.exploitability_pct_of_pot=25;
  const solution=save('unconverged',altered);
  assert.throws(()=>evaluate({solution,sha256:createHash('sha256').update(fs.readFileSync(solution)).digest('hex')}),/unconverged/);
});
