import io, sys, zipfile, xml.etree.ElementTree as ET, re, gzip, json
from pathlib import Path
import h5py, numpy as np
archive, source, out = sys.argv[1:]
out=Path(out)
f=h5py.File(source)
labels=f['mat/axis1'][:]
index={x.decode()[6:]:i for i,x in enumerate(labels) if x.startswith(b'/c/en/') and b'/' not in x[6:]}
stop=set('a an the to of in on at for as and or by from with be is are someone something one ones person thing etc'.split())
mapping={}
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
                        for eq in sense.findall('Equivalent'):
                            if eq.find('feat[@att="language"]').get('val')!='영어':continue
                            lemma=eq.find('feat[@att="lemma"]')
                            if lemma is None:continue
                            groups=[terms(s) for s in re.split('[;,/]',lemma.get('val',''))]
                            for group in groups:
                                if group and len(group)<=6: mapping.setdefault(word,[]).append(group)
                elem.clear()
        print(filename,len(mapping),flush=True)
keys=sorted({t for groups in mapping.values() for group in groups for t in group},key=index.get)
ids={t:i for i,t in enumerate(keys)}
data={w:list(dict.fromkeys(tuple(ids[t] for t in g) for g in groups)) for w,groups in mapping.items()}
vec=f['mat/block0_values'][[index[t] for t in keys],:]
with gzip.open(out/'english-terms.json.gz','wt',encoding='utf-8',compresslevel=9) as g:json.dump(data,g,ensure_ascii=False,separators=(',',':'))
with gzip.open(out/'numberbatch.bin.gz','wb',compresslevel=9) as g:g.write(vec.tobytes())
print('words',len(data),'vectors',vec.shape)

