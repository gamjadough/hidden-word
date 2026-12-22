"""Extract NIKL Urimalsaem definitions and sense relations for offline play.

Usage: python prepare-lexicon.py korean-dict-nikl-master.zip
The input archive is from https://github.com/spellcheck-ko/korean-dict-nikl.
Only dictionary definitions and lexical relations are processed, not examples or media.
"""

import collections
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

DATA = Path(__file__).resolve().parent / 'data'
model = json.loads((DATA / 'model.json').read_text(encoding='utf-8'))
vector_words = set(model['words'])
candidate_words = set((DATA / 'nouns.txt').read_text(encoding='utf-8-sig').split())
word_pattern = re.compile(r'^[가-힣]{1,12}$')
chunk_pattern = re.compile(r'[가-힣]+')
types = {'비슷한말': 's', '동의어': 's', '반대말': 'a', '반의어': 'a', '상위어': 'h', '하위어': 'l',
         '본말': 'v', '준말': 'v', '참고 어휘': 'r', '참고어휘': 'r'}
suffixes = sorted('으로부터 에게서 한테서 에서부터 에게까지 에서까지 에서는 에서도 에게는 에게도 으로는 으로도 이라는 이란 이라고 이라며 이라서 이므로 이지만 이었으며 이었고 이었거나 이었다 이며 이고 이거나 이라 이나 이란 이나마 에서 에게 한테 께서 께 로서 로써 으로 까지 부터 처럼 보다 만큼 마다 조차 마저 하고 이랑 와도 과도 에는 에도 의도 이다 인가 인데 인지 이면 이면은 이며 인지라 이니 이나 이든 이라는 것이 있는 없는 하는 되는 된 한 할 인 을 를 이 가 은 는 의 에 와 과 로 도 만 랑 밖에'.split(), key=len, reverse=True)
stopwords = set('그 이 저 것 수 등 말 때 따위 어떤 무엇 어떠한 하는 하다 되다 있다 없다 있는 없는 같은 위 아래 서로 또는 따라서 각각 여러 하나 주로 보통 일반 매우 가장 대하여 의하여 아니다 대개 정도 모양 상태 경우 의미 뜻 이름 일종 종류 한가지 나타내다 이르다 부르다 가리키다 말하다 사용하다 쓰다 포함하다 만들다 이룬 이르는 일컫는 나타내는 말하는 가리키는 쓰는 하는 되거나 되어 되는 있다 없다 된다 한다 이다 이것 그것 여기 저기 자주 특히 더욱 아주 비교적 대체로 흔히 일정한 특정한 해당 같은 다른 여러 가지 각종 각각 많은 조금 모두 각각 일부 한때 이와 그와 같은 있다 없다 이상 이하 이상으로 이르는 말이다'.split())


def headword(raw):
    value = unicodedata.normalize('NFC', raw or '').strip()
    value = re.sub(r'\d+$', '', value).replace('-', '').replace('^', '')
    return value if word_pattern.fullmatch(value) else None


def read_records(archive):
    records = collections.defaultdict(list)
    raw_types = collections.Counter()
    relation_counts = collections.Counter()
    all_records = 0
    with zipfile.ZipFile(archive) as source:
        paths = sorted(name for name in source.namelist() if '/opendict/' in name and name.endswith('.xml'))
        if not paths:
            raise ValueError('우리말샘 XML 파일이 ZIP에 없습니다.')
        revision = source.comment.decode('ascii', 'ignore').strip()
        for path in paths:
            with source.open(path) as stream:
                context = ET.iterparse(stream, events=('start', 'end'))
                _, root = next(context)
                for event, item in context:
                    if event != 'end' or item.tag != 'item':
                        continue
                    all_records += 1
                    word = headword(item.findtext('wordInfo/word'))
                    sense = item.find('senseInfo')
                    code = item.findtext('target_code')
                    if word and sense is not None and code and sense.findtext('type') == '일반어':
                        pos = sense.findtext('pos') or ''
                        definition = sense.findtext('definition') or ''
                        if definition and (word in vector_words or word in candidate_words or pos in ('명사', '대명사', '수사')):
                            links = []
                            for link in sense.findall('relation_info'):
                                relation = (link.findtext('type') or '').strip()
                                raw_types[relation] += 1
                                target = headword(link.findtext('word'))
                                target_code = link.findtext('link_target_code')
                                if relation in types and target and target != word:
                                    links.append((types[relation], int(target_code or 0), target))
                                    relation_counts[relation] += 1
                            records[word].append((int(code), definition, links, pos))
                    item.clear()
                    root.clear()
            print(f'{Path(path).name}: {all_records:,} senses processed; {len(records):,} words retained', flush=True)
    return records, relation_counts, raw_types, revision, all_records


def tokenize(definition, vocabulary, lexical_words, own_word):
    terms = []
    for chunk in chunk_pattern.findall(definition):
        if chunk in stopwords or chunk == own_word:
            continue
        term = chunk if chunk in lexical_words else None
        if not term:
            for suffix in suffixes:
                if chunk.endswith(suffix) and len(chunk) > len(suffix):
                    stem = chunk[:-len(suffix)]
                    if stem in lexical_words:
                        term = stem
                        break
        if not term and chunk in vocabulary:
            term = chunk
        if term and term not in stopwords and term != own_word:
            if term not in terms:
                terms.append(term)
    return terms[:48]


def build(archive):
    records, relation_counts, raw_types, revision, total = read_records(archive)
    lexical_words = set(records)
    vocabulary = lexical_words | vector_words
    term_counts = collections.Counter()
    entries = {}
    noun_count = 0
    for word, senses in records.items():
        result = []
        if any(pos in ('명사', '대명사', '수사') for _, _, _, pos in senses):
            noun_count += 1
        for code, definition, links, pos in senses:
            terms = tokenize(definition, vocabulary, lexical_words, word)
            # Keep a sentence-ending noun as separate evidence of a genus.
            last_sentence = definition.strip().rstrip('.').split('.')[-1]
            last_chunks = chunk_pattern.findall(last_sentence)
            genus = None
            if last_chunks and last_chunks[-1] in vocabulary and last_chunks[-1] not in stopwords and last_chunks[-1] != word:
                genus = last_chunks[-1]
            term_counts.update(set(terms))
            result.append([code, terms, genus, links])
        entries[word] = result
    output = {'version': 1, 'source': 'National Institute of Korean Language, Urimalsaem',
              'snapshot': '2026-06-02', 'mirror': 'https://github.com/spellcheck-ko/korean-dict-nikl',
              'revision': revision, 'license': 'CC BY-SA 2.0 KR', 'sourceSenses': total,
              'senseCount': sum(len(senses) for senses in entries.values()), 'nounCount': noun_count,
              'relationCounts': dict(relation_counts), 'termCounts': dict(term_counts), 'entries': entries}
    target = DATA / 'lexicon.json'
    temporary = target.with_suffix('.tmp')
    temporary.write_text(json.dumps(output, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    temporary.replace(target)
    print(f'{len(entries):,} words / {output["senseCount"]:,} senses / {sum(relation_counts.values()):,} relations, {target.stat().st_size / 1e6:.1f} MB')
    print('Relations:', dict(relation_counts), '\nSource relation labels:', dict(raw_types))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python prepare-lexicon.py korean-dict-nikl-master.zip')
    build(sys.argv[1])
