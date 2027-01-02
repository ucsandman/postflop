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
function setup(t,fixtureText) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'offline-review-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function save(name,data) {
    const file=path.join(dir,name);
    fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data));
    return file;
  }
  const input=save('fixture',fixtureText??[999991,999992,999993,999995,999996,1000000].map(id=>hand.replaceAll('999991',String(id))).join(''));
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
  return {run,d,data,g,l,o,a,save,packet};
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
  assert.match(report,/5 unknown \(1 hypotheses of 6\)/);
  assert.match(report,/position BB \| 6/);
  assert.match(report,/month 2026\/01 \| 6/);
  assert.match(report,/stack 10-20bb \| 6/);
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
  assert.throws(()=>evaluate({},save('changed',changed)),/outcome content/);
  const unavailable=setup(t,hand.replaceAll('999991','999992').replace('Hero: checks\nFiction: bets 10\nHero: calls 10','Hero: bets 9\nFiction: calls 9').replaceAll(' 30',' 28'));
  const tree=save('off-tree',[{...model,id:unavailable.data.decisions[0].id}]);
  assert.throws(()=>main([flag,'report',unavailable.d,unavailable.l,unavailable.o,unavailable.a,tree]),/exact action/);
  const altered=JSON.parse(fs.readFileSync(fixture));
  altered.meta.exploitability_chips=10;
  const inconsistent=save('inconsistent',altered);
  assert.throws(()=>evaluate({solution:inconsistent,sha256:createHash('sha256').update(fs.readFileSync(inconsistent)).digest('hex')}),/Inconsistent/);
  altered.meta.exploitability_pct_of_pot=25;
  const solution=save('unconverged',altered);
  assert.throws(()=>evaluate({solution,sha256:createHash('sha256').update(fs.readFileSync(solution)).digest('hex')}),/unconverged/);
});

test('one blind spot per hand, safe quality labels and deterministic street coverage',t=>{
  const unsupported=hand.replace('#999991: NLH','#555555: PrivateLabel');
  const {data,o,run,d,l,a}=setup(t,hand+unsupported);
  assert.equal(data.decisions.length,1);
  assert.equal(data.quality.unsupported_other,1);
  assert.doesNotMatch(JSON.stringify(data),/PrivateLabel|555555|999991|Fiction|3d|8h|Jc|Jh|chosen/);
  assert.match(run('report',d,l,o,a),/1 hypotheses of 1/);
  const {StudySampler}=require('./study-sampler.cjs');
  const seen=new Set();
  for(let i=0;i<64;i++){
    const sampler=new StudySampler({seed:'fixture'+i});
    for(let ordinal=1;ordinal<=5;ordinal++)sampler.offer({handId:'1',tournamentId:'1',ordinal,
      packet:{street:'river'},cohort:'same',chosen:{action:'check'},result:{}});
    const rows=sampler.render('outcomes',{}).outcomes;
    assert.equal(rows.length,1);
    seen.add(rows[0].decisionOrdinal);
  }
  assert.equal(seen.size,5);
});

test('fractional chips preserve importer rounding at half a ten-thousandth BB',t=>{
  const small=hand.replace('(1/2)','(0.16/0.32)').replaceAll('(25 in chips)','(2.13 in chips)')
    .replace('small blind 1','small blind 0.16').replace('big blind 2','big blind 0.32')
    .replace('raises 3 to 5','raises 0.68 to 1').replace('calls 3','calls 0.68')
    .replaceAll(' 10\n',' 1\n').replaceAll(' 30',' 4');
  const {data,run,d,l,o,a}=setup(t,small);
  assert.equal(data.decisions[0].effectiveRemainingBB,3.5313);
  assert.match(run('report',d,l,o,a),/1 hypotheses of 1/);
});

