import * as THREE from '/vendor/three.module.js';

const canvas = document.getElementById('twinCanvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x162238);
const fog = new THREE.FogExp2(0x162238, 0.002);
scene.fog = fog;

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 180);

// Lights
const hemi = new THREE.HemisphereLight(0xdcebff, 0x3b4860, 1.35);
const sun = new THREE.DirectionalLight(0xfff7e2, 2.0);
sun.position.set(20, 34, 18);
scene.add(hemi, sun);

// Floor grid & hall geometry (mapped: MuJoCo (x, y, z) -> Three (x, z, -y))
const toThree = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const worldGroup = new THREE.Group();
scene.add(worldGroup);

const rackMeshes = [];
let currentMode = '';

function buildHall(mode) {
  if (currentMode === mode) return;
  currentMode = mode;
  while (worldGroup.children.length) worldGroup.remove(worldGroup.children[0]);
  rackMeshes.length = 0;

  const is60 = mode === 'warehouse60';
  const floorW = is60 ? 64 : 30;
  const floorD = is60 ? 42 : 7;
  const cx = is60 ? 28 : 12;

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(floorW, floorD),
    new THREE.MeshStandardMaterial({ color: 0x3a4659, roughness: 0.85, metalness: 0.05 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, 0, 0);
  worldGroup.add(floor);

  const grid = new THREE.GridHelper(floorW, Math.round(floorW / 2), 0x5c7193, 0x455670);
  grid.position.set(cx, 0.01, 0);
  worldGroup.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x53637d, roughness: 0.9 });
  const addBox = (x, y, z, w, d, h, mat, isRack = false) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.copy(toThree(x, y, z));
    worldGroup.add(m);
    if (isRack) rackMeshes.push({ mesh: m, baseZ: -y });
    return m;
  };

  if (is60) {
    addBox(-2, 0, 2.5, 0.6, 40, 5.0, wallMat);
    addBox(58, 0, 2.5, 0.6, 40, 5.0, wallMat);
    addBox(28, 20, 2.5, 60, 0.6, 5.0, wallMat);
    addBox(28, -20, 2.5, 60, 0.6, 5.0, wallMat);
    const rackMat = new THREE.MeshStandardMaterial({ color: 0x355f99, roughness: 0.55 });
    addBox(16, 5.0, 1.6, 12.0, 1.8, 3.2, rackMat, true);
    addBox(16, -5.0, 1.6, 12.0, 1.8, 3.2, rackMat, true);
    addBox(36, 5.0, 1.6, 12.0, 1.8, 3.2, rackMat, true);
    addBox(36, -5.0, 1.6, 12.0, 1.8, 3.2, rackMat, true);
    addBox(5.0, 0, 0.02, 1.8, 1.8, 0.04, new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    addBox(46.0, 0, 0.02, 2.2, 2.2, 0.04, new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
    addBox(42.5, 0, 0.02, 2.2, 2.2, 0.04, new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  } else {
    addBox(12, 2.45, 1.8, 28, 0.5, 3.6, wallMat);
    addBox(4.5, -2.45, 1.8, 12, 0.5, 3.6, wallMat);
    addBox(19.5, -2.45, 1.8, 12, 0.5, 3.6, wallMat);
    const screenMat = new THREE.MeshStandardMaterial({ color: 0x355f99 });
    addBox(10.8, -1.9, 1.1, 0.36, 1.3, 2.2, screenMat, true);
    addBox(4.8, 0, 0.02, 1.4, 1.8, 0.04, new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    addBox(20.0, 0, 0.02, 1.8, 1.8, 0.04, new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
    addBox(17.2, 0, 0.02, 1.8, 1.8, 0.04, new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  }
}

// Robot meshes
const forkliftGroup = new THREE.Group();
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.9, 1.09), new THREE.MeshStandardMaterial({ color: 0xf5b81e, roughness: 0.35 }));
  body.position.set(-0.15, 0.75, 0);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.96), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
  guard.position.set(-0.15, 2.1, 0);
  const mastL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.14, 0.1), new THREE.MeshStandardMaterial({ color: 0x334155 }));
  mastL.position.set(0.92, 1.07, -0.36);
  const mastR = mastL.clone(); mastR.position.z = 0.36;
  const tineL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.09), new THREE.MeshStandardMaterial({ color: 0x64748b }));
  tineL.position.set(1.48, 0.15, -0.22);
  const tineR = tineL.clone(); tineR.position.z = 0.22;
  forkliftGroup.add(body, guard, mastL, mastR, tineL, tineR);
}
scene.add(forkliftGroup);

