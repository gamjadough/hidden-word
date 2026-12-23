// Residual correction using actual usage associations. The presence of a
// word in a single arbitrary sentence is insufficient to raise its score.
const {mu,sd,beta}={"mu":[0.71713592233,0.767242718447,0.732781617252,0.515606387145,0.409047385298,0.461558846003,0.0,0.183048543689,0.268277763021,0.681647669514,0.456036590569,0.531449483147,0.284753598656,0.154670787828,0.019417475728,0.380218349294,0.474803266034,0.285907988457,0.3012403803],"sd":[0.297264912371,0.228967308729,0.288449317701,0.468956793231,0.483709731159,0.445474777899,0.08,0.195795582853,0.188804009809,0.17320996574,0.144955470116,0.251759205905,0.347331035089,0.247002122543,0.137987091297,0.148459550025,0.176630016332,0.248268512602,0.137598063618],"beta":[4.803348292342,-3.177634051268,-2.707802222501,-1.171050762045,0.249993767199,1.412409570937,0.241246631725,0.0,0.455651104965,2.09143849964,-0.967900351546,-1.458925691461,-0.979983340523,-0.08067113393,-0.56846235139,-0.239021272644,-0.179094079518,0.843018824938,0.470008860441,-0.778313410154]};
const clamp01=value=>Math.max(0,Math.min(1,value));

export function calibrateUsage(r, score, uncapped) {
  const count=r.usageCount, head=r.usageHead, d=r.usageDirect;
  const mean=r.usageBridgeMean, shared=r.usageShared;
  const profile=r.usageProfile, cross=r.usageCross, topic=r.usageTopic;
  let direct=0, bridge=0;
  if (count && d>=.11 && ((mean>=.22 && shared>=3) ||
      (profile>=.72 && topic>=.43 && cross>=.42))) {
    direct=clamp01(.55+.8*d+.5*mean);
  }
  if (shared>=2 && mean>=.16 && ((profile>=.69 && cross>=.42 && topic>=.42) ||
      (shared>=4 && mean>=.33))) {
    bridge=clamp01(.15+1.2*mean+.6*r.usageOverlap);
  }
  // Strong mutual contextual rank and actual shared usage terms can also
  // support an indirect relationship, without a direct attested pair.
  if (r.bothVectors && r.base>=75 && shared>=2 && mean>=.16 && topic>=.40) {
    bridge=Math.max(bridge,clamp01(.65+.7*mean+.25*topic));
  }
  if (shared>=3 && mean>=.28 && cross>=.40 && topic>=.44) {
    bridge=Math.max(bridge,clamp01(.15+1.2*mean+.6*r.usageOverlap));
  }
  if (shared>=2 && r.usageBridge>=.45 && mean>=.25 && r.modernCross>=.3 && r.englishMax>=.13) {
    bridge=Math.max(bridge,clamp01(.25+.8*mean));
  }
  const confidence=Math.max(direct,bridge);
  if (!confidence) return score;
  const lexicalSupport=Math.max(r.englishMax,r.enDefinition,r.enCross);
  const koreanSupport=Math.max(r.cosine,r.modernCross,r.modernTerm);
  // An incidental noun or discourse marker may appear many times in a
  // sentence. If none of those occurrences is a headword example and its
  // modern meanings also disagree, the direct count alone is insufficient.
  const weakDirect=count>0 && head===0 && lexicalSupport<.22 && koreanSupport<.35;
  if (weakDirect && lexicalSupport<.15 && koreanSupport<.30) return score;

  // Restore a language-based reduction only if attested contexts support it.
  let candidate=score+Math.max(0,uncapped-score)*Math.max(direct,bridge*.85);
  if (direct && (uncapped-score>12 || r.usageComposed)) {
    const lower=74+22*d+8*mean-5*Number(r.usageComposed);
    candidate=Math.max(candidate,score+Math.max(0,lower-score)*direct);
  }
  if (direct && topic>=.60 && cross>=.50) {
    const lower=82+14*d+6*mean;
    candidate=Math.max(candidate,score+Math.max(0,lower-score)*direct);
  }
  if (bridge && shared>=2 && profile>=.72 && cross>=.45 &&
      topic>=.50 && r.koDefinition>=.35) {
    candidate=Math.max(candidate,54+20*profile+8*mean);
  }

  const features=[
    score/100,uncapped/100,candidate/100,confidence,direct,bridge,0,d,
    mean,profile,cross,topic,Math.log1p(count)/4,Math.log1p(head)/2,
    Number(r.usageComposed),r.modernCross,r.koDefinition,r.englishMax,r.cosine
  ];
  const correction=beta[0]+features.reduce((sum,value,i)=>sum+beta[i+1]*(value-mu[i])/sd[i],0);
  let adjusted=Math.max(score,Math.min(99.9,candidate+confidence*correction));
  if (weakDirect) adjusted=Math.min(adjusted,Math.max(score,uncapped+10));
  if (adjusted>=95 && score<95) {
    const corroborated=(count>=2 && d>=.24 && mean>=.28) ||
      (head>=1 && d>=.27 && mean>=.3) || (topic>=.7 && mean>=.32) ||
      Math.max(r.directScore,r.mentionScore)>=95;
    if (!corroborated || (head===0 && score<65 && r.modernCross<.45 && Math.max(r.directScore,r.mentionScore)<95) || (r.hierarchyScore>=85 &&
        Math.max(r.directScore,r.mentionScore)<95 && r.score<95 && r.englishMax<.4)) adjusted=94.9;
    else if (Math.max(r.directScore,r.mentionScore)<95) adjusted=Math.min(adjusted,97.5);
  }
  return Math.round(adjusted*10)/10;
}
