'use strict';
// Blind commands take one packet only. The report replays the original lock
// before opening either results file or inspecting any saved solution.
const {isDeepStrictEqual: same} = require('node:util');
const {lock, unblind, readLocal, pairingReceipt} = require('./grade-review.cjs');
const {preflopBringIn, stackBand, safeQuality, samplingMethod} = require('./study-sampler.cjs');

const positions = ['SB','BB','UTG','UTG+1','UTG+2','LJ','HJ','CO','BTN','BTN/SB'];
const streets = ['pre','flop','turn','river'];
const bands = ['<=10','10-20','20-40','>40'];
const count = x => Number.isSafeInteger(x) && x >= 0;
const cents = x => Math.round(x*100);
const money = x => Number.isFinite(x) && count(cents(x)) && cents(x)/100 === x;
const digest = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
class StudyError extends Error {}
function check(ok, message='Invalid study packet') {
  if (!ok) throw new StudyError(message);
}
function fields(obj, names) {
  check(obj && same(Object.keys(obj).sort(), names.split(' ').sort()), 'Unexpected or missing fields');
}
const read = file => JSON.parse(readLocal(file));

function validateSpot(p) {
  fields(p,'id cohort street heroPosition heroCards board occupiedSeats blinds potBeforeDecisionChips toCallChips heroStackBehindChips effectiveRemainingBB effectiveRemainingRangeBB seats actionHistory solver');
  const street = streets.indexOf(p.street);
  const cards = [...p.heroCards,...p.board];
  check(digest(p.id) && street >= 0 && Array.isArray(p.heroCards) && p.heroCards.length === 2
    && Array.isArray(p.board) && p.board.length === [0,3,4,5][street]
    && cards.every(c => typeof c === 'string' && /^[2-9TJQKA][cdhs]$/.test(c))
    && new Set(cards).size === cards.length, 'Invalid cards or street');
  fields(p.blinds,'smallChips bigChips anteChips');
  const bb = p.blinds.bigChips;
  check(bb > 0 && [...Object.values(p.blinds),p.potBeforeDecisionChips,p.toCallChips,p.heroStackBehindChips].every(money));
  check(count(p.occupiedSeats) && p.occupiedSeats <= 9 && Array.isArray(p.seats)
    && p.seats.length >= 2 && p.seats.length <= p.occupiedSeats);
  for (const seat of p.seats) {
    fields(seat,'position stackBehindChips committedThisStreetChips');
    check(positions.includes(seat.position) && money(seat.stackBehindChips) && money(seat.committedThisStreetChips));
  }
  const hero = p.seats.find(x => x.position === p.heroPosition);
  check(hero && hero.stackBehindChips === p.heroStackBehindChips && hero.stackBehindChips > 0
    && new Set(p.seats.map(s=>s.position)).size === p.seats.length);
  const others = p.seats.filter(s=>s!==hero);
  const eff = others.map(s=>Math.min(cents(s.stackBehindChips),cents(hero.stackBehindChips))/cents(bb));
  const rounded = x=>Number(x.toFixed(4));
  check(same(p.effectiveRemainingRangeBB,{min:rounded(Math.min(...eff)),max:rounded(Math.max(...eff))})
    && p.effectiveRemainingBB === (eff.length===1 ? rounded(eff[0]) : null));
  const active=p.seats.map(s=>({put:cents(s.committedThisStreetChips),behind:cents(s.stackBehindChips)}));
  const high=p.street==='pre'?preflopBringIn(cents(bb),active):Math.max(...active.map(s=>s.put));
  check(Math.min(cents(hero.stackBehindChips),high-cents(hero.committedThisStreetChips))===cents(p.toCallChips));
  let last = 0;
  check(Array.isArray(p.actionHistory));
  for (const a of p.actionHistory) {
    const returned = a.action==='return';
    fields(a,'street actor action chipsAdded streetTotalChips token'+(returned?'':' allin'));
    const index = streets.indexOf(a.street);
    check(index >= last && index <= street && positions.includes(a.actor)
      && money(a.streetTotalChips) && money(returned ? -a.chipsAdded : a.chipsAdded));
    last = index;
    if (returned) check(a.token===null);
    else {
      check(typeof a.allin==='boolean' && ['fold','check','raise','bet','call'].includes(a.action));
      const token = ['bet','raise'].includes(a.action) ? a.action+':'+a.streetTotalChips : a.action;
      check(a.token===(a.allin?'allin':token));
    }
  }
  const line = p.actionHistory.filter(a=>a.street===p.street);
  check(!p.actionHistory.some(a=>a.actor===p.heroPosition && (a.action==='fold' || a.allin)));
  const s = p.solver;
  if (!street) {
    check(same(s,{status:'unsupported',reason:'preflop_not_supported'}) && line.every(a=>a.actor!==p.heroPosition));
    const [type,pos,band,size] = p.cohort.split('|');
    check(bands.includes(band) && (type==='unopened' && pos===p.heroPosition && p.cohort===[type,pos,band].join('|')
      || type==='clean_bb_vs_open' && p.heroPosition==='BB' && positions.includes(pos)
      && ['<=2','2-2.5','2.5-3','>3'].includes(size) && p.cohort===[type,pos,band,size].join('|')));
    return;
  }
  fields(s,'status reason board startingPotChips effectiveStackChips heroRole lineChips payoffUnit');
  check(others.length===1 && s.status==='requires_explicit_model' && same(s.board,p.board)
    && s.reason==='headsup_street_root; ranges_and_counterfactual_sizes_required; no inferred ICM_or_bounties'
    && s.payoffUnit==='chips_unless_explicit_valid_tournament_model'
    && money(s.startingPotChips) && s.startingPotChips>0 && money(s.effectiveStackChips) && s.effectiveStackChips>0);
  const oop = p.seats.slice().sort((a,b)=>positions.indexOf(a.position)-positions.indexOf(b.position));
  const role = hero===oop[0]?'OOP':'IP';
  check(s.heroRole===role && p.cohort===['headsup',p.street,role,p.toCallChips?'facing_bet':'unbet',stackBand(cents(s.effectiveStackChips)/cents(bb))].join('|'));
  // Replay the still-open street in cents. A closed betting round cannot
  // precede another decision on this street.
  const put = [0,0];
  check(line.length<=3 && line.filter(a=>a.actor===p.heroPosition).length<=1
    && s.lineChips===line.map(a=>a.token).join(',') && oop[line.length%2]===hero, 'Line mismatch');
  for (const [i,a] of line.entries()) {
    const k = i%2, total = Math.round(a.streetTotalChips*100);
    check(a.actor===oop[k].position && total===put[k]+Math.round(a.chipsAdded*100)
      && (a.action==='check' ? i===0 && total===0 && !a.allin :
        a.action===(Math.max(...put)?'raise':'bet') && total>Math.max(...put)), 'Invalid street line');
    put[k]=total;
  }
  check(oop.every((seat,i)=>put[i]===Math.round(seat.committedThisStreetChips*100))
    && Math.round(s.startingPotChips*100)+put[0]+put[1]===Math.round(p.potBeforeDecisionChips*100)
    && Math.min(...oop.map((seat,i)=>Math.round(seat.stackBehindChips*100)+put[i]))===Math.round(s.effectiveStackChips*100));
}

