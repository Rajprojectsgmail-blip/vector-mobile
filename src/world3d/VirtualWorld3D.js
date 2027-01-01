/**
 * VirtualWorld3D.js
 * Lightweight Three.js virtual desk environment with articulated Anki Vector robot.
 * Driven 100% by live Esp32Bridge commands emitted by BehaviorTreeRuntime + AnimationStreamer:
 *   - left_mmps / right_mmps -> differential drive tread kinematics
 *   - head_rad (-22°..+45°)  -> pivoting head with dynamic 184x96 emissive face texture
 *   - lift_mm (32..92 mm)    -> articulated lift arm
 *   - leds [[r,g,b] x3]      -> 3 glowing RGB backpack LED bars
 *   - Light Cube with corner LEDs & Charger Dock
 */

export class VirtualWorld3D {
  constructor(container, faceCanvas, hal) {
    this.container = container;
    this.faceCanvas = faceCanvas;
    this.hal = hal;

    this.active = false;
    this.initialized = false;
    this.scene = null;
    this.camera = null;
    this.renderer = null;

    this.robot = null;
    this.headPivot = null;
    this.liftPivot = null;
    this.faceTex = null;
    this.ledMats = [];
    this.wheels = [];
    this.cube = null;

    this.pose = { x: 0, z: 0.25, yaw: 0 };
    this.orbit = { yaw: 0.58, pitch: 0.48, dist: 2.35, dragging: false, lx: 0, ly: 0 };
    this.cmd = {
      left_mmps: 0, right_mmps: 0, head_rad: 0.14, lift_mm: 32,
      leds: [[0, 217, 163], [0, 190, 142], [0, 145, 108]],
    };
    this.arenaRadius = 1.65;
    this.hal.subscribe((c) => { this.cmd = c; });
  }