test('schema 1 and 2 join the locked sample and fail on inconsistent coverage or receipt',t=>{
  const {data,d,l,o,a,save,run,packet}=setup(t);
  const raw=JSON.parse(fs.readFileSync(a));
  const {coverage,clusters,tournamentContext,measures,datasetDigest,...common}=raw;
  // New importers add the digest to both explicit aggregate versions.
  if (datasetDigest && raw.schemaVersion===1) {
    for (const version of [1,2]) {
      const actual=packet('actual'+version,'--v'+version);
      assert.ok(run('report',d,l,o,actual).includes('schema '+version+' · Accepted dataset receipt matched'));
    }
  }
  const v1={...common,schemaVersion:1};
  const n=raw.quality.valid_NLH;
  const v2={...common,schemaVersion:2,datasetDigest:data.datasetDigest,
    coverage:coverage??{headers:n,accepted:n,acceptedMonths:raw.months,
      files:[{status:'read',sha256:'a'.repeat(64),accepted:n}]},
    clusters:clusters??{rollups:{overall:{hands:n,tournaments:n}}},
    tournamentContext:tournamentContext??{stage:'unknown',ICM:'unknown',PKO:'unknown'},
    measures:measures??{netBB:'Observed whole hand'}};
  assert.match(run('report',d,l,o,save('v1',v1)),/schema 1 · No dataset receipt/);
  assert.match(run('report',d,l,o,save('v2',v2)),/schema 2 · Accepted dataset receipt matched/);
  const attempt=ag=>main([flag,'report',d,l,o,save('bad',ag)]);
  for(const ag of [v1,v2])assert.throws(()=>attempt({...ag,datasetDigest:'0'.repeat(64)}),/receipt mismatch/);
  assert.throws(()=>attempt({...v1,schemaVersion:2}));
  assert.throws(()=>attempt({...v2,schemaVersion:1}));
  assert.throws(()=>attempt({...v2,schemaVersion:3}));
  assert.throws(()=>attempt({...v2,coverage:{...v2.coverage,accepted:0}}));
  const changed=JSON.parse(fs.readFileSync(o));
  changed.outcomes[0].result.wholeHandNetBB+=1;
  assert.throws(()=>main([flag,'report',d,l,save('result',changed),a]),/content receipt/);
  changed.outcomeDigest=require('./grade-review.cjs').outcomeReceipt(changed.outcomes);
  assert.throws(()=>main([flag,'report',d,l,save('result',changed),a]),/content receipt/);
  const big=save('big','');
  fs.truncateSync(big,32*1024*1024+1);
  assert.throws(()=>main([flag,'queue',big]),/bounded/);
});

function shortBlind(id,encoding) {
  const button=encoding==='button'?'Hero':'Button';
  const small=encoding==='button'?'Small':'Hero';
  const actions=encoding==='button'?'Hero: calls 100\nSmall: folds\nHero: RETURN 30':
    'Button: folds\nHero: calls '+(encoding==='direct'?'20':'50\nHero: RETURN 30');
  const pot=encoding==='button'?220:170;
  return `CoinPoker Hand #${id}: NLH (50/100/10) 2026/01/01 12:00:00 EST
Tournament 'Fiction' '${id}' 3-max Seat #1 is the button
Seat 1: ${button} (3000 in chips)
Seat 2: ${small} (3000 in chips)
Seat 3: Short (80 in chips)
${button}: posts ante 10
${small}: posts ante 10
Short: posts ante 10
${small}: posts small blind 50
Short: posts big blind 70
*** HOLE CARDS ***
Dealt to Hero [Ah Qh]
${actions}
*** FLOP *** [Ks 7d 2c]
*** TURN *** [Ks 7d 2c] [8h]
*** RIVER *** [Ks 7d 2c 8h] [3d]
*** SHOWDOWN ***
Hero collected ${pot} from pot
*** SUMMARY ***
Total pot ${pot}
`;
}

