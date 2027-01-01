/**
 * Esp32Bridge.js
 * Bidirectional WebSocket Hardware Abstraction Layer for future physical ESP32 robot.
 *
 * Outgoing actuator packet (~20 Hz):
 *   { "cmd": "drive", "left_mmps": 0, "right_mmps": 0, "head_rad": 0.0, "lift_mm": 32, "leds": [[r,g,b],[r,g,b],[r,g,b]] }
 *
 * Incoming sensor telemetry JSON (injected directly into BehaviorTreeRuntime):
 *   { "tof_front_mm": 500, "tof_rear_mm": 500, "cliff": false, "touch_raw": 0, "gyro": {x,y,z}, "battery_mv": 4100 }
 */

export class Esp32Bridge {
  constructor() {
    this.ws = null;
    this.url = '';
    this.status = 'disconnected';
    this.lastSend_ms = 0;
    this.listeners = new Set();
    this.onStatus = null;
    this.onTelemetry = null;
    this.latestCmd = {
      left_mmps: 0,
      right_mmps: 0,
      head_rad: 0.14,
      lift_mm: 32,
      leds: [[0, 217, 163], [0, 190, 142], [0, 145, 108]],
      behavior: 'Observing',
      mood: 'MedStim',
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _setStatus(s) {
    this.status = s;
    this.onStatus?.(s, this.url);
  }

  connect(url) {
    const clean = (url || '').trim();
    if (!clean) { this.disconnect(); return; }
    this.disconnect();
    this.url = clean;
    this._setStatus('connecting');
    try {
      this.ws = new WebSocket(clean);
      this.ws.onopen = () => this._setStatus('connected');
      this.ws.onclose = () => { this.ws = null; this._setStatus('disconnected'); };
      this.ws.onerror = () => this._setStatus('error');
      this.ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          this.onTelemetry?.(msg);
        } catch (_) {}
      };
    } catch (_) {
      this._setStatus('error');
    }
  }

  disconnect() {
    if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
    this._setStatus('disconnected');
  }

  sendCommand(cmd) {
    this.latestCmd = cmd;
    for (const fn of this.listeners) fn(cmd);

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const now = performance.now();
      if (now - this.lastSend_ms >= 50) {
        this.lastSend_ms = now;
        try {
          this.ws.send(JSON.stringify({
            cmd: 'drive',
            left_mmps: Math.round(cmd.left_mmps),
            right_mmps: Math.round(cmd.right_mmps),
            head_rad: Number(cmd.head_rad.toFixed(3)),
            lift_mm: Math.round(cmd.lift_mm),
            leds: cmd.leds,
          }));
        } catch (_) {}
      }
    }
  }
}