function queue(d) {
  fields(d,'schemaVersion mode datasetDigest pairingDigest outcomeDigest scope quality sampling decisions');
  check(d.schemaVersion===1 && d.mode==='decisions' && digest(d.datasetDigest) && digest(d.pairingDigest) && digest(d.outcomeDigest) && same(d.quality,safeQuality(d.quality))
    && Array.isArray(d.decisions) && d.decisions.length && d.decisions.length<=1000
    && d.sampling.selected===d.decisions.length && d.sampling.eligibleHands>=d.decisions.length);
  fields(d.sampling,'method eligibleHands selected perStratum maxSamples');
  const {method,eligibleHands,selected,perStratum,maxSamples}=d.sampling;
  check(d.scope==='private completed-hand personal study; no live use'
    && method===samplingMethod && eligibleHands<=d.quality.valid_NLH
    && [eligibleHands,selected,perStratum,maxSamples].every(count)
    && perStratum>=1 && perStratum<=20 && selected<=maxSamples && maxSamples<=1000
    && count(d.quality.valid_NLH) && d.quality.valid_NLH>0 && Object.values(d.quality).every(count));
  const groups = new Map(), ids = new Set();
  for (const p of d.decisions) {
    validateSpot(p);
    check(!ids.has(p.id),'Duplicate decision');
    ids.add(p.id);
    if (!groups.has(p.cohort)) groups.set(p.cohort,[]);
    groups.get(p.cohort).push(p);
  }
  // Display order is independent of file order. Check the importer order
  // before displaying a queue and require the original rows at lock time.
  const decisions=d.decisions.slice().sort((a,b)=>a.id.localeCompare(b.id));
  check(pairingReceipt({...d,decisions})===d.pairingDigest,'Decision content receipt mismatch. Regenerate study packets.');
  return [...groups.values()].map(rows=>rows.sort((a,b)=>a.id.localeCompare(b.id)))
    .sort((a,b)=>b.length-a.length || a[0].cohort.localeCompare(b[0].cohort));
}
function heading(rows) {
  return rows[0].cohort.split('|').join(' · ')+' — '+rows.length+' sampled · '+
    (rows.length===1?'single observation':'repeated context')+' · '+
    (rows[0].street==='pre'?'preflop unsupported':'ranges and sizes required');
}
function blind(groups) {
  const lines = ['# Private blind study','','Repeated contexts first by sample count. Use unknown when evidence is insufficient. All amounts in chips.'];
  for (const rows of groups) {
    lines.push('', '## '+heading(rows));
    for (const p of rows) {
      const b = p.blinds;
      lines.push('', '### '+p.id,'',p.heroPosition+' · '+p.heroCards.join(' ')+' · '+p.street+' '+p.board.join(' '),
        '', 'Pot '+p.potBeforeDecisionChips+' · to call '+p.toCallChips+' · blinds '+b.smallChips+'/'+b.bigChips+' · ante '+b.anteChips,
        '', 'Active seats (behind / committed this street)',...p.seats.map(s=>'- '+s.position+' '+s.stackBehindChips+' / '+s.committedThisStreetChips),
        '', 'Prior actions (chips added)',...p.actionHistory.map(a=>'- '+a.street+' '+a.actor+' '+a.action+' '+a.chipsAdded+(a.allin?' all-in':'')));
    }
  }
  return lines.join('\n');
}

