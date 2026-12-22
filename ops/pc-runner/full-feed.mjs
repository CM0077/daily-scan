import {BinaryReader} from '@bufbuild/protobuf/wire';

const minute = 60_000;
const bar = 5 * minute;
const encoder = new TextEncoder();

// Upstox MarketDataFeed.proto v3. Skip depth, Greeks and other unused fields.
function fields(bytes, visit) {
  const reader = new BinaryReader(bytes);
  while (reader.pos < reader.len) {
    const [field, wire] = reader.tag();
    if (!visit(field, wire, reader)) reader.skip(wire, field);
  }
}

function messages(bytes, field, consume) {
  fields(bytes, (id, wire, reader) => {
    if (id !== field || wire !== 2) return false;
    consume(reader.bytes());
    return true;
  });
}

function ohlc(bytes) {
  const row = [0, 0, 0, 0, 0, 0];
  let interval;
  fields(bytes, (id, wire, reader) => {
    if (id === 1 && wire === 2) interval = reader.string();
    else if (id >= 2 && id <= 5 && wire === 1) row[id - 1] = reader.double();
    else if ((id === 6 || id === 7) && wire === 0) row[id === 6 ? 5 : 0] = Number(reader.uint64());
    else return false;
    return true;
  });
  const [time, open, high, low, close, volume] = row;
  if (interval === 'I1' && Number.isSafeInteger(time) && time % minute === 0 &&
      row.every(Number.isFinite) && Number.isSafeInteger(volume) && volume >= 0 &&
      low > 0 && low <= Math.min(open, close) && Math.max(open, close) <= high) return row;
}

export function decodeFeed(data) {
  const updates = [];
  messages(new Uint8Array(data), 2, entry => {
    let key, feed;
    fields(entry, (id, wire, reader) => {
      if (wire !== 2) return false;
      if (id === 1) key = reader.string();
      else if (id === 2) feed = reader.bytes();
      else return false;
      return true;
    });
    if (!key || !feed) return;
    const index = key.startsWith('NSE_INDEX|');
    messages(feed, 2, full => messages(full, index ? 2 : 1, market =>
      messages(market, index ? 2 : 4, candles => messages(candles, 1, bytes => {
        const row = ohlc(bytes);
        if (row) updates.push([key, row]);
      }))));
  });
  return updates;
}

function validBar(row) {
  if (!Array.isArray(row) || row.length < 6) return false;
  const [, o, h, l, c, v] = row;
  return row.slice(1, 6).every(Number.isFinite) && l > 0 &&
    l <= Math.min(o, c) && Math.max(o, c) <= h && v >= 0;
}

export class SessionBars {
  constructor(day) {
    this.open = Date.parse(day + 'T09:15:00+05:30');
    this.minutes = new Map();
    this.history = new Map();
  }

  update(key, row, now) {
    const time = row[0];
    if (time < this.open || time > now || time >= this.open + 375 * minute) return;
    let rows = this.minutes.get(key);
    if (!rows) this.minutes.set(key, rows = new Map());
    // Replace successive updates for a minute. Volume is cumulative within I1.
    rows.set(time, row);
  }

  seed(key, payload, requestedAt) {
    if (payload?.status !== 'success' || !Array.isArray(payload.data?.candles)) return;
    const history = new Map();
    for (const row of payload.data.candles) {
      if (!validBar(row) || typeof row[0] !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row[0])) continue;
      const time = Date.parse(row[0]);
      if (time < this.open || time % bar !== 0 || time + bar > requestedAt) continue;
      if (history.has(time)) return;
      history.set(time, row.slice(0, 6));
    }
    this.history.set(key, history);
  }

  completed(key, now) {
    const rows = this.minutes.get(key);
    const end = Math.floor(now / bar) * bar;
    // Require a tick from the next interval before trusting the final minute.
    if (!rows || end <= this.open || !rows.has(end)) return;
    const result = [];
    for (let time = this.open; time < end; time += bar) {
      const saved = this.history.get(key)?.get(time);
      if (saved) {
        result.push(saved);
        continue;
      }
      const parts = Array.from({length: 5}, (_, i) => rows.get(time + i * minute));
      if (parts.some(row => !row)) return;
      result.push([new Date(time).toISOString(), parts[0][1],
        Math.max(...parts.map(row => row[2])), Math.min(...parts.map(row => row[3])),
        parts[4][4], parts.reduce((sum, row) => sum + row[5], 0)]);
    }
    return {status: 'success', data: {candles: result.reverse()}};
  }
}

