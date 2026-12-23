/** Corpus evidence derived from aggregated KRdict usage examples. */
export function createUsageAssociations(data, vectorFor) {
  const entries=data?.entries || {};
  const frequency=data?.frequency || [];
  const words=data?.words||[];
  const lookup=new Map(words.map((word,id)=>[word,id]));
  const cache=new Map();
  const profiles=new Map();
  const generic=new Set(data?.generic||[]);

  function resolve(word) {
    const id=lookup.get(word);
    if (id!==undefined && frequency[id]) return [id];
    for(const [ending,replacement] of [['함',''],['됨',''],['움',''],['음',''],['기',''],['하기',''],['되기','']]){
      if(!word.endsWith(ending)||word.length<=ending.length+1)continue;
      const stem=lookup.get(word.slice(0,-ending.length)+replacement);
      if(stem!==undefined && frequency[stem])return [stem];
    }
    if(word.length>=4&&word.length<=12)for(let i=2;i<=word.length-2;i++){
      const a=lookup.get(word.slice(0,i)),b=lookup.get(word.slice(i));
      if(a!==undefined&&b!==undefined&&frequency[a]&&frequency[b])return [a,b];
    }
    return [];
  }
  function neighbors(id) {
    if(cache.has(id))return cache.get(id);
    const flat=entries[id]||[];
    const rows=[];
    for(let i=0;i<flat.length;i+=4)rows.push(flat.slice(i,i+4));
    const map={direct:new Map(rows.map(row=>[row[0],row])), bridges:new Map(rows.slice(0,100).filter(row=>!generic.has(row[0])).map(row=>[row[0],row]))};
    if(cache.size>=512)cache.delete(cache.keys().next().value);
    cache.set(id,map);
    return map;
  }

  function dot(a,b) {
    if(!a||!b)return 0;
    let sum=0;
    for(let i=0;i<a.length;i++)sum+=a[i]*b[i];
    return Math.max(0,Math.min(1,sum));
  }
  function profile(id) {
    if(profiles.has(id))return profiles.get(id);
    const vectors=[];
    for(const row of neighbors(id).bridges.values()){
      const embedding=vectorFor?.(words[row[0]]);
      if(embedding)vectors.push([embedding,row[3]/1000]);
      if(vectors.length>=20)break;
    }
    const centroid=new Float32Array(300);
    for(const [v,weight] of vectors)for(let i=0;i<centroid.length;i++)centroid[i]+=v[i]*weight;
    const norm=Math.hypot(...centroid);
    if(norm)for(let i=0;i<centroid.length;i++)centroid[i]/=norm;
    const result={vectors,centroid:norm?centroid:null};
    if(profiles.size>=512)profiles.delete(profiles.keys().next().value);
    profiles.set(id,result);
    return result;
  }
  function profileEvidence(a,b) {
    const first=profile(a),second=profile(b);
    const cross=Math.max(dot(vectorFor?.(words[a]),second.centroid),dot(vectorFor?.(words[b]),first.centroid));
    const bestA=new Float32Array(first.vectors.length),bestB=new Float32Array(second.vectors.length);
    for(let i=0;i<first.vectors.length;i++)for(let j=0;j<second.vectors.length;j++){
      const value=dot(first.vectors[i][0],second.vectors[j][0]);
      bestA[i]=Math.max(bestA[i],value);bestB[j]=Math.max(bestB[j],value);
    }
    bestA.sort();bestB.sort();
    const mean=values=>values.length?values.slice(-5).reduce((sum,x)=>sum+x,0)/Math.min(5,values.length):0;
    return {usageProfile:dot(first.centroid,second.centroid),usageCross:cross,
      usageTopic:Math.min(mean(bestA),mean(bestB))};
  }
  function pair(a,b) {
    if(a===b)return {usageCount:0,usageHead:0,usageDirect:0,usageBridge:0,usageBridgeMean:0,usageShared:0,usageOverlap:0,usageCoverage:0,usageProfile:0,usageCross:0,usageTopic:0};
    const left=neighbors(a),right=neighbors(b);
    const first=left.bridges,second=right.bridges;
    const edge=left.direct.get(b)||right.direct.get(a);
    let sumA=0,sumB=0,shared=0,dot=0;
    const bridges=[];
    for(const [id,row] of first){
      const weight=row[3]/1000;
      sumA+=weight*weight;
      const other=second.get(id);
      if(!other)continue;
      const secondWeight=other[3]/1000;
      dot+=weight*secondWeight;
      bridges.push(Math.sqrt(weight*secondWeight));
      shared++;
    }
    for(const row of second.values())sumB+=(row[3]/1000)**2;
    bridges.sort((x,y)=>y-x);
    return {
      usageCount:edge?.[1]||0,usageHead:edge?.[2]||0,usageDirect:(edge?.[3]||0)/1000,
      usageBridge:bridges[0]||0,usageBridgeMean:bridges.slice(0,3).reduce((sum,x)=>sum+x,0)/3,
      usageShared:shared,usageOverlap:sumA&&sumB?dot/Math.sqrt(sumA*sumB):0,
      usageCoverage:Math.min(frequency[a]||0,frequency[b]||0),...profileEvidence(a,b)
    };
  }
  function compare(a,b){
    const first=resolve(a),second=resolve(b);
    const result={usageCount:0,usageHead:0,usageDirect:0,usageBridge:0,usageBridgeMean:0,usageShared:0,usageOverlap:0,usageCoverage:0,usageProfile:0,usageCross:0,usageTopic:0};
    for(const x of first)for(const y of second){
      const evidence=pair(x,y);
      for(const key of Object.keys(result))result[key]=Math.max(result[key],evidence[key]);
    }
    const composed=first.length>1||second.length>1;
    return {...result,usageKnown:Boolean(first.length&&second.length),usageComposed:composed};
  }
  compare.relatedWords=word=>{
    const result=new Map();
    for(const id of resolve(word))for(const row of neighbors(id).direct.values()){
      if(row[1]<2 && !row[2])continue;
      result.set(row[0],Math.max(result.get(row[0])||0,row[3]));
    }
    return [...result].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,32).map(([id])=>words[id]);
  };
  return compare;
}