function summary(a,d) {
  check([1,2].includes(a.schemaVersion) && a.source==='CoinPoker completed hand histories'
    && !Object.hasOwn(a,'examples') && same(safeQuality(a.quality),d.quality),'Aggregate quality mismatch or examples included');
  const n = a.quality.valid_NLH;
  check(count(n) && n>0 && a.groups.overall.n===n && count(a.distinctTournamentIds)
    && a.distinctTournamentIds>0 && a.distinctTournamentIds<=n);
  const receipts=[a,a.coverage].filter(x=>x && Object.hasOwn(x,'datasetDigest'));
  const bound=receipts.length>0;
  for (const rec of receipts) check(rec.datasetDigest===d.datasetDigest,'Aggregate dataset receipt mismatch');
  if (a.schemaVersion===2) {
    check(Object.hasOwn(a,'datasetDigest'),'Schema 2 requires an aggregate dataset receipt');
    const c=a.coverage;
    check(c && c.accepted===n && c.headers===a.quality.headers && Array.isArray(c.files)
      && c.files.length && c.files.every(f=>f.status==='read' && digest(f.sha256) && count(f.accepted))
      && c.files.reduce((sum,f)=>sum+f.accepted,0)===n && same(c.acceptedMonths,a.months)
      && a.clusters?.rollups?.overall?.hands===n && a.clusters.rollups.overall.tournaments===a.distinctTournamentIds
      && ['stage','ICM','PKO'].every(k=>a.tournamentContext?.[k]==='unknown')
      && typeof a.measures?.netBB==='string','Incomplete schema 2 coverage');
  } else {
    check(!['coverage','clusters','tournamentContext','measures'].some(k=>Object.hasOwn(a,k)),'Mixed aggregate schemas');
  }
  const lines = ['## Completed hands','','Aggregate schema '+a.schemaVersion+' · '+
    (bound?'Accepted dataset receipt matched.':'No dataset receipt. Counts alone cannot verify the export.'),'',
    'Group | Hands | VPIP | PFR | Saw flop','--- | ---: | ---: | ---: | ---:'];
  for (const dimension of ['position','stack','month']) {
    let total=0;
    for (const key of Object.keys(a.groups).sort()) {
      if (!key.startsWith(dimension+'|')) continue;
      const value = key.slice(dimension.length+1);
      const row = a.groups[key];
      check(dimension==='position' ? positions.includes(value) :
        dimension==='stack' ? bands.some(b=>b+'bb'===value) :
        /^\d{4}\/(0[1-9]|1[0-2])$/.test(value) && a.months[value]===row.n);
      check(count(row.n) && row.n>0);
      total+=row.n;
      const pct = x=>{
        check(count(x) && x<=row.n);
        return (x*100/row.n).toFixed(1)+'%';
      };
      lines.push([dimension+' '+value,row.n,pct(row.vpip),pct(row.pfr),pct(row.flop)].join(' | '));
    }
    check(total===n,'Incomplete aggregate');
  }
  return lines;
}

