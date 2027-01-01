/**
 * HardwareBridge — Single Hardware Abstraction Layer (HAL) for Vector outputs.
 * Isolates all tread motors, head servo, lift servo, and status LED commands so
 * the exact same BehaviorTree output drives:
 *   1. The virtual Three.js Vector in the 3D World overlay
 *   2. Any future physical ESP32 robot over WebSocket (`ws://<ESP32_IP>:<PORT>`)
 *
 * JSON packet format sent to ESP32 (throttled to ~20 Hz):
 *   { "type": "cmd", "l": -1..1, "r": -1..1, "head": -0.38..0.78, "lift": 0..1, "behavior": "...", "mood": "..." }
 */

export class HardwareBridge {
  constructor() {
    this.listeners = new Set();
    this.ws = null;
    this.wsUrl = '';
    this.status = 'disconnected'; // disconnected | connecting | connected | error
    this.lastSendTime = 0;
    this.lastCommand = {
      leftWheel: 0,
      rightWheel: 0,
      headAngle: 0.15,
      liftHeight: 0,
      behavior: 'Observing',
      mood: 'MedStim',
    };
    this.onStatusChange = null;
    this.txCount = 0;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _setStatus(status) {
    this.status = status;
    if (this.onStatusChange) this.onStatusChange(status, this.wsUrl);
  }

  connect(url) {
    const clean = (url || '').trim();
    if (!clean) {
      this.disconnect();
      return;
    }
    this.disconnect();
    this.wsUrl = clean;
    this._setStatus('connecting');

    try {
      this.ws = new WebSocket(clean);
      this.ws.onopen = () => {
        this._setStatus('connected');
      };
      this.ws.onclose = () => {
        this.ws = null;
        this._setStatus('disconnected');
      };
      this.ws.onerror = () => {
        this._setStatus('error');
      };
    } catch (_) {
      this._setStatus('error');
    }
  }

  disconnect() {
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
    this._setStatus('disconnected');
  }

  sendCommand(cmd) {
    this.lastCommand = cmd;
    // Notify local subscribers (3D virtual Vector, telemetry HUD) at full rate
    for (const fn of this.listeners) {
      fn(cmd);
    }

    // Stream to physical ESP32 over WebSocket at ~20 Hz
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const now = performance.now();
      if (now - this.lastSendTime >= 50) {
        this.lastSendTime = now;
        const packet = {
          type: 'cmd',
          l: Number(cmd.leftWheel.toFixed(3)),
          r: Number(cmd.rightWheel.toFixed(3)),
          head: Number(cmd.headAngle.toFixed(3)),
          lift: Number(cmd.liftHeight.toFixed(3)),
          behavior: cmd.behavior,
          mood: cmd.mood,
        };
        try {
          this.ws.send(JSON.stringify(packet));
          this.txCount++;
        } catch (_) {}
      }
    }
  }
}
