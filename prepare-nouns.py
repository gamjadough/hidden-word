"""Extract single-word noun spellings from the public Urimalsaem XML archive."""
import gzip
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

words = set()
with zipfile.ZipFile(sys.argv[1]) as archive:
    paths = sorted(name for name in archive.namelist() if '/opendict/' in name and name.endswith('.xml'))
    for path in paths:
        with archive.open(path) as stream:
            reader = ET.iterparse(stream, events=('start', 'end'))
            _, root = next(reader)
            for event, item in reader:
                if event != 'end' or item.tag != 'item':
                    continue
                sense = item.find('senseInfo')
                if sense is not None and sense.findtext('type') == '일반어' and sense.findtext('pos') in ('명사', '대명사', '수사'):
                    word = unicodedata.normalize('NFC', item.findtext('wordInfo/word') or '').strip()
                    word = re.sub(r'\d+$', '', word).replace('-', '').replace('^', '')
                    if re.fullmatch(r'[가-힣]{1,12}', word):
                        words.add(word)
                item.clear(); root.clear()
        print(f'{Path(path).name}: {len(words):,} nouns', flush=True)
target = Path(__file__).resolve().parent / 'data' / 'noun-index.json.gz'
with gzip.open(target, 'wt', encoding='utf-8', compresslevel=6) as out:
    json.dump(sorted(words), out, ensure_ascii=False, separators=(',', ':'))
print(f'{target.name}: {len(words):,} nouns', flush=True)
