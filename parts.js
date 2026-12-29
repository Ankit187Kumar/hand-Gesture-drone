// Part names. Points on screen are matched to the nearest named part, which
// then glows and shows its name.
import * as THREE from 'three';

const NAMES = [[/^upper_body/, 'Top cover'], [/^top_board/, 'Main board'], [/^receiver_middle_board/, 'Receiver board'],
  [/^receiver$/, 'Receiver'], [/^battery$/, 'Battery'], [/^bottom_frame/, 'Inner frame'], [/^lower_body/, 'Body shell'],
  [/^bottom_venting/, 'Cooling vent'], [/^camera_base/, 'Camera mount'], [/^camera$/, 'Camera'], [/^leg_/, 'Arm and landing leg'],
  [/^prop_\d/, 'Propeller'], [/^motor_\d/, 'Motor'], [/^prop_motor_base/, 'Motor mount'], [/^prop_bolt_cap/, 'Propeller cap']];

const list = [], v = new THREE.Vector3(), m = new THREE.Matrix4();
let glow = null, plain = null, chosen = null;
const tag = document.getElementById('tag'), dot = document.getElementById('dot');

export function findParts(root, material) {
  plain = material; glow = material.clone();
  glow.emissive = new THREE.Color(0x0a8fd6); glow.emissiveIntensity = 0.55;
  root.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const id = (o.userData.name || o.name).replace(/\.\d+$/, ''), hit = NAMES.find(([re]) => re.test(id));
    if (!hit) return;
    o.geometry.computeBoundingBox();
    // Every part hangs on one bone, so its centre moves with that bone.
    list.push({ mesh: o, id, name: hit[1], bone: o.geometry.attributes.skinIndex.getX(0),
      centre: o.geometry.boundingBox.getCenter(new THREE.Vector3()), sx: 0, sy: 0 });
  });
}

function project(p, camera) {
  const s = p.mesh.skeleton;
  m.multiplyMatrices(s.bones[p.bone].matrixWorld, s.boneInverses[p.bone]).multiply(p.mesh.bindMatrix);
  v.copy(p.centre).applyMatrix4(m).project(camera);
  p.sx = v.x; p.sy = -v.y;
}

function choose(p, onChange) {
  if (p === chosen) return;
  if (chosen) chosen.mesh.material = plain;
  chosen = p;
  if (p) { p.mesh.material = glow; tag.textContent = p.name; onChange?.(); }
  tag.classList.toggle('on', !!p);
}

// at: { x, y } from -1 to 1, or { id } to pick a part by name, or null.
export function showPart(at, camera, onChange) {
  dot.classList.toggle('on', !!at && at.x !== undefined);
  if (!at) return choose(null);
  for (const p of list) project(p, camera);
  if (at.id) choose(list.find(p => p.id === at.id) || null, onChange);
  else {
    const A = camera.aspect, far = p => Math.hypot((p.sx - at.x) * A, p.sy - at.y);
    let best = null;
    for (const p of list) if (!best || far(p) < far(best)) best = p;
    // Stay on the current part unless another is clearly nearer.
    if (chosen && best !== chosen && far(chosen) < far(best) + 0.05) best = chosen;
    choose(best && far(best) < 0.32 ? best : null, onChange);
    dot.style.left = (at.x + 1) * 50 + '%'; dot.style.top = (at.y + 1) * 50 + '%';
  }
  if (chosen) {
    tag.style.left = Math.min(88, Math.max(12, (chosen.sx + 1) * 50)) + '%';
    tag.style.top = Math.max(17, (chosen.sy + 1) * 50) + '%';
  }
}