const flaggerGroup = new THREE.Group();
const flaggerBeaconMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 1.6 });
const flaggerLight = new THREE.PointLight(0xf59e0b, 3.0, 12);
let flaggerBarrier;
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.56, 0.7), new THREE.MeshStandardMaterial({ color: 0xf97316 }));
  body.position.set(0, 0.38, 0);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.65, 10), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
  pole.position.set(0, 0.85, 0);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 16), flaggerBeaconMat);
  beacon.position.set(0, 1.22, 0);
  flaggerLight.position.set(0, 1.25, 0);
  flaggerBarrier = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 1.5), new THREE.MeshStandardMaterial({ color: 0xfb923c, emissive: 0xea580c, emissiveIntensity: 0.3 }));
  flaggerBarrier.position.set(0, 0.55, 0.6);
  flaggerGroup.add(body, pole, beacon, flaggerLight, flaggerBarrier);
}
flaggerGroup.visible = false;
scene.add(flaggerGroup);

const cleanupGroup = new THREE.Group();
let cleanupBrush;
{
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.42, 20), new THREE.MeshStandardMaterial({ color: 0x2ab4d8, roughness: 0.3 }));
  body.position.set(0, 0.25, 0);
  cleanupBrush = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.12, 1.25), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
  cleanupBrush.position.set(0.45, 0.08, 0);
  cleanupGroup.add(body, cleanupBrush);
}
cleanupGroup.visible = false;
scene.add(cleanupGroup);

// Dynamic pallet, actors & hazards
const palletMesh = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 1.1), new THREE.MeshStandardMaterial({ color: 0xd97706 }));
scene.add(palletMesh);

const actorMeshes = new Map();
const hazardMeshes = new Map();

function getActorMesh(handle, profile) {
  if (actorMeshes.has(handle)) return actorMeshes.get(handle);
  let m;
  if (profile === 'ball') {
    m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0x9f1239, emissiveIntensity: 0.3 }));
  } else if (profile === 'cart') {
    m = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.7, 0.84), new THREE.MeshStandardMaterial({ color: 0x94a3b8 }));
  } else if (profile === 'fragile_crate') {
    m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.8 }));
  } else if (profile === 'child') {
    m = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.65, 6, 12), new THREE.MeshStandardMaterial({ color: 0x34d399 }));
  } else if (profile === 'prone') {
    m = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.0, 6, 12), new THREE.MeshStandardMaterial({ color: 0xc084fc }));
    m.rotation.z = Math.PI / 2;
  } else if (profile === 'runner') {
    m = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 1.05, 6, 12), new THREE.MeshStandardMaterial({ color: 0xfb7185 }));
  } else {
    m = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 1.05, 6, 12), new THREE.MeshStandardMaterial({ color: 0x60a5fa }));
  }
  scene.add(m);
  actorMeshes.set(handle, m);
  return m;
}

// Orbit camera controls
let camPreset = 'overview';
let orbitYaw = 0.55;
let orbitPitch = 0.58;
let orbitDist = 30;
let camTarget = new THREE.Vector3(16, 0.6, 0);
let dragging = false, lastX = 0, lastY = 0;

canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', e => {
  if (!dragging) return;
  orbitYaw -= (e.clientX - lastX) * 0.006;
  orbitPitch = Math.max(0.18, Math.min(1.42, orbitPitch + (e.clientY - lastY) * 0.005));
  lastX = e.clientX; lastY = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  orbitDist = Math.max(6, Math.min(72, orbitDist + e.deltaY * 0.03));
}, { passive: false });

