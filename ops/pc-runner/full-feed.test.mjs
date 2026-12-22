import assert from 'node:assert/strict';
import test from 'node:test';
import {BinaryWriter} from '@bufbuild/protobuf/wire';
import {decodeFeed, FullFeed, SessionBars} from './full-feed.mjs';
import {Coordinator} from './coordinator.mjs';
import {coordinatorRequest} from '../../share-key/private-worker.mjs';

const day = '2026-12-22';
const start = Date.parse(day + 'T09:15:00+05:30');
const equity = 'NSE_EQ|INE123456789';
const nifty = 'NSE_INDEX|Nifty 50';
const at = minute => start + minute * 60000;
const nested = (n, data) => new BinaryWriter().tag(n, 2).bytes(data).finish();
function frame(key, i, volume = 10, interval = 'I1') {
  const candle = new BinaryWriter().tag(1, 2).string(interval)
    .tag(2, 1).double(20+i).tag(3, 1).double(23+i)
    .tag(4, 1).double(19+i).tag(5, 1).double(21+i)
    .tag(6, 0).uint64(volume).tag(7, 0).uint64(at(i)).finish();
  const index = key === nifty;
  const market = nested(index ? 2 : 4, nested(1, candle));
  const entry = new BinaryWriter().tag(1, 2).string(key)
    .tag(2, 2).bytes(nested(2, nested(index ? 2 : 1, market))).finish();
  return nested(2, entry).slice().buffer;
}

test('Full V3 index and equity OHLCV requires a complete closed interval', () => {
  for (const key of [nifty, equity]) {
    const bars = new SessionBars(day);
    const write = (i, volume) => {
      for (const [name, row] of decodeFeed(frame(key, i, volume))) bars.update(name, row, at(i));
    };
    write(0, 1);
    for (const i of [0,1,2,3,4]) write(i);
    assert.equal(bars.completed(key, at(5)), undefined);
    write(5);
    assert.deepEqual(bars.completed(key, at(5)).data.candles,
      [[new Date(start).toISOString(), 20, 27, 19, 25, 50]]);
    assert.equal(bars.completed(key, at(10)), undefined);
    assert.deepEqual(decodeFeed(frame(key, 2, 10, '1d')), []);
  }
});

test('REST repairs gaps and excludes a candle still forming when requested', () => {
  const bars = new SessionBars(day);
  for (const i of [0,1,3,4,5,6,7,8,9,10]) bars.update(equity, decodeFeed(frame(equity,i))[0][1], at(i));
  assert.equal(bars.completed(equity, at(10)), undefined);
  const row = i => [new Date(at(i)).toISOString(),1,2,1,2,3];
  bars.seed(equity, {status:'success',data:{candles:[row(0),row(5)]}}, at(6));
  const result = bars.completed(equity, at(10)).data.candles;
  assert.deepEqual(result[1], row(0));
  assert.equal(result[0][1], 25);
});

class Socket extends EventTarget {
  accept() {}
  send(bytes) { this.request = JSON.parse(new TextDecoder().decode(bytes)); }
  close() { this.dispatchEvent(new Event('close')); }
}

test('reconnects with all 270 equities and resets incomplete minutes', async () => {
  let now = start;
  const sockets = [];
  const env = {BRIDGE_ORIGIN:'https://example.pages.dev', BACKEND:{fetch:async () => {
    sockets.push(new Socket());
    return {webSocket:sockets.at(-1)};
  }}};
  const feed = new FullFeed(env, () => now, day);
  for (let i=0;i<270;i++) feed.keys.add('NSE_EQ|' + String(i).padStart(12,'0'));
  await feed.maintain({until:now+90000});
  assert.equal(sockets[0].request.data.mode, 'full');
  assert.equal(sockets[0].request.data.instrumentKeys.length, 270);
  sockets[0].close();
  await feed.maintain({until:now+90000});
  assert.equal(sockets.length,1);
  now+=20000;
  await feed.maintain({until:now+90000});
  assert.deepEqual(sockets[1].request.data,sockets[0].request.data);
  feed.stop();
  assert.equal(feed.socket,null);
});

test('lease-fenced batch serves stream during REST cooldown and stops on release', async () => {
  let now = start;
  const socket = new Socket();
  const storage = new Map();
  storage.put = storage.set.bind(storage);
  const env = {HYBRID_ACTIVE:'yes', VERIFIED_HOLIDAYS:'{"2026-12-25":"holiday"}',
    BRIDGE_ORIGIN:'https://fixture.pages.dev', BACKEND:{fetch:async()=>({webSocket:socket})}};
  const coordinator = new Coordinator({storage,waitUntil(){}},env,()=>now);
  const lease = {actor:'cloud',mode:'intraday',day,id:'abc',until:now+90000};
  storage.set('control',{lease,preference:'AUTO'});
  storage.set('upstox:candles:pause',{until:at(15)});
  const call = (op, fields={}) => coordinator.control({mode:lease.mode,id:lease.id,op,...fields},'cloud');
  for (let i=0;i<=5;i++) {
    now=at(i);
    await call('renew',{instruments:[equity,nifty]});
    socket.dispatchEvent(new MessageEvent('message',{data:frame(equity,i)}));
  }
  assert.equal((await call('bars',{id:'expired'})).status,409);
  const response = await (await call('bars')).json();
  assert.equal(response.candles[equity][0][5],50);
  assert.equal(response.candles[nifty],undefined);
  assert.equal(storage.has('upstox:reads'),false);
  await call('release');
  assert.equal(coordinator.feed.socket,null);
  assert.equal((await call('bars')).status,409);
});

test('private socket authorization rejects redirects off Upstox', async t => {
  const env={HYBRID_ONLY:'yes',ENABLE_ACCESS:'yes',ACCESS_DB:{prepare(){}},PRIVATE:{get(){},put(){}},
    ACCESS_SESSION_SECRET:'a'.repeat(43),PUBLISH_TOKEN:'b'.repeat(43),UPSTOX_ANALYTICS_TOKEN:'c'.repeat(32)};
  const get=t.mock.method(globalThis,'fetch',async()=>Response.json({data:{authorized_redirect_uri:'wss://upstox.com.example/ws'}}));
  const req=new Request('https://scan-k7m4q9.pages.dev/_hybrid/full',{headers:{Upgrade:'websocket'}});
  assert.equal((await coordinatorRequest(req,env)).status,502);
  assert.equal(get.mock.callCount(),1);
});

test('legacy PC can recover prior trading day roster over a holiday weekend', async () => {
  const {previousRoster} = await import('./coordinator.mjs');
  const snapshot = {opening_liquidity_session:'2026-12-24',
    opening_liquidity_symbols:['ABC','ABC','UNMAPPED']};
  const directory = {ABC:'INE123456789'};
  const keys = previousRoster(snapshot, '2026-12-28', {'2026-12-25':'holiday'}, directory);
  assert.equal(keys.length, 11);
  assert.ok(keys.includes(nifty));
  assert.ok(keys.includes(equity));
  assert.deepEqual(previousRoster(snapshot, '2026-12-29', {}, directory), []);
});