function verify(d,sealed) {
  const grades=sealed.grades.map(({cohort,...grade})=>grade);
  check(same(sealed,lock(d,{schemaVersion:1,pairingDigest:d.pairingDigest,grades})), 'Lock or decision digest changed');
}

function report(d,groups,sealed,o,a,batch) {
  const result = unblind(sealed,o);
  check(same(o.quality,d.quality) && same(o.sampling,d.sampling),'Sample mismatch');
  const rows = new Map(result.rows.map(r=>[r.id,r]));
  const outcomes = new Map(o.outcomes.map(r=>[r.id,r.chosen]));
  const stats = new Map(result.cohorts.map(r=>[r.cohort,r]));
  const tally = x=>x.agreement+' agree / '+x.disagreement+' differ / '+x.unknown+' unknown ('+
    (x.sampled-x.unknown)+' hypotheses of '+x.sampled+')';
  const lines=['# Private retrospective study','',tally(result.total),'',result.notice,'',
    'Each sampled hand contributes one decision. Hands can share a tournament. Counts describe this sample only.','',
    '## Learning queue','','Review unknowns and differences first within each context.'];
  for (const group of groups) {
    lines.push('', '### '+heading(group),'',tally(stats.get(group[0].cohort)),'');
    for (const p of group.slice().sort((x,y)=>rows.get(y.id).category.localeCompare(rows.get(x.id).category))) {
      const r = rows.get(p.id), choice = outcomes.get(p.id);
      const prior = p.seats.find(x=>x.position===p.heroPosition).committedThisStreetChips;
      check(money(choice.chipsAdded) && money(choice.streetTotalChips)
        && cents(prior)+cents(choice.chipsAdded)===cents(choice.streetTotalChips)
        && choice.chipsAdded<=p.heroStackBehindChips
        && (!choice.allin || choice.chipsAdded===p.heroStackBehindChips)
        && ({fold:choice.chipsAdded===0,check:!p.toCallChips && !choice.chipsAdded,
          call:p.toCallChips>0 && choice.chipsAdded===p.toCallChips,
          bet:!p.toCallChips && choice.chipsAdded>0,
          raise:choice.chipsAdded>p.toCallChips})[choice.action], 'Invalid recorded choice');
      lines.push('- '+p.id+' · '+r.category+' · '+(r.preferredActions.join('/')||'unknown')+
        ' · observed '+r.actualAction+(r.actualAllin?' all-in':'')+' +'+r.actualChipsAdded+' chips');
    }
  }
  lines.push('',...summary(a,d));
  if (batch!==undefined) lines.push('',...comparisons(batch,d,outcomes));
  else lines.push('','Model sensitivity unknown. No saved models supplied.');
  return lines.join('\n');
}

