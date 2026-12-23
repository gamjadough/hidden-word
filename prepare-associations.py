"""Build a factual word co-occurrence graph from KRdict examples (CC BY-SA 2.0 KR).
Only aggregate word IDs, occurrence counts and association strengths are emitted.
Usage: python prepare-associations.py korean-dict-nikl.zip data
"""
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
import gzip, io, json, math, re, sys, zipfile, xml.etree.ElementTree as ET

archive, out = sys.argv[1:]
out = Path(out)
def read_gzip(name):
    return json.loads(gzip.decompress((out/name).read_bytes()))
model=read_gzip('model.json.gz')
modern=read_gzip('sense-context.json.gz')['entries']
noun_words=set(read_gzip('noun-index.json.gz'))
vocabulary=(set(model['words'])|set(modern))&noun_words
vocabulary.update((out/'nouns.txt').read_text(encoding='utf-8-sig').split())
stop=set('것 수 등 말 때 일 중 데 바 점 그 이 저 나 너 우리 당신 사람 하나 둘 모두 모든 어떤 서로 경우 정도 상태 모양 뜻 의미 이름 사용 방법 가지 종류 번 여기 저기 지금 어제 오늘 내일 시간 동안 이후 이전 앞 뒤 위 아래 사이 안 밖 지수 민준 유민 승규 영수 철수 영희 민수 선생님 친구 여러분 엄마 아빠 대리 과장 한두 몇 모든 어떤 무엇 자신 자기'.split())
# Names of recurring fictional speakers should not become associations.
generic=set('일 말 상태 친구 시간 사람 방법'.split())
stop-=generic
vocabulary-=stop
words=sorted(w for w in vocabulary if re.fullmatch('[가-힣]{1,15}',w))
ids={w:i for i,w in enumerate(words)}
suffixes=sorted(set('으로부터 에게서 한테서 에서부터 에게까지 에서까지 에서는 에서도 에게는 에게도 으로는 으로도 이라는 이란 이라고 이라며 이라서 이므로 이지만 이었으며 이었거나 이었다 이며 이고 이거나 이라 이나 이란 이나마 에서 에게 한테 께서 께 로서 로써 으로 까지 부터 처럼 보다 만큼 마다 조차 마저 하고 이랑 와도 과도 에는 에도 의도 이다 인가 인데 인지 이면 이면은 이지만 이며 이나 이든 있는 없는 하는 되는 된 한 할 인 을 를 이 가 은 는 의 에 와 과 로 도 만 랑 밖에 하다 하기 하려고 하러 하며 해서 하여 하게 하는 한 할 하면 하고 했다 했고 했던 하는데 하였다 한다 하니 하다니 해요 해 하세요 합니다 되다 되어 되어야 되며 되고 되는 되었다 됐다 된다 된 될'.split()),key=len,reverse=True)
token_pattern=re.compile('[가-힣]+')
token_cache={}
def token(chunk):
    if chunk in token_cache:return token_cache[chunk]
    result=None
    if chunk in ids:result=ids[chunk]
    else:
        for suffix in suffixes:
            if chunk.endswith(suffix) and len(chunk)>len(suffix):
                stem=chunk[:-len(suffix)]
                if stem in ids:
                    result=ids[stem]
                    break
    token_cache[chunk]=result
    return result
# An example from a derivative entry such as 데이트하다 belongs to the noun stem.
def headword(word):
    if word in ids:return ids[word]
    if word.endswith(('하다','되다')) and word[:-2] in ids:return ids[word[:-2]]
    return None

freq=Counter()
edges=Counter()
heads=Counter()
documents=0
seen=set()
with zipfile.ZipFile(archive) as z:
    for name in z.namelist():
        if not re.search(r'/krdict/\d+\.xml$',name):continue
        with z.open(name) as fd:
            buf=re.sub(rb'[\x00-\x08\x0b\x0c\x0e-\x1f]',b'',fd.read())
            for _,entry in ET.iterparse(io.BytesIO(buf),events=('end',)):
                if entry.tag!='LexicalEntry':continue
                word=entry.find('Lemma/feat[@att="writtenForm"]').get('val')
                head=headword(word)
                for example in entry.findall('Sense/SenseExample'):
                    terms=set()
                    for e in example.findall('feat[@att="example"]'):
                        for chunk in token_pattern.findall(e.get('val','')):
                            idx=token(chunk)
                            if idx is not None:terms.add(idx)
                    if head is not None:terms.add(head)
                    if len(terms)<2 or len(terms)>16:continue
                    terms=tuple(sorted(terms))
                    # Deduplicate equivalent context bags to limit repetition.
                    key=(head,terms)
                    if key in seen:continue
                    seen.add(key);documents+=1;freq.update(terms)
                    for a,b in combinations(terms,2):
                        edge=(a,b)
                        edges[edge]+=1
                        if head in edge:heads[edge]+=1
                entry.clear()
        print(name,documents,len(edges),flush=True)

neighbors=defaultdict(list)
for (a,b),count in edges.items():
    head_count=heads[(a,b)]
    # A rare accidental appearance is less informative than a repeated one.
    pmi=math.log((count+.25)*documents/((freq[a]+3)*(freq[b]+3)))
    if pmi<.5 or (count==1 and head_count==0 and pmi<3):continue
    weight=max(0,pmi)/(max(0,pmi)+3)*(count+.5*head_count)/(count+.5*head_count+2)
    record=(b,count,head_count,round(weight*1000))
    neighbors[a].append(record)
    neighbors[b].append((a,*record[1:]))
# Keep the strongest 100 edges per word. Pair lookup can use either direction.
data={}
for idx,row in neighbors.items():
    ranked=sorted(row,key=lambda r:(-r[3],-r[1],r[0]))
    chosen=ranked[:100]+[r for r in ranked[100:] if (r[1]>=2 or r[2]>0) and r[3]>=100]
    data[str(idx)]=[value for record in chosen for value in record]
result={'words':words,'frequency':[freq[i] for i in range(len(words))],'documents':documents,'generic':[ids[w] for w in sorted(generic) if w in ids],'entries':data}
with gzip.open(out/'usage-associations.json.gz','wt',encoding='utf8',compresslevel=9) as f:json.dump(result,f,ensure_ascii=False,separators=(',',':'))
print('words',len(words),'entries',len(data),'retained',sum(len(v) for v in data.values()),flush=True)
for a,b in [('영화관','데이트'),('우비','소설'),('목욕탕','각질'),('수도','공사'),('영화관','티켓'),('이별','지구')]:
    if a not in ids or b not in ids: print(a,b,'missing'); continue
    pair=tuple(sorted((ids[a],ids[b])));print(a,b,'count',edges[pair],'head',heads[pair],freq[ids[a]],freq[ids[b]],flush=True)