function updateCameraFocus() {
  if (camPreset === 'forklift') {
    camTarget.lerp(forkliftGroup.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 0.12);
    orbitDist = Math.min(orbitDist, 14);
  } else if (camPreset === 'flagger' && flaggerGroup.visible) {
    camTarget.lerp(flaggerGroup.position.clone().add(new THREE.Vector3(0, 0.8, 0)), 0.12);
  } else if (camPreset === 'cleanup' && cleanupGroup.visible) {
    camTarget.lerp(cleanupGroup.position.clone().add(new THREE.Vector3(0, 0.5, 0)), 0.12);
  } else if (camPreset === 'crossing') {
    camTarget.lerp(new THREE.Vector3(14, 0.6, 0), 0.12);
  } else {
    camTarget.lerp(new THREE.Vector3(currentMode === 'warehouse60' ? 18 : 12, 0.6, 0), 0.08);
  }
  const horiz = orbitDist * Math.cos(orbitPitch);
  camera.position.set(
    camTarget.x + horiz * Math.sin(orbitYaw),
    camTarget.y + orbitDist * Math.sin(orbitPitch),
    camTarget.z + horiz * Math.cos(orbitYaw)
  );
  camera.lookAt(camTarget);
}

// Apply state from server
let latestMeta = null;
let epochSeen = -1;
const seenDecisions = new Set();
const feedEl = document.getElementById('decisionFeed');

function updateHazards(patches) {
  const activeIds = new Set();
  for (const p of patches || []) {
    activeIds.add(p.patch_id);
    let m = hazardMeshes.get(p.patch_id);
    if (!m) {
      m = new THREE.Mesh(
        new THREE.CircleGeometry(1, 28),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.62, side: THREE.DoubleSide })
      );
      m.rotation.x = -Math.PI / 2;
      scene.add(m);
      hazardMeshes.set(p.patch_id, m);
    }
    m.position.set(p.center_m[0], 0.04, -p.center_m[1]);
    m.scale.setScalar(Math.max(0.25, p.radius_m));
    m.material.opacity = 0.25 + 0.55 * p.density;
  }
  for (const [id, m] of hazardMeshes.entries()) {
    if (!activeIds.has(id)) { scene.remove(m); hazardMeshes.delete(id); }
  }
}

function showReceipt(rec) {
  const el = document.getElementById('receiptBox');
  if (!rec) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'receipt' + (rec.status === 'rejected' ? ' rejected' : '');
  el.textContent = `${rec.status.toUpperCase()}: ${rec.reason}`;
}

