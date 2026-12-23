// The correction uses contemporary senses and neighborhood evidence.
// Fit on published broadcast values and broad unrelated/related controls.
const {mu,sd,beta} = {"mu":[0.741233009709,0.613763427184,0.660902912621,0.3012403803,0.43255962032,0.179134291432,0.077669902913,0.019417475728,0.155339805825,0.285907988457,0.27775299829,0.293311512761,0.474803266034,0.970873786408,0.323888757514,0.161253578406,0.448425812984,0.039837945876,0.048335294884,0.008469061504,0.024829834779,0.01321714393,0.14864534872,0.380218349294,0.405645826464,0.013709705286,0.08263214671,0.028985256763,0.404848707341,0.019446449317],"sd":[0.253647496543,0.309406354221,0.287733105653,0.137598063618,0.240530467012,0.366008086715,0.267651432079,0.137987091297,0.362228312741,0.248268512602,0.196838375832,0.189291082863,0.176630016332,0.16816027258,0.237380814647,0.229282573366,0.20641701945,0.121516349189,0.08,0.08,0.08,0.08,0.108066242206,0.148459550025,0.238983672192,0.08,0.125045070651,0.08,0.281949966712,0.08],"beta":[2.578759866441,-0.658547552949,-0.387637953721,-1.504985824829,-1.432835558575,-0.775824752299,0.053616351904,-0.29213005424,-0.049152585512,0.89975256014,0.54679125728,-0.054519467079,-0.027771036834,0.627072781369,0.141646487806,0.142102178002,-0.160754465023,-0.156702046202,-0.137311225202,-1.263972231007,0.352847458648,-0.431906641035,1.223632197548,-0.384350748709,-0.263623136353,0.217671437321,-0.884575246294,0.245459867931,0.132514224156,0.135463604311,-0.301571015325]};

export function calibrateContext(r, previousScore, ignoreUsagePenalty=false) {
  const s=previousScore/100, u=r.score/100, c=r.cosine, t=r.termCosine;
  const e=r.englishMax, ed=r.enDefinition, ec=r.enCross, k=r.koDefinition;
  const strong=Math.max(r.directScore,r.mentionScore), proxy=Number(!r.bothVectors);
  const modern=Number(r.enContextKnown), n=r.neighborOverlap;
  const support=Math.max(e,Math.min(ed,ec)*.9,Math.max(ed,ec)*.6);
  const gap=Math.max(0,c-r.modernCross);
  const features=[
    s,s*s,u,c,t,strong/100,r.compound,r.contains,proxy,e,ed,ec,k,modern,support,support**2,
    modern*s*(1-support),proxy*modern*s*(1-support),
    modern*Math.max(0,.25-support),proxy*modern*Math.max(0,.25-support),
    modern*s*Math.max(0,.25-support),Math.max(0,support-.2)*(1-s),k*c,
    r.modernCross,r.modernTerm,proxy*gap,n,r.neighborStrength,
    Math.max(e,ed,ec,n*2),modern*(1-support)*Math.max(0,.06-n)
  ];
  let score=Math.max(0,Math.min(99.9,previousScore+beta[0]+features.reduce((sum,x,i)=>sum+beta[i+1]*(x-mu[i])/sd[i],0)));
  if (!ignoreUsagePenalty && modern && !r.compound && !r.contains && strong<60 && r.hierarchyScore<75) {
    // Reject inflated similarity from a rare sense when the modern definition
    // and translation vectors both fail to corroborate it.
    if (proxy && r.modernCross<.3 && support<.23 && gap>.1) {
      score=Math.min(score,8+Math.max(0,.2-gap)*100);
    }
    // Common words must have semantic or contextual neighborhood overlap.
    if (!proxy && support<.2 && n<.07) {
      score=Math.min(score,7+65*(support/.23)**2+650*n);
    }
    // A definition-level coincidence is weak when neither the actual English
    // word nor cross-meaning comparison agrees with it.
    if (!proxy && e<.12 && ec<.11 && n<.065) {
      score=Math.min(score,7+85*e+70*ec+250*n);
    }
  }
  if (r.score>=95 && (strong>=95 || Math.max(e,ed,ec)>=.22 || r.hierarchyScore>=85) && score>=92) {
    score=Math.max(95,score);
  }
  if (strong>=95 && Math.max(e,ed,ec)>=.35 || e>=.98 && ed>=.45) {
    score=Math.max(95,score);
  }
  if (score>=95 && !(strong>=95 || r.contains || r.compound ||
      Math.max(e,ed,ec)>=.35 || c>.4 && support>=.18)) score=94.9;
  // Shared broad categories alone cannot trigger the end of a hint phase.
  if (r.hierarchyScore>=85 && strong<95 && r.score<95 && e<.4 &&
      !r.compound && !r.contains) score=Math.min(94.9,score);
  return Math.round(Math.max(0,Math.min(99.9,score))*10)/10;
}
