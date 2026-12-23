// Ridge residual calibration, fitted on published word pairs with grouped
// validation by answer and regularized using independent control pairs.
const {mu, sd, beta} = {"mu":[0.660902912621,0.519583,0.626359223301,0.3012403803,0.43255962032,0.179134291432,0.077669902913,0.019417475728,0.155339805825,0.074872191408,0.276757730592,0.152494529741,0.932038834951,0.14041931132,0.393267292776,0.073175955909,0.056335095567],"sd":[0.287733105653,0.341539053645,0.289616547775,0.137598063618,0.240530467012,0.366008086715,0.267651432079,0.137987091297,0.362228312741,0.215016461105,0.252635052749,0.198503361078,0.251679250424,0.232186931478,0.235871058691,0.159965666327,0.08],"beta":[11.713457783204,-2.312420076316,-5.904457573946,0.773353413245,-1.847147660518,-0.559490713509,0.260255269398,0.626301503731,-0.471590840555,0.671018462982,-7.481261035603,5.045906629422,2.346053041242,-5.787314207362,0.400761378262,0.550739515182,-4.241400965679,11.237822278905]};

export function calibrate(r) {
  const s = r.score / 100, b = r.base / 100;
  const strong = Math.max(r.directScore, r.mentionScore) / 100;
  const proxy = Number(!r.bothVectors);
  const e = r.englishMax, em = r.englishMean, ek = Number(r.englishKnown);
  const features = [
    s, s*s, b, r.cosine, r.termCosine, strong, r.compound, r.contains,
    proxy, proxy*b*(1-strong), e, em, ek, e*e, ek*b*(1-e),
    Math.max(0,e-.35), e*(1-s)
  ];
  const raw = r.score + beta[0] + features.reduce((sum, value, i) =>
    sum + beta[i+1] * (value-mu[i])/sd[i], 0);
  let score = Math.max(0, Math.min(99.9, raw));
  if (!r.compound && !r.contains && strong < .6) {
    const evidence = Math.max(r.cosine, r.termCosine*.75, r.englishKnown ? e : 0);
    if (evidence < .32) score = Math.min(score, r.score + Math.max(0,evidence/.32)*15);
    if (r.englishKnown && e < .12 && proxy) {
      score = Math.min(score, r.score*(.15+.65*Math.min(1,e/.12)));
    }
  }
  if (r.score >= 95) score = Math.max(95, score);
  else {
    score = Math.min(94.9, score);
    if (raw >= 90 && (r.contains || r.compound ||
        (r.englishKnown && e > .55 && r.termCosine > .38))) {
      score = Math.max(score, 95+Math.min(4.9,Math.max(0,raw-95)));
    }
  }
  // Without a second embedding, a distributional coincidence alone must
  // not end a turn. Explicit dictionary relationships still qualify.
  if (!r.englishKnown && r.directScore < 95 && r.mentionScore < 95 &&
      !r.contains && !r.compound) score = Math.min(94.9, score);
  return Math.round(score * 10) / 10;
}
