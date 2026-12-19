// Precise time from the PC (which keeps NTP time): a few time.ping round trips, the quickest one wins.
// serverNow ≈ server_time + rtt/2. The server answers one message at a time and waits for a Claude turn to finish,
// so a ping sent during a turn comes back late: such samples (rtt > 600 ms) are dropped and the burst retried.

import { syncPrecise } from './kyiv.js';

const BURST = 3, GAP_MS = 300, WAIT_MS = 1500, MAX_RTT = 600;
const EVERY_MS = 10 * 60e3, RETRY_MS = 20e3, MAX_RETRIES = 4;

/** getClient() -> the current ZhuzhykClient (it is replaced when the settings change). */
export function createTimeSync(getClient, log = () => {}) {
  let samples = null;       // the burst in progress: [{ off, rtt }]
  let timers = [];
  let retries = 0;
  let periodic = 0;
  let last = null;          // { off, rtt, at } of the last applied sample (debug)

  function clear() { for (const t of timers) clearTimeout(t); timers = []; }

  /** Sends a burst of pings now (on connect, every 10 minutes, or by hand). */
  function burst() {
    const c = getClient();
    if (!c || !c.connected || samples) return false;
    samples = [];
    clear();
    for (let i = 0; i < BURST; i++) {
      timers.push(setTimeout(() => { const cc = getClient(); if (cc && cc.connected) cc.send('time.ping', { t0: Date.now() }); }, i * GAP_MS));
    }
    timers.push(setTimeout(finish, (BURST - 1) * GAP_MS + WAIT_MS));
    return true;
  }

  function finish() {
    const got = samples || [];
    samples = null;
    const best = got.filter((s) => s.rtt <= MAX_RTT).sort((a, b) => a.rtt - b.rtt)[0];
    if (best) {
      retries = 0;
      syncPrecise(Date.now() + best.off);
      last = { ...best, at: Date.now() };
      log('info', `time sync: rtt ${best.rtt} ms, offset ${Math.round(best.off)} ms (${got.length} samples)`);
    } else if (retries++ < MAX_RETRIES) {
      log('info', `time sync: no quick sample (${got.length}), retry`);   // the server was busy with a turn
      timers.push(setTimeout(burst, RETRY_MS));
    } else retries = 0;
  }

  /** time.pong arrived: { t0, server_time }. */
  function pong(p) {
    const now = Date.now();
    const t0 = Number(p && p.t0), st = Number(p && p.server_time);
    if (!Number.isFinite(t0) || !Number.isFinite(st)) return;
    const rtt = now - t0;
    if (rtt < 0 || rtt > 30000) return;
    const sample = { off: st + rtt / 2 - now, rtt };   // trusted − TV clock, measured at this moment
    if (samples) samples.push(sample);
    else if (rtt <= MAX_RTT) { syncPrecise(now + sample.off); last = { ...sample, at: now }; }   // a stray late pong
  }

  /** The connection came up: sync now and then every 10 minutes. */
  function online() {
    retries = 0;
    samples = null;
    clear();
    timers.push(setTimeout(burst, 400));   // after the first burst of server news on connect
    clearInterval(periodic);
    periodic = setInterval(burst, EVERY_MS);
  }

  return { burst, pong, online, last: () => last };
}
