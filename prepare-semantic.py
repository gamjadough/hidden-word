import io, sys, zipfile, xml.etree.ElementTree as ET, re, gzip, json
from pathlib import Path
import h5py, numpy as np
from collections import Counter
import math
archive, source, out = sys.argv[1:]
out=Path(out)
f=h5py.File(source)
labels=f['mat/axis1'][:]
index={x.decode()[6:]:i for i,x in enumerate(labels) if x.startswith(b'/c/en/') and b'/' not in x[6:]}
stop=set('a an the to of in on at for as and or by from with be is are someone something one ones person thing etc'.split())
mapping={}
contexts={}
model=json.loads((out/'model.json').read_text(encoding='utf8')) if (out/'model.json').exists() else json.loads(gzip.decompress((out/'model.json.gz').read_bytes()))
ko_index={w:i for i,w in enumerate(model['words'])}
ko_stop=set('그 이 저 것 수 등 말 때 따위 어떤 무엇 어떠한 하는 하다 되다 있다 없다 있는 없는 같은 위 아래 서로 또는 따라서 각각 여러 하나 주로 보통 일반 매우 가장 대하여 의하여 아니다 대개 정도 모양 상태 경우 의미 뜻 이름 일종 종류 한가지 나타내다 이르다 부르다 가리키다 말하다 사용하다 쓰다 포함하다 만들다 이룬 이르는 일컫는 나타내는 말하는 가리키는 쓰는 되거나 되어 되는 된다 한다 이다 이것 그것 여기 저기 자주 특히 더욱 아주 비교적 대체로 흔히 일정한 특정한 해당 다른 가지 각종 많은 조금 모두 일부 한때 이와 이상 이하 이상으로'.split())
ko_suffix=sorted('으로부터 에게서 한테서 에서부터 에게까지 에서까지 에서는 에서도 에게는 에게도 으로는 으로도 이라는 이란 이라고 이라며 이라서 이므로 이지만 이었다 에서 에게 한테 께서 께 로서 로써 으로 까지 부터 처럼 보다 만큼 마다 조차 마저 하고 이랑 와도 과도 에는 에도 의도 이다 인가 인데 인지 이면 이며 이나 이든 있는 없는 하는 되는 된 한 할 인 을 를 이 가 은 는 의 에 와 과 로 도 만 랑 밖에'.split(),key=len,reverse=True)
en_stop=stop|set('that which who whose whom this these those such it its their they he she his her we our you your i me my can could used using use usually generally often sometimes especially form kind type way make made makes mean means meaning refers refer state act action case certain particular part process time other another more most through between according when while if without about up down out into than also being been had has have does do did not no very much many some any all each both same different given get gets got take takes taken say saying called place object objects people things someone something ones oneself own necessary necessary etc word words'.split())
def korean_terms(s,own):
    result=[]
    for chunk in re.findall('[가-힣]+',s):
        if len(chunk)<2 or chunk==own or chunk in ko_stop:continue
        for suf in ko_suffix:
            if chunk.endswith(suf) and len(chunk)-len(suf)>=2 and chunk[:-len(suf)] in ko_index:
                chunk=chunk[:-len(suf)]
                break
        if chunk in ko_index and chunk not in ko_stop and chunk!=own: result.append(ko_index[chunk])
    return list(dict.fromkeys(result))[:32]
def definition_terms(s):
    return list(dict.fromkeys(w for w in re.findall('[a-z]+',s.lower()) if len(w)>2 and w not in en_stop and w in index))[:32]

def terms(s):
    s=re.sub(r'\([^)]*\)', '', s.lower()).strip()
    exact=re.sub(r'[^a-z0-9]+','_',s).strip('_')
    if exact in index: return [exact]
    return [w for w in re.findall('[a-z]+',s) if w in index and w not in stop]
with zipfile.ZipFile(archive) as z:
    for filename in z.namelist():
        if not re.search(r'/krdict/\d+\.xml$',filename):continue
        with z.open(filename) as stream:
            for _, elem in ET.iterparse(io.BytesIO(re.sub(rb'[\x00-\x08\x0b\x0c\x0e-\x1f]',b'',stream.read())),events=('end',)):
                if elem.tag!='LexicalEntry':continue
                word=elem.find('Lemma/feat[@att="writtenForm"]').get('val')
                if re.fullmatch('[가-힣]+',word):
                    for sense in elem.findall('Sense'):
                        definition=sense.find('feat[@att="definition"]')
                        korean=korean_terms(definition.get('val',''),word) if definition is not None else []
                        for eq in sense.findall('Equivalent'):
                            if eq.find('feat[@att="language"]').get('val')!='영어':continue
                            lemma=eq.find('feat[@att="lemma"]')
                            definition=eq.find('feat[@att="definition"]')
                            en=definition_terms(definition.get('val','')) if definition is not None else []
                            if en or korean: contexts.setdefault(word,[]).append((en,korean))
                            if lemma is None:continue
                            groups=[terms(s) for s in re.split('[;,/]',lemma.get('val',''))]
                            for group in groups:
                                if group and len(group)<=6: mapping.setdefault(word,[]).append(group)
                elem.clear()
        print(filename,len(mapping),flush=True)
keys=sorted({t for groups in mapping.values() for group in groups for t in group},key=index.get)
original=set(keys)
keys.extend(sorted({term for senses in contexts.values() for en,_ in senses for term in en}-original,key=index.get))
ids={t:i for i,t in enumerate(keys)}
data={w:list(dict.fromkeys(tuple(ids[t] for t in g) for g in groups)) for w,groups in mapping.items()}
indices=np.array([index[t] for t in keys])
order=np.argsort(indices)
sorted_vec=f['mat/block0_values'][indices[order],:]
vec=sorted_vec[np.argsort(order)]
context_data={w:list(dict.fromkeys((tuple(ids[t] for t in en),tuple(ko)) for en,ko in senses)) for w,senses in contexts.items()}
en_df=Counter(i for senses in context_data.values() for en,_ in senses for i in en)
ko_df=Counter(i for senses in context_data.values() for _,ko in senses for i in ko)
count=sum(len(senses) for senses in context_data.values())
weights=lambda freq: {i:round(math.log(1+count/(1+n)),3) for i,n in freq.items()}
with gzip.open(out/'sense-context.json.gz','wt',encoding='utf-8',compresslevel=9) as g:
    json.dump({'entries':context_data,'englishWeights':weights(en_df),'koreanWeights':weights(ko_df)},g,separators=(',',':'),ensure_ascii=False)
with gzip.open(out/'english-terms.json.gz','wt',encoding='utf-8',compresslevel=9) as g:json.dump(data,g,ensure_ascii=False,separators=(',',':'))
with gzip.open(out/'numberbatch-context.bin.gz','wb',compresslevel=9) as g:g.write(vec.tobytes())
print('words',len(data),'vectors',vec.shape)