// Only the repository's built inspector is executable. No shell or user
// command, no solve, no percent navigation, no inferred range or sizing.
function inspect(model,p,chosen) {
  const {createHash}=require('node:crypto');
  const path=require('node:path');
  const {execFileSync}=require('node:child_process');
  fields(model,'id solution sha256 engineVersion formatVersion oopRange ipRange payoff');
  const s=p.solver;
  check(p.street!=='pre' && p.seats.length===2 && model.payoff==='chips'
    && [s.startingPotChips,s.effectiveStackChips,p.potBeforeDecisionChips,chosen.chipsAdded].every(count)
    && [model.oopRange,model.ipRange].every(x=>typeof x==='string' && x.trim().length>0),
    'Only explicit heads-up integer chip models supported');
  const file=model.solution;
  const solutionHash=()=>createHash('sha256').update(readLocal(file,128*1024*1024)).digest('hex');
  check(digest(model.sha256) && solutionHash()===model.sha256,'Solution digest mismatch');
  const exe=path.join(__dirname,'..','target','release',process.platform==='win32'?'solver.exe':'solver');
  const line=p.actionHistory.filter(a=>a.street===p.street);
  check(line.every(a=>count(a.chipsAdded) && !a.allin),'Unsupported prior all-in or fractional line');
  // Check each prior action's street total exactly. The native resolver
  // rejects collisions but uses a small floating tolerance for sizing.
  function show(args) {
    return JSON.parse(execFileSync(exe,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000,killSignal:'SIGKILL',maxBuffer:4*1024*1024}));
  }
  const base=['show','--solution',path.resolve(file),'--json'];
  const prefix=[];
  for (const step of line) {
    const parent=show(prefix.length?[...base,'--line-chips',prefix.join(',')]:base);
    const available=parent.node.actions.filter(a=>a.token_chips===step.token && a.chips_added===step.chipsAdded);
    check(available.length===1,'Ambiguous or unavailable prior action');
    prefix.push(step.token);
  }
  const args=[...base,'--combo',p.heroCards.join(''),'--with-ev'];
  if (s.lineChips) args.push('--line-chips',s.lineChips);
  const data=show(args);
  const {assumptions:c,convergence:v,node:n}=data;
  check(solutionHash()===model.sha256,'Solution changed');
  check(data.schema_version===1 && data.status==='ok' && data.mode==='offline_saved_heads_up_postflop_nlhe'
    && data.metadata_source==='saved_solution_not_remeasured' && data.payoff_unit==='chips'
    && data.solution_format_version===model.formatVersion && [1,2,3].includes(model.formatVersion)
    && data.engine_version===model.engineVersion && typeof model.engineVersion==='string'
    && /^\d+\.\d+\.\d+$/.test(model.engineVersion) && count(data.iterations) && data.iterations>0
    && v.metric==='exploitability' && v.target_met===true && Number.isFinite(v.value) && v.value>=0
    && Number.isFinite(v.percent_of_starting_pot) && v.percent_of_starting_pot>=0 && v.percent_of_starting_pot<=v.target_percent
    && Number.isFinite(v.target_percent) && v.target_percent===c.target_exploitability,'Missing or unconverged evidence');
  // Both saved measurements are f32. Allow rounding only, and independently
  // check that the absolute chip measurement meets the reported target.
  const measuredPercent=100*v.value/s.startingPotChips;
  const tolerance=5e-7*Math.max(measuredPercent,v.percent_of_starting_pot);
  check(Number.isFinite(measuredPercent) && Math.abs(measuredPercent-v.percent_of_starting_pot)<=tolerance
    && measuredPercent<=v.target_percent+tolerance,'Inconsistent convergence measurements');
  check(!c.tournament && !c.locks?.length && c.rake.percent===0 && c.turn_chance_sampling===false
    && c.oop_range===model.oopRange && c.ip_range===model.ipRange && c.board.replace(/\s/g,'')===p.board.join('')
    && c.starting_pot===s.startingPotChips && c.effective_stack===s.effectiveStackChips,'Model mismatch');
  const stacks=[s.effectiveStackChips,s.effectiveStackChips];
  line.forEach((a,i)=>{stacks[i%2]-=a.chipsAdded;});
  check(n.kind==='decision' && n.street===p.street && n.position===s.heroRole && same(n.board,p.board)
    && same(n.stacks_behind_chips,stacks) && n.pot_chips===p.potBeforeDecisionChips
    && !n.locked && n.combo.own_strategy_reach_nonzero && n.combo.compatible_opponent_reach_nonzero
    && [p.heroCards.join(''),p.heroCards.slice().reverse().join('')].includes(n.combo.cards),'Unreachable or mismatched node');
  const label=chosen.allin && ['bet','raise'].includes(chosen.action)?'allin':chosen.action;
  const matches=n.actions.filter(a=>a.label===label && a.chips_added===chosen.chipsAdded
    && (a.amount_to_chips===null || a.amount_to_chips===chosen.streetTotalChips));
  check(matches.length===1 && Number.isFinite(matches[0].combo_action_ev),'Missing or ambiguous exact action');
  return {ev:matches[0].combo_action_ev,config:c,description:model.sha256+' · engine '+data.engine_version+
    ' · format '+model.formatVersion+' · '+data.iterations+' iterations · saved exploitability '+v.value+
    ' chips ('+v.percent_of_starting_pot+'%, target '+v.target_percent+'%)'};
}

