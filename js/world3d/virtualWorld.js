/**
 * VirtualWorld3D — lightweight Three.js virtual desk & articulated Vector robot.
 * Driven STRICTLY by the live output of HardwareBridge (same commands that go to ESP32).
 * Only renders while toggled open so the fullscreen face stays razor-light at 60 FPS.
 */

export class VirtualWorld3D {
  constructor(container, faceCanvas, hardware) {
    this.container = container;
    this.faceCanvas = faceCanvas;
    this.hardware = hardware;

    this.active = false;
    this.THREE = null;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.initialized = false;

    // Articulated robot groups
    this.robot = null;
    this.headPivot = null;
    this.liftPivot = null;
    this.faceTexture = null;
    this.backpackLightMat = null;
    this.cube = null;
    this.treadWheels = [];

    // Kinematics state (differential drive on virtual desk)
    this.pose = { x: 0, z: 0.25, yaw: 0 };
    this.latestCmd = { leftWheel: 0, rightWheel: 0, headAngle: 0.15, liftHeight: 0, mood: 'MedStim' };
    this.arenaRadius = 1.65;

    this.unsubscribe = this.hardware.subscribe((cmd) => {
      this.latestCmd = cmd;
    });
  }

  async ensureInit() {
    if (this.initialized) return true;
    try {
      this.THREE = await import('https://unpkg.com/three@0.170.0/build/three.module.js');
    } catch (e) {
      this.container.innerHTML =
        '<div style="color:#b8c0c8;font-size:13px;padding:24px;text-align:center;">3D preview needs Three.js (CDN or local bundle). Behavior & Face run fully offline.</div>';
      return false;
    }

    const THREE = this.THREE;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101318);
    this.scene.fog = new THREE.Fog(0x101318, 4.5, 9.5);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 25);
    this.camera.position.set(1.5, 1.35, 2.2);
    this.camera.lookAt(0, 0.12, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Lighting — soft studio tabletop feel
    const hemi = new THREE.HemisphereLight(0xdce6f2, 0x22262e, 0.9);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(2.4, 4.0, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 10;
    const d = 2.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    this.scene.add(key);

    // Tabletop surface
    const deskGeo = new THREE.CylinderGeometry(2.15, 2.2, 0.12, 48);
    const deskMat = new THREE.MeshStandardMaterial({
      color: 0x1b2029,
      roughness: 0.78,
      metalness: 0.08,
    });
    const desk = new THREE.Mesh(deskGeo, deskMat);
    desk.position.y = -0.06;
    desk.receiveShadow = true;
    this.scene.add(desk);

    // Subtle rim boundary ring
    const rimGeo = new THREE.TorusGeometry(this.arenaRadius + 0.35, 0.025, 10, 64);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x2e3642, roughness: 0.6, metalness: 0.3 });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.01;
    this.scene.add(rim);

    // Charger dock
    const dockGroup = new THREE.Group();
    const dockBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.04, 0.52),
      new THREE.MeshStandardMaterial({ color: 0x252b34, roughness: 0.55 })
    );
    dockBase.position.y = 0.02;
    dockBase.receiveShadow = true;
    dockGroup.add(dockBase);
    const dockBack = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.24, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.5 })
    );
    dockBack.position.set(0, 0.12, -0.24);
    dockBack.castShadow = true;
    dockGroup.add(dockBack);
    dockGroup.position.set(0, 0, -1.1);
    this.scene.add(dockGroup);

    // Companion Light Cube
    this.cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.24, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x2c333d, roughness: 0.45, metalness: 0.15 })
    );
    this.cube.position.set(0.65, 0.12, 0.45);
    this.cube.castShadow = true;
    this.cube.receiveShadow = true;
    const cubeLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.035, 0.25),
      new THREE.MeshBasicMaterial({ color: 0x00d9a3 })
    );
    cubeLed.position.y = 0.06;
    this.cube.add(cubeLed);
    this.scene.add(this.cube);

    // Build virtual Vector chassis
    this._buildVectorModel(THREE);

    this.initialized = true;
    return true;
  }

  _buildVectorModel(THREE) {
    this.robot = new THREE.Group();

    const bodyDark = new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.42, metalness: 0.35 });
    const bodyGold = new THREE.MeshStandardMaterial({ color: 0x9c8252, roughness: 0.38, metalness: 0.65 });
    const treadMat = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.92, metalness: 0.05 });

    // Left & right treads
    for (const side of [-1, 1]) {
      const tread = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.42), treadMat);
      tread.position.set(side * 0.175, 0.055, 0);
      tread.castShadow = true;
      tread.receiveShadow = true;
      this.robot.add(tread);

      for (const wz of [-0.14, 0.14]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.09, 14), bodyGold);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 0.175, 0.055, wz);
        this.robot.add(wheel);
        this.treadWheels.push({ mesh: wheel, side });
      }
    }

    // Main body chassis
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, 0.34), bodyDark);
    body.position.set(0, 0.115, -0.02);
    body.castShadow = true;
    body.receiveShadow = true;
    this.robot.add(body);

    // Backpack status LED strip (reflects SimpleMood)
    this.backpackLightMat = new THREE.MeshBasicMaterial({ color: 0x00e6aa });
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, 0.16), this.backpackLightMat);
    led.position.set(0, 0.195, -0.06);
    this.robot.add(led);

    // Articulated Head pivot with live ProceduralFace canvas texture
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.21, 0.04);
    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.22), bodyDark);
    headBox.position.set(0, 0.09, 0.04);
    headBox.castShadow = true;
    this.headPivot.add(headBox);

    const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.02), new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.15 }));
    visorFrame.position.set(0, 0.095, 0.15);
    this.headPivot.add(visorFrame);

    this.faceTexture = new THREE.CanvasTexture(this.faceCanvas);
    this.faceTexture.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.225, 0.12),
      new THREE.MeshBasicMaterial({ map: this.faceTexture })
    );
    screen.position.set(0, 0.095, 0.162);
    this.headPivot.add(screen);
    this.robot.add(this.headPivot);

    // Articulated Lift arm pivot
    this.liftPivot = new THREE.Group();
    this.liftPivot.position.set(0, 0.14, -0.08);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 0.36), bodyGold);
      arm.position.set(side * 0.18, 0, 0.16);
      arm.castShadow = true;
      this.liftPivot.add(arm);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.032, 0.045), bodyDark);
    bar.position.set(0, -0.02, 0.34);
    bar.castShadow = true;
    this.liftPivot.add(bar);
    this.robot.add(this.liftPivot);

    this.scene.add(this.robot);
  }

  async setActive(on) {
    this.active = on;
    if (on) {
      await this.ensureInit();
      this.resize();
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

  resetPose() {
    this.pose = { x: 0, z: 0.25, yaw: 0 };
  }

  update(dt_s) {
    if (!this.active || !this.initialized) return;
    const dt = Math.min(dt_s, 0.08);
    const cmd = this.latestCmd;

    // Differential drive kinematics
    const wheelSpeed = 0.65;
    const axleWidth = 0.35;
    const vL = cmd.leftWheel * wheelSpeed;
    const vR = cmd.rightWheel * wheelSpeed;
    const vLin = (vL + vR) * 0.5;
    const omega = (vL - vR) / axleWidth;

    this.pose.yaw -= omega * dt;
    this.pose.x += Math.sin(this.pose.yaw) * vLin * dt;
    this.pose.z += Math.cos(this.pose.yaw) * vLin * dt;

    // Soft tabletop boundary so virtual Vector never drives off screen
    const r = Math.hypot(this.pose.x, this.pose.z);
    if (r > this.arenaRadius) {
      const s = this.arenaRadius / r;
      this.pose.x *= s;
      this.pose.z *= s;
      this.pose.yaw += Math.PI * 0.45 * dt;
    }

    // Apply pose & articulation
    this.robot.position.set(this.pose.x, 0, this.pose.z);
    this.robot.rotation.y = this.pose.yaw;

    // Head angle (negated so positive looks up in Three.js)
    this.headPivot.rotation.x = -cmd.headAngle;
    // Lift arm rotation (0 = lowered, 1 = raised)
    this.liftPivot.rotation.x = -cmd.liftHeight * 1.15;

    // Spin tread wheels
    for (const w of this.treadWheels) {
      const vel = w.side < 0 ? vL : vR;
      w.mesh.rotation.x += vel * dt * 16;
    }

    // Update backpack LED based on Vector's SimpleMood
    const moodColors = {
      HighStim: 0x00ffbb,
      MedStim: 0x00d9a3,
      LowStim: 0x3b6ea5,
      Frustrated: 0xff5a36,
    };
    this.backpackLightMat.color.setHex(moodColors[cmd.mood] ?? 0x00d9a3);

    // Live face canvas texture synced to the 3D robot screen!
    if (this.faceTexture) {
      this.faceTexture.needsUpdate = true;
    }

    // Gentle orbit follow camera
    const targetCamX = this.pose.x * 0.45 + 1.35;
    const targetCamZ = this.pose.z * 0.45 + 2.05;
    this.camera.position.x += (targetCamX - this.camera.position.x) * Math.min(1, dt * 3);
    this.camera.position.z += (targetCamZ - this.camera.position.z) * Math.min(1, dt * 3);
    this.camera.lookAt(this.pose.x * 0.65, 0.14, this.pose.z * 0.65);

    this.renderer.render(this.scene, this.camera);
  }
}