function applyPayload(payload) {
  const { observer, meta } = payload;
  if (!observer || !meta) return;
  latestMeta = meta;
  buildHall(meta.mode);

  if (observer.epoch !== epochSeen) {
    epochSeen = observer.epoch;
    seenDecisions.clear();
    feedEl.innerHTML = '';
  }

  // Lighting, smoke, and rack shake
  const lv = meta.light_level;
  sun.intensity = 0.25 + 1.9 * lv;
  hemi.intensity = 0.25 + 1.2 * lv;
  const bgVal = 0.04 + 0.14 * lv;
  scene.background.setRGB(bgVal * 0.7, bgVal * 0.95, bgVal * 1.45);
  fog.color.copy(scene.background);
  fog.density = 0.002 + 0.045 * meta.smoke_density;
  const shakeOff = meta.rack_shake ? Math.sin(performance.now() * 0.028) * 0.12 : 0;
  for (const r of rackMeshes) r.mesh.position.z = r.baseZ + shakeOff;

  // Robots from snapshot or event poses
  const robotsList = observer.robots || observer.poses || [];
  for (const r of robotsList) {
    const id = r.robot_id;
    const p = r.pose;
    if (id === 'forklift-1') {
      forkliftGroup.position.copy(toThree(p[0], p[1], 0));
      forkliftGroup.rotation.y = p[2] || 0;
    } else if (id === 'flagger-1') {
      flaggerGroup.visible = true;
      flaggerGroup.position.copy(toThree(p[0], p[1], 0));
      flaggerGroup.rotation.y = p[2] || 0;
    } else if (id === 'cleanup-1') {
      cleanupGroup.visible = true;
      cleanupGroup.position.copy(toThree(p[0], p[1], 0));
      cleanupGroup.rotation.y = p[2] || 0;
    }
  }
  if (meta.mode !== 'warehouse60') {
    flaggerGroup.visible = false;
    cleanupGroup.visible = false;
  }

  // Pallet & extra actors
  if (observer.cartons && observer.cartons[0]) {
    const cp = observer.cartons[0].pose;
    palletMesh.position.copy(toThree(cp[0], cp[1], Math.max(0.45, cp[2] + 0.35)));
  }
  if (observer.actors && observer.actors[0]) {
    const ap = observer.actors[0].pose;
    const m = getActorMesh(observer.actors[0].handle, 'adult');
    m.position.copy(toThree(ap[0], ap[1], 0.86));
  }
  const seenExtras = new Set();
  for (const ea of meta.extra_actors || []) {
    seenExtras.add(ea.handle);
    const m = getActorMesh(ea.handle, ea.profile);
    m.position.copy(toThree(ea.pose[0], ea.pose[1], Math.max(0.18, ea.pose[2])));
    if (ea.profile === 'fragile_crate') m.visible = !meta.fragile_broken;
  }

  // Flagger beacon color & pulse
  if (meta.flagger_beacon === 'red') {
    flaggerBeaconMat.color.setHex(0xef4444);
    flaggerBeaconMat.emissive.setHex(0xef4444);
    flaggerLight.color.setHex(0xef4444);
    flaggerLight.intensity = 4.0;
  } else if (meta.flagger_beacon === 'amber') {
    flaggerBeaconMat.color.setHex(0xf59e0b);
    flaggerBeaconMat.emissive.setHex(0xf59e0b);
    flaggerLight.color.setHex(0xf59e0b);
    flaggerLight.intensity = 3.2;
  } else {
    flaggerLight.intensity = 0;
    flaggerBeaconMat.emissiveIntensity = 0.1;
  }
  flaggerBarrier.position.z = meta.flagger_barrier_deployed ? 0.95 : 0.25;

  updateHazards(observer.floor_hazards || observer.floor_hazard_updates || []);

  // Stats
  document.getElementById('hazardArea').textContent = `${meta.hazard_area_m2.toFixed(1)} m²`;
  document.getElementById('clearedArea').textContent = `${meta.hazard_cleared_m2.toFixed(1)} m²`;
  document.getElementById('rtfVal').textContent = `${meta.rtf.toFixed(1)}×`;
  if (meta.latest_receipt) showReceipt(meta.latest_receipt);

  // Sync active preset / policy pills
  document.querySelectorAll('#presetBar button').forEach(b => b.classList.toggle('active', b.dataset.preset === meta.preset));
  document.querySelectorAll('#policyBar button').forEach(b => {
    const avail = (meta.policies_available || ['kinematic']).includes(b.dataset.policy);
    b.disabled = !avail;
    b.classList.toggle('active', b.dataset.policy === meta.policy);
  });

  // Decision feed (deduplicate consecutive identical reason codes with a crisp live count)
  const dr = observer.decision_reason;
  if (dr) {
    const gs = document.getElementById('guardState');
    gs.textContent = dr.guard_state === 'latched_fault' ? 'Latched Stop' : (dr.guard_state === 'routine_yield' ? 'Yielding' : 'Clear');
    gs.className = dr.guard_state === 'latched_fault' ? 'fault' : (dr.guard_state === 'routine_yield' ? 'yield' : '');
    const key = `${observer.epoch}:${dr.decision_seq}:${dr.reason_code}`;
    if (!seenDecisions.has(key)) {
      seenDecisions.add(key);
      const top = feedEl.firstElementChild;
      if (top && top.dataset.code === dr.reason_code) {
        const nextCount = (Number(top.dataset.count || 1) + 1);
        top.dataset.count = String(nextCount);
        top.textContent = `${dr.summary} (×${nextCount})`;
      } else {
        const li = document.createElement('li');
        li.dataset.code = dr.reason_code;
        li.dataset.count = '1';
        li.className = dr.guard_state === 'latched_fault' ? 'fault' : (dr.guard_state === 'routine_yield' ? 'yield' : '');
        li.textContent = dr.summary;
        feedEl.prepend(li);
        while (feedEl.children.length > 8) feedEl.removeChild(feedEl.lastChild);
      }
    }
  }
}