function comparisons(batch,d,outcomes) {
  check(Array.isArray(batch) && batch.length>0 && batch.length<=1000);
  const byId=new Map();
  for (const model of batch) {
    const p=d.decisions.find(x=>x.id===model.id);
    check(p,'Unknown decision');
    const evidence=inspect(model,p,outcomes.get(p.id));
    if (!byId.has(p.id)) byId.set(p.id,[]);
    const list=byId.get(p.id);
    check(!list.some(x=>same(x.config,evidence.config)),'Repeated model');
    list.push(evidence);
  }
  const lines=['## Model-conditioned comparison','',
    'Recorded action only. Net chips from solve root under saved continuation. Convergence is saved, not remeasured. No ICM or bounty effects. Unlisted decisions have unknown sensitivity.'];
  for (const [id,list] of byId) {
    const values=list.map(x=>x.ev);
    lines.push('', '### '+id,'',...list.map(x=>'- '+x.description+' · conditional EV '+x.ev+' chips'),
      '', 'Across-model EV spread '+(values.length>1?(Math.max(...values)-Math.min(...values))+' chips':'unknown'));
  }
  return lines;
}

function main(args) {
  const [flag,mode,...files]=args;
  check(flag==='--confirm-client-closed','Close all clients and supply --confirm-client-closed');
  check(({queue:[1],template:[1],lock:[2],report:[4,5]})[mode]?.includes(files.length),'See coach/WORKBENCH.md for usage');
  const d=read(files[0]),groups=queue(d);
  if (mode==='queue') return blind(groups);
  if (mode==='template') return JSON.stringify({schemaVersion:1,pairingDigest:d.pairingDigest,
    grades:groups.flat().map(({id})=>({id,status:'unknown',preferredActions:[],rationale:'',assumptions:[]}))},null,2);
  const review=read(files[1]);
  if (mode==='lock') return JSON.stringify(lock(d,review));
  verify(d,review);
  return report(d,groups,review,read(files[2]),read(files[3]),files.length===5?read(files[4]):undefined);
}
if (require.main===module) {
  try { console.log(main(process.argv.slice(2))); }
  catch (e) {
    console.error(e instanceof StudyError ? e.message : 'Invalid local input or solver inspection failed');
    process.exitCode=1;
  }
}
module.exports={main};