// One outbound connection per active coordinator. The runner renews every 20s.
export class FullFeed {
  constructor(env, clock, day) {
    this.env = env;
    this.clock = clock;
    this.day = day;
    this.bars = new SessionBars(day);
    this.keys = new Set();
    this.sent = new Set();
    this.retryAt = 0;
    this.backoff = 5000;
    this.hits = 0;
    this.misses = 0;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.expiry);
    this.disconnect();
  }

  disconnect() {
    const socket = this.socket;
    this.socket = null;
    this.sent.clear();
    // Never combine partial minutes from opposite sides of an outage.
    this.bars.minutes.clear();
    try { socket?.close(1000, 'Session ended'); } catch {}
  }

  maintain(lease) {
    const now = this.clock();
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.stop(), Math.max(0, lease.until - now));
    this.expiry.unref?.();
    if (this.socket && now >= this.bars.open && now - this.lastFrame > 75_000) this.disconnect();
    if (this.socket) this.subscribe();
    else if (!this.stopped && !this.connecting && now >= this.retryAt && this.keys.size) {
      this.connecting = this.connect().finally(() => { this.connecting = null; });
    }
    return this.connecting;
  }

  fail() {
    this.disconnect();
    this.retryAt = this.clock() + this.backoff;
    this.backoff = Math.min(300_000, this.backoff * 2);
  }

  subscribe() {
    const instrumentKeys = [...this.keys].filter(key => !this.sent.has(key));
    if (!instrumentKeys.length) return;
    try {
      this.socket.send(encoder.encode(JSON.stringify({
        guid: crypto.randomUUID(), method: 'sub', data: {mode: 'full', instrumentKeys}
      })));
      for (const key of instrumentKeys) this.sent.add(key);
    } catch { this.fail(); }
  }

  async connect() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await this.env.BACKEND.fetch(new Request(this.env.BRIDGE_ORIGIN + '/_hybrid/full', {
        headers: {Upgrade: 'websocket'}, signal: controller.signal
      }));
      const socket = response.webSocket;
      if (!socket) {
        this.failure = response.status;
        this.fail();
        return;
      }
      socket.binaryType = 'arraybuffer';
      socket.accept();
      if (this.stopped) {
        socket.close(1000, 'Expired');
        return;
      }
      this.failure = null;
      this.socket = socket;
      this.lastFrame = this.clock();
      const failed = () => { if (this.socket === socket) this.fail(); };
      socket.addEventListener('error', failed);
      socket.addEventListener('close', failed);
      socket.addEventListener('message', event => {
        if (this.socket !== socket) return;
        try {
          if (!(event.data instanceof ArrayBuffer)) return failed();
          const now = this.clock();
          for (const [key, row] of decodeFeed(event.data)) {
            if (!this.sent.has(key)) continue;
            this.bars.update(key, row, now);
            this.lastFrame = now;
            this.backoff = 5000;
          }
        } catch { failed(); }
      });
      this.subscribe();
    } catch { this.fail(); }
    finally { clearTimeout(timeout); }
  }
}

// The authenticated cloud status job can check the transport before the open.
// It never requests a lease, publishes data or shares the upstream URL.
export async function checkFullFeed(env, clock, day) {
  const feed = new FullFeed(env, clock, day);
  feed.keys.add('NSE_INDEX|Nifty 50');
  try {
    await feed.connect();
    if (!feed.socket) return {socket: false, status: feed.failure ?? 0};
    const socket = feed.socket;
    const binary = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 3500);
      socket.addEventListener('message', event => {
        clearTimeout(timer);
        resolve(event.data instanceof ArrayBuffer && event.data.byteLength > 0);
      }, {once: true});
    });
    return {socket: feed.socket === socket, binary};
  } finally {
    feed.stop();
  }
}
