# Vector Mobile

A lightweight, OLED-first mobile port of Anki Vector's core architecture extracted from `kercre123/victor` — **180 KB total**, zero multi-GB assets, 60 FPS procedural face, Three.js 3D virtual world, camera vision, audio cues, and an ESP32 WebSocket bridge.

## Run on iPhone (GitHub Pages)
1. Enable **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main`, `/ (root)`)**.
2. Open the HTTPS link in **Safari** on your iPhone.
3. Tap **Share → Add to Home Screen** for fullscreen OLED launch with Camera & Audio enabled.

## Run on Android (Termux)
```bash
pkg update && pkg install -y python
python3 server.py 8080
```
Open `http://localhost:8080` in Chrome.

See [TERMUX_SETUP.md](./TERMUX_SETUP.md) for the full list of ported `kercre123/victor` configs, pruned assets, ESP32 WebSocket packet format, and Capacitor APK build instructions.
