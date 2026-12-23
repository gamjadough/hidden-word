import http from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { createGame } from './engine.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const data = process.env.HIDDEN_DATA || join(root, 'data');
const hostPort = Number(process.env.HIDDEN_HOST_PORT || 4317);
const hostOrigin = `http://127.0.0.1:${hostPort}`;
mkdirSync(data, { recursive: true });
const statePath = join(data, 'game.json');
const keyPath = join(data, 'host-key.txt');
const key = existsSync(keyPath) ? readFileSync(keyPath, 'utf8').trim() : randomBytes(24).toString('hex');
if (!existsSync(keyPath)) writeFileSync(keyPath, key);
let game;
try {
  const model = JSON.parse(readFileSync(join(data, 'model.json'), 'utf8'));
  const bin = readFileSync(join(data, 'vectors.bin'));
  const vectorData = new Float32Array(bin.buffer, bin.byteOffset, bin.length / 4);
  const dictionary = JSON.parse(readFileSync(join(data, 'lexicon.json'), 'utf8'));
  const nounWords = JSON.parse(gunzipSync(readFileSync(join(data, 'noun-index.json.gz'))).toString('utf8'));
  const englishTerms = JSON.parse(gunzipSync(readFileSync(join(data, 'english-terms.json.gz'))));
  const englishData = new Int8Array(gunzipSync(readFileSync(join(data, 'numberbatch-context.bin.gz'))));
  const senseContext = JSON.parse(gunzipSync(readFileSync(join(data, 'sense-context.json.gz'))));
  const usageData = JSON.parse(gunzipSync(readFileSync(join(data, 'usage-associations.json.gz'))));
  const curated = existsSync(join(data, 'nouns.txt')) ? readFileSync(join(data, 'nouns.txt'), 'utf8').trim().split(/\s+/) : model.nouns;
  const previous = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  game = createGame({model, vectorData, dictionary, curated, nounWords, englishTerms, englishData, senseContext, usageData, previous, randomInt, onSave(next) {
    writeFileSync(statePath + '.tmp', JSON.stringify(next));
    renameSync(statePath + '.tmp', statePath);
  }});
} catch (error) { console.error('모델 준비 필요:', error.message); }
function view() { return game ? game.view() : {phase:'choosing', candidates:[], answer:null, hints:[], usedCount:0, model:null}; }
function action(name,p) { if (!game) throw Error('먼저 모델을 준비해 주세요.'); game.action(name,p); }
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
const files = { '/style.css': ['style.css', 'text/css; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'] };
function server() {
  return http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, hostOrigin).pathname;
      if (req.method === 'GET' && files[path]) { const [f, type] = files[path]; return send(res, 200, readFileSync(join(root, 'public', f)), type); }
      if (req.method === 'GET' && path === `/host/${key}`) return send(res, 200, readFileSync(join(root, 'public', 'host.html')), 'text/html; charset=utf-8');
      if (req.headers.authorization !== `Bearer ${key}`) return send(res, 404, { error: '페이지를 찾을 수 없습니다.' });
      if (req.method === 'GET' && path === '/api/state') return send(res, 200, view());
      if (req.method === 'POST' && path === '/api/action' && req.headers.origin === hostOrigin) {
        let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 16000) throw Error('요청이 너무 큽니다.'); }
        const p = JSON.parse(body); action(p.action, p); return send(res, 200, view());
      }
      send(res, 404, { error: '페이지를 찾을 수 없습니다.' });
    } catch (error) { send(res, 400, { error: error.message }); }
  });
}
const host = server();
host.listen(hostPort, '127.0.0.1', () => {
  const url = `${hostOrigin}/host/${key}`;
  console.log(`진행자: ${url}\n종료하려면 Ctrl+C`);
  if (process.argv.includes('--open')) spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
});
