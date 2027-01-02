'use strict';
const round=x=>Number(x.toFixed(4));

// Store sufficient statistics per tournament, never hands or action logs.
class Clusters {
  constructor(){this.groups=new Map();this.cells=0;}
  add(key,id,net){
    const group=this.groups.get(key)??{hands:0,net:0,byId:new Map()};
    this.groups.set(key,group);
    let row=group.byId.get(id);
    if(!row){
      if(++this.cells>500000)throw Error('cluster limit');
      row={hands:0,net:0};group.byId.set(id,row);
    }
    for(const item of [group,row]){item.hands++;item.net+=net;}
  }
  render(){
    const rollups={};
    for(const [key,{hands,net,byId}] of this.groups){
      let low=Infinity,high=-Infinity,largest=0,positive=0;
      for(const row of byId.values()){
        largest=Math.max(largest,row.hands);
        if(row.net>0)positive++;
        if(hands===row.hands)continue;
        const rate=100*(net-row.net)/(hands-row.hands);
        low=Math.min(low,rate);high=Math.max(high,rate);
      }
      rollups[key]={hands,tournaments:byId.size,positiveNetClusters:positive,largestClusterHands:largest,
        observedNetBB:round(net),observedBB100:round(100*net/hands),
        omitOneTournamentBB100:byId.size<2?null:[round(low),round(high)]};
    }
    const hypotheses=Object.entries(rollups)
      .filter(([key])=>key.startsWith('position_start|'))
      .sort(([a,x],[b,y])=>x.observedNetBB-y.observedNetBB||a.localeCompare(b))
      .slice(0,5).map(([group,evidence],i)=>({rank:i+1,group,evidence,
        question:'Does this observed result persist across tournament samples?',
        limits:'Ranked by lowest total observed BB. Volume, forced bets, selection and variance matter. No causal or EV inference.'}));
    return {method:'Hand-weighted BB/100 after omitting each tournament ID in turn. Min/max sensitivity, not a confidence interval. Null with fewer than two clusters.',
      rollups,hypotheses};
  }
}
module.exports=Clusters;