  async ensureInit() {
    if (this.initialized) return true;
    let THREE;
    try {
      THREE = await import('../../vendor/three/three.module.js');
    } catch (_) {
      this.container.innerHTML = '<div style="color:#9aa7b4;padding:24px;text-align:center;font-size:13px;">Three.js failed to load. Procedural Face, Behavior Tree & Real Audio continue locally.</div>';
      return false;
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f1318);
    this.scene.fog = new THREE.Fog(0x0f1318, 4.5, 9.5);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 25);
    this.camera.position.set(1.45, 1.32, 2.15);
    this.camera.lookAt(0, 0.14, 0.25);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      this.orbit.dragging = true;
      this.orbit.lx = e.clientX;
      this.orbit.ly = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.orbit.dragging || !this.active) return;
      this.orbit.yaw -= (e.clientX - this.orbit.lx) * 0.01;
      this.orbit.pitch = Math.max(0.18, Math.min(1.25, this.orbit.pitch + (e.clientY - this.orbit.ly) * 0.008));
      this.orbit.lx = e.clientX;
      this.orbit.ly = e.clientY;
    });
    window.addEventListener('pointerup', () => { this.orbit.dragging = false; });

    // Studio tabletop lighting
    this.scene.add(new THREE.HemisphereLight(0xdce6f2, 0x1d222a, 0.92));
    const key = new THREE.DirectionalLight(0xffffff, 1.25);
    key.position.set(2.4, 4.2, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 10;
    const d = 2.6;
    key.shadow.camera.left = -d; key.shadow.camera.right = d;
    key.shadow.camera.top = d; key.shadow.camera.bottom = -d;
    this.scene.add(key);

    // Desk surface
    const desk = new THREE.Mesh(
      new THREE.CylinderGeometry(2.15, 2.2, 0.12, 48),
      new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.78, metalness: 0.08 })
    );
    desk.position.y = -0.06;
    desk.receiveShadow = true;
    this.scene.add(desk);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(this.arenaRadius + 0.35, 0.025, 10, 64),
      new THREE.MeshStandardMaterial({ color: 0x303946, roughness: 0.55, metalness: 0.35 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.01;
    this.scene.add(rim);

    // Charger Dock
    const dock = new THREE.Group();
    const dBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.04, 0.52),
      new THREE.MeshStandardMaterial({ color: 0x252b34, roughness: 0.55 })
    );
    dBase.position.y = 0.02; dBase.receiveShadow = true; dock.add(dBase);
    const dBack = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.24, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.5 })
    );
    dBack.position.set(0, 0.12, -0.24); dBack.castShadow = true; dock.add(dBack);
    dock.position.set(0, 0, -1.1);
    this.scene.add(dock);

    // Light Cube with 4 corner LED accents
    this.cube = new THREE.Group();
    const cubeBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.24, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x29303a, roughness: 0.44, metalness: 0.18 })
    );
    cubeBody.position.y = 0.12; cubeBody.castShadow = true; cubeBody.receiveShadow = true;
    this.cube.add(cubeBody);
    const cornerMat = new THREE.MeshBasicMaterial({ color: 0x00d9a3 });
    for (const sx of [-0.11, 0.11]) {
      for (const sz of [-0.11, 0.11]) {
        const cLed = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.03), cornerMat);
        cLed.position.set(sx, 0.23, sz);
        this.cube.add(cLed);
      }
    }
    this.cube.position.set(0.65, 0, 0.45);
    this.scene.add(this.cube);

    // Articulated Vector robot
    this.robot = new THREE.Group();
    const bodyDark = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.42, metalness: 0.32 });
    const bodyGold = new THREE.MeshStandardMaterial({ color: 0xa68952, roughness: 0.36, metalness: 0.68 });
    const treadMat = new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.92 });

    for (const side of [-1, 1]) {
      const tread = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.42), treadMat);
      tread.position.set(side * 0.175, 0.055, 0); tread.castShadow = true; this.robot.add(tread);
      for (const wz of [-0.14, 0.14]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.09, 14), bodyGold);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 0.175, 0.055, wz);
        this.robot.add(wheel);
        this.wheels.push({ mesh: wheel, side });
      }
    }

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, 0.34), bodyDark);
    body.position.set(0, 0.115, -0.02); body.castShadow = true; body.receiveShadow = true;
    this.robot.add(body);

    // 3 RGB Backpack LED Bars (Front, Middle, Back) driven by BackpackLightsKeyFrame
    this.ledMats = [];
    const ledZs = [0.02, -0.05, -0.12];
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x00d9a3 });
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.02, 0.045), mat);
      bar.position.set(0, 0.195, ledZs[i]);
      this.robot.add(bar);
      this.ledMats.push(mat);
    }

    // Head pivot (-22° to +45°) with dynamic 184x96 emissive face texture
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.21, 0.04);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.22), bodyDark);
    head.position.set(0, 0.09, 0.04); head.castShadow = true; this.headPivot.add(head);

    this.faceTex = new THREE.CanvasTexture(this.faceCanvas);
    this.faceTex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.225, 0.12),
      new THREE.MeshBasicMaterial({ map: this.faceTex })
    );
    screen.position.set(0, 0.095, 0.153);
    this.headPivot.add(screen);
    this.robot.add(this.headPivot);

    // Articulated Lift Arm (32mm to 92mm)
    this.liftPivot = new THREE.Group();
    this.liftPivot.position.set(0, 0.14, -0.08);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 0.36), bodyGold);
      arm.position.set(side * 0.18, 0, 0.16); arm.castShadow = true; this.liftPivot.add(arm);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.032, 0.045), bodyDark);
    bar.position.set(0, -0.02, 0.34); bar.castShadow = true; this.liftPivot.add(bar);
    this.robot.add(this.liftPivot);

    this.scene.add(this.robot);
    this.initialized = true;
    this.renderer.render(this.scene, this.camera);
    return true;
  }

  async setActive(on) {
    this.active = on;
    if (on) {
      const ok = await this.ensureInit();
      if (ok) {
        this.resize();
        this.renderer.render(this.scene, this.camera);
      }
    }
  }

  resize() {
    if (!this.initialized || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  resetPose() { this.pose = { x: 0, z: 0.25, yaw: 0 }; }

  update(dt_s) {
    if (!this.active || !this.initialized) return;
    const dt = Math.min(dt_s, 0.08);
    const scaleMmToWorld = 0.004;
    const lMm = Number.isFinite(this.cmd.left_mmps) ? this.cmd.left_mmps : 0;
    const rMm = Number.isFinite(this.cmd.right_mmps) ? this.cmd.right_mmps : 0;
    const vL = lMm * scaleMmToWorld;
    const vR = rMm * scaleMmToWorld;
    const vLin = (vL + vR) * 0.5;
    const omega = (vL - vR) / 0.35;

    this.pose.yaw -= omega * dt;
    this.pose.x += Math.sin(this.pose.yaw) * vLin * dt;
    this.pose.z += Math.cos(this.pose.yaw) * vLin * dt;

    const r = Math.hypot(this.pose.x, this.pose.z);
    if (r > this.arenaRadius) {
      this.pose.x *= this.arenaRadius / r;
      this.pose.z *= this.arenaRadius / r;
      this.pose.yaw += Math.PI * 0.45 * dt;
    }

    this.robot.position.set(this.pose.x, 0, this.pose.z);
    this.robot.rotation.y = this.pose.yaw;
    this.headPivot.rotation.x = -(Number.isFinite(this.cmd.head_rad) ? this.cmd.head_rad : 0.14);
    const liftMm = Number.isFinite(this.cmd.lift_mm) ? this.cmd.lift_mm : 32;
    const lift01 = Math.max(0, Math.min(1, (liftMm - 32) / 60));
    this.liftPivot.rotation.x = -lift01 * 1.15;

    for (const w of this.wheels) {
      w.mesh.rotation.x += (w.side < 0 ? vL : vR) * dt * 16;
    }

    for (let i = 0; i < 3; i++) {
      const rgb = this.cmd.leds?.[i] || [0, 217, 163];
      this.ledMats[i].color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    }

    if (this.faceTex) this.faceTex.needsUpdate = true;
    const focusX = this.pose.x * 0.65;
    const focusZ = this.pose.z * 0.65;
    const targetCamX = focusX + Math.sin(this.orbit.yaw) * Math.cos(this.orbit.pitch) * this.orbit.dist;
    const targetCamY = Math.sin(this.orbit.pitch) * this.orbit.dist;
    const targetCamZ = focusZ + Math.cos(this.orbit.yaw) * Math.cos(this.orbit.pitch) * this.orbit.dist;
    this.camera.position.x += (targetCamX - this.camera.position.x) * Math.min(1, dt * 6);
    this.camera.position.y += (targetCamY - this.camera.position.y) * Math.min(1, dt * 6);
    this.camera.position.z += (targetCamZ - this.camera.position.z) * Math.min(1, dt * 6);
    this.camera.lookAt(focusX, 0.14, focusZ);
    this.renderer.render(this.scene, this.camera);
  }
}