// Controls wiring
async function postControl(action, value = null) {
  const res = await fetch('/api/control', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, value })
  });
  if (res.ok) applyPayload(await res.json());
}
async function postDisturbance(body) {
  const res = await fetch('/api/disturbance', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  showReceipt(await res.json());
}

document.querySelectorAll('#presetBar button').forEach(b => b.addEventListener('click', () => postControl('preset', b.dataset.preset)));
document.querySelectorAll('#policyBar button').forEach(b => b.addEventListener('click', () => postControl('policy', b.dataset.policy)));
document.querySelectorAll('[data-cam]').forEach(b => b.addEventListener('click', () => {
  camPreset = b.dataset.cam;
  document.querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('active', x === b));
}));

document.getElementById('btnDropGlass').addEventListener('click', () => postControl('drop_glass'));
document.getElementById('btnLights').addEventListener('click', () => postControl('toggle_lights'));
document.getElementById('btnSmoke').addEventListener('click', () => postControl('toggle_smoke'));
document.getElementById('btnShake').addEventListener('click', () => postControl('toggle_shake'));
document.getElementById('btnReset').addEventListener('click', () => postControl('reset'));

document.getElementById('btnPushCarton').addEventListener('click', () => postDisturbance({
  version: 'v1', type: 'DisturbanceRequestV1', epoch: Math.max(1, epochSeen),
  nonce: 'push-' + Date.now() + '-' + Math.floor(Math.random() * 9999),
  expiry_ns: 9_999_999_999_999, kind: 'carton_push', target_handle: 'carton-A12',
  direction: [1, 0, 0], force_n: 40, duration_s: 0.2
}));
document.getElementById('btnFlickBall').addEventListener('click', () => postDisturbance({
  version: 'v1', type: 'DisturbanceRequestV1', epoch: Math.max(1, epochSeen),
  nonce: 'flick-' + Date.now() + '-' + Math.floor(Math.random() * 9999),
  expiry_ns: 9_999_999_999_999, kind: 'ball_flick', target_handle: 'ball-1',
  direction: [-1, 0.3, 0], impulse_ns: 2.4
}));
document.getElementById('btnIllegalSteer').addEventListener('click', () => postDisturbance({
  version: 'v1', type: 'DisturbanceRequestV1', epoch: Math.max(1, epochSeen),
  nonce: 'bad-' + Date.now() + '-' + Math.floor(Math.random() * 9999),
  expiry_ns: 9_999_999_999_999, kind: 'steer', target_handle: 'forklift-1',
  direction: [0, -1, 0]
}));

// Connect SSE stream
const badge = document.getElementById('connBadge');
const es = new EventSource('/api/events');
es.addEventListener('snapshot', e => {
  badge.textContent = 'Live';
  applyPayload(JSON.parse(e.data));
});
es.onmessage = e => {
  badge.textContent = 'Live';
  applyPayload(JSON.parse(e.data));
};
es.onerror = () => { badge.textContent = 'Reconnecting…'; };

// Render loop
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

function animate(t) {
  requestAnimationFrame(animate);
  if (latestMeta?.flagger_beacon !== 'off') {
    flaggerBeaconMat.emissiveIntensity = 1.0 + 0.9 * Math.sin(t * 0.012);
  }
  if (latestMeta?.cleanup_sweeping) {
    cleanupBrush.position.x = 0.45 + Math.sin(t * 0.025) * 0.03;
  }
  updateCameraFocus();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
