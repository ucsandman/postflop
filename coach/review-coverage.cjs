'use strict';
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');

const count=(map,key)=>map[key]=(map[key]||0)+1;
function receipt(){
  return {headers:0,unique:0,duplicates:0,unidentified:0,accepted:0,quarantined:0,
    unsupported:0,reasons:{},reasonCombinations:{},acceptedMonths:{},firstDate:null,lastDate:null};
}
function classify(row,flags,date){
  row.headers++;
  if(flags.includes('duplicate')){row.duplicates++;return;}
  if(flags.includes('invalid_header'))row.unidentified++;
  else row.unique++;
  if(flags.includes('valid_NLH')){
    row.accepted++;
    count(row.acceptedMonths,date.slice(0,7));
    if(!row.firstDate||date<row.firstDate)row.firstDate=date;
    if(!row.lastDate||date>row.lastDate)row.lastDate=date;
    return;
  }
  if(flags.some(f=>f.startsWith('unsupported_')))row.unsupported++;
  else row.quarantined++;
  const reasons=flags.filter(f=>f!=='unreconciled').sort();
  for(const reason of reasons)count(row.reasons,reason);
  count(row.reasonCombinations,reasons.join('+'));
}

// Bound both an unterminated line and the current block, even on binary input.
// Hash the original bytes independently of BOM, CRLF and decoding.
async function scan(file,index,consume){
  const row={index,bytes:0,sha256:null,unframedLines:0,...receipt()};
  const hash=createHash('sha256'),decoder=new StringDecoder('utf8');
  let lines=[],length=0,large=false,partial='',truncated=false;
  const limit=256*1024;
  function flush(){
    if(lines.length)consume(lines,row,large);
    lines=[];length=0;large=false;
  }
  function line(raw){
    const s=raw.replace(/^\uFEFF/,'');
    if(s.startsWith('CoinPoker Hand #'))flush();
    else if(!s.trim()&&!truncated)return;
    else if(!lines.length){row.unframedLines++;return;}
    length+=s.length;
    large ||= truncated||length>limit||lines.length>=1024;
    if(!large||!lines.length)lines.push(s);
  }
  function feed(chunk){
    const parts=chunk.split(/[\r\n]/);
    for(let i=0;i<parts.length;i++){
      if(i){line(partial);partial='';truncated=false;}
      if(!truncated){
        partial+=parts[i];
        if(partial.length>limit){partial=partial.slice(0,limit);truncated=true;}
      }
    }
  }
  const stream=fs.createReadStream(file);
  try{
    for await(const chunk of stream){
      row.bytes+=chunk.length;
      hash.update(chunk);
      feed(decoder.write(chunk));
    }
  }catch(error){
    if(stream.errored!==error)throw error;
    row.status=error.code==='ENOENT'?'missing':'unreadable';
    return row;
  }
  feed(decoder.end());line(partial);flush();
  row.sha256=hash.digest('hex');
  row.status=!row.bytes?'empty':!row.headers?'unrecognized':row.unframedLines?'partial':'read';
  return row;
}
module.exports={receipt,classify,scan};