test('short BB in a mixed queue uses nominal bring-in only with two actionable stacks',t=>{
  const mixed=hand+shortBlind(8001,'button')+shortBlind(8002,'direct')+shortBlind(8003,'returned');
  const {run,d,data,l,o,packet,save}=setup(t,mixed);
  const pre=data.decisions.filter(p=>p.street==='pre');
  assert.equal(data.quality.valid_NLH,4);
  assert.equal(data.decisions.length,4);
  assert.deepEqual(pre.map(p=>p.toCallChips).sort((a,b)=>a-b),[20,20,100]);
  assert.equal(pre.find(p=>p.heroPosition==='BTN').toCallChips,100);
  const outcomes=JSON.parse(fs.readFileSync(o)).outcomes;
  for (const p of pre) {
    const row=outcomes.find(r=>r.id===p.id);
    assert.equal(row.chosen.chipsAdded,p.toCallChips);
    assert.equal(row.result.collectedChips,p.heroPosition==='BTN'?220:170);
    assert.ok(!p.actionHistory.some(a=>a.action==='return'));
  }
  const v2=packet('aggregate','--v2');
  assert.match(run('report',d,l,o,v2),/schema 2 · Accepted dataset receipt matched/);
  const aggregate=JSON.parse(fs.readFileSync(v2));
  delete aggregate.datasetDigest;
  assert.throws(()=>main([flag,'report',d,l,o,save('unbound',aggregate)]),/receipt/);
  pre.find(p=>p.heroPosition==='BTN').toCallChips=70;
  assert.throws(()=>main([flag,'queue',save('wrong',data)]));
});

test('effective preflop bring-in uses integer hundredths and preserves raises',()=>{
  const {preflopBringIn}=require('./study-sampler.cjs');
  const short={put:7001,behind:0},small={put:5000,behind:5000};
  assert.equal(preflopBringIn(10000,[small,short,{put:0,behind:10000}]),10000);
  assert.equal(preflopBringIn(10000,[small,short]),7001);
  assert.equal(preflopBringIn(10000,[small,short,{put:14001,behind:0}]),14001);
});

test('balanced pot cannot substitute for the exact short-blind refund',t=>{
  const missing=shortBlind(8101,'returned').replace('Hero: RETURN 30\n','').replaceAll('170','200');
  const wrong=shortBlind(8102,'returned').replace('RETURN 30','RETURN 29').replaceAll('170','171');
  const early=shortBlind(8103,'button').replace('calls 100','calls 70').replace('Hero: RETURN 30\n','');
  const {data}=setup(t,hand+missing+wrong+early);
  assert.equal(data.quality.valid_NLH,1);
  assert.equal(data.quality.illegal_state,3);
  assert.equal(data.decisions.length,1);
});

test('a later fold leaves only the matched part of a nominal call in the pot',t=>{
  const losing=id=>shortBlind(id,'button').replace('Hero collected','Short collected');
  const missing=losing(8202).replace('Hero: RETURN 30\n','').replaceAll('220','250');
  const short=losing(8203).replace('RETURN 30','RETURN 29').replaceAll('220','221');
  const excess=losing(8204).replace('RETURN 30','RETURN 31').replaceAll('220','219');
  const {data,run,d,l,o,packet}=setup(t,losing(8201)+missing+short+excess);
  assert.equal(data.quality.valid_NLH,1);
  assert.equal(data.quality.unreconciled,3);
  assert.equal(data.decisions.length,1);
  const rows=JSON.parse(fs.readFileSync(o)).outcomes;
  assert.deepEqual(rows.map(row=>row.sourceHandId),['8201']);
  assert.equal(rows[0].result.wholeHandNetBB,-0.8);
  for(const version of [1,2]){
    const aggregate=packet('refund'+version,'--v'+version);
    assert.equal(JSON.parse(fs.readFileSync(aggregate)).groups.overall.netBB,-0.8);
    assert.match(run('report',d,l,o,aggregate),/Accepted dataset receipt matched/);
  }
});

test('a valid-looking card edit before locking invalidates the imported decision receipt',t=>{
  const {data,g,save}=setup(t);
  const grades=JSON.parse(fs.readFileSync(g));
  data.decisions[0].heroCards=['9c','9d'];
  const file=save('edited',data);
  assert.throws(()=>main([flag,'lock',file,g]),/decision content receipt/i);
  assert.throws(()=>require('./grade-review.cjs').lock(data,grades),/decision content receipt/i);
});
