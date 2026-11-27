// Shared geometry builders for the dispensing mechanism.
// Used by BOTH machine.js (visuals) and physics.js (Rapier trimesh colliders) so they match exactly.
// All geometries are returned in WORLD-ALIGNED LOCAL space described per function.
import * as THREE from 'three';
import { GLOBE, WHEEL, BASE_PLATE, FLOOR_RING, CHUTE, deg, globeThetaLength } from '../config.js';

// Pocket / exit helpers -------------------------------------------------------
// φ measured around +Y from +Z towards +X:  (x, z) = (r·sinφ, r·cosφ)
export const polarXZ = (r, phiRad) => [r * Math.sin(phiRad), r * Math.cos(phiRad)];
export const wheelAngleFromCrank = (crankAngleRad) => crankAngleRad * WHEEL.gearRatio;
export function pocketAnglesRad(wheelAngleRad = 0) {
  const out = [];
  for (let i = 0; i < WHEEL.pocketCount; i++) out.push(deg(WHEEL.restOffsetDeg) + (i * 2 * Math.PI) / WHEEL.pocketCount + wheelAngleRad);
  return out;
}
export const exitXZ = () => polarXZ(WHEEL.pocketCircle, deg(BASE_PLATE.exitAngleDeg));

// ExtrudeGeometry shapes live in the XY plane and extrude along +Z. We rotate by -90° about X:
// shape (sx, sy), depth e  →  world (sx, e, -sy). So a hole wanted at world (x, z) uses shape (x, -z).
function circlePath(cx, cy, r, segs, ccw) {
  const p = new THREE.Path();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2 * (ccw ? 1 : -1);
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
  }
  return p;
}
function circleShape(r, segs) {
  const s = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a)); else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  return s;
}
function extrudeFlat(shape, depth, yBottom, curveSegments = 24) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments, steps: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, yBottom, 0);
  g.computeVertexNormals();
  return g;
}

/**
 * Pocket wheel as a solid disc with WHEEL.pocketCount through-holes.
 * Local space: axis = +Y through origin, y from 0 (bottom) to thickness (top).
 * Place the object at (0, WHEEL.bottom, 0) and set rotation.y = wheelAngleRad.
 * Pockets are at their REST angles (wheelAngle = 0).
 */
export function makeWheelGeometry({ segments = 64, holeSegments = 32 } = {}) {
  const shape = circleShape(WHEEL.radius, segments);
  for (const phi of pocketAnglesRad(0)) {
    const [x, z] = polarXZ(WHEEL.pocketCircle, phi);
    shape.holes.push(circlePath(x, -z, WHEEL.pocketRadius, holeSegments, false));
  }
  return extrudeFlat(shape, WHEEL.top - WHEEL.bottom, 0);
}

/** Fixed plate under the wheel with one exit hole. World space (no transform needed). */
export function makeBasePlateGeometry({ segments = 64, holeSegments = 32 } = {}) {
  const shape = circleShape(BASE_PLATE.radius, segments);
  const [x, z] = exitXZ();
  shape.holes.push(circlePath(x, -z, BASE_PLATE.exitRadius, holeSegments, false));
  return extrudeFlat(shape, BASE_PLATE.top - BASE_PLATE.bottom, BASE_PLATE.bottom);
}

/** Fixed annulus between the wheel edge and the glass. World space. */
export function makeFloorRingGeometry({ segments = 64 } = {}) {
  const shape = circleShape(FLOOR_RING.outer, segments);
  shape.holes.push(circlePath(0, 0, FLOOR_RING.inner, segments, false));
  return extrudeFlat(shape, FLOOR_RING.top - FLOOR_RING.bottom, FLOOR_RING.bottom);
}

/**
 * Globe shell surface (sphere cut at GLOBE.cutY, open bottom). World space.
 * radius = GLOBE.radiusInner for the physics container, GLOBE.radiusOuter for the outer glass surface.
 */
export function makeGlobeShellGeometry(radius = GLOBE.radiusInner, { widthSegments = 64, heightSegments = 48 } = {}) {
  const g = new THREE.SphereGeometry(radius, widthSegments, heightSegments, 0, Math.PI * 2, 0, globeThetaLength(radius));
  g.translate(GLOBE.center[0], GLOBE.center[1], GLOBE.center[2]);
  return g;
}

/**
 * Chute under the exit hole. World space. Returns { upper, lower }:
 *  upper: full open-ended tube from CHUTE.frontOpenBelowY to CHUTE.top
 *  lower: partial tube (back side only) from CHUTE.bottom to CHUTE.frontOpenBelowY,
 *         omitting the front sector |θ| < frontOpenHalfAngleDeg (θ = 0 is +Z, CylinderGeometry convention)
 */
export function makeChuteGeometries({ radialSegments = 32 } = {}) {
  const hU = CHUTE.top - CHUTE.frontOpenBelowY;
  const upper = new THREE.CylinderGeometry(CHUTE.radius, CHUTE.radius, hU, radialSegments, 1, true);
  upper.translate(CHUTE.x, CHUTE.frontOpenBelowY + hU / 2, CHUTE.z);
  const hL = CHUTE.frontOpenBelowY - CHUTE.bottom;
  const open = deg(CHUTE.frontOpenHalfAngleDeg);
  const lower = new THREE.CylinderGeometry(CHUTE.radius, CHUTE.radius, hL, radialSegments, 1, true, open, Math.PI * 2 - 2 * open);
  lower.translate(CHUTE.x, CHUTE.bottom + hL / 2, CHUTE.z);
  return { upper, lower };
}

/** Extract {vertices: Float32Array, indices: Uint32Array} for RAPIER.ColliderDesc.trimesh(). */
export function toTrimeshArrays(geometry) {
  const g = geometry.index ? geometry : (() => { const m = geometry.clone(); return m; })();
  const pos = g.getAttribute('position');
  const vertices = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { vertices[i * 3] = pos.getX(i); vertices[i * 3 + 1] = pos.getY(i); vertices[i * 3 + 2] = pos.getZ(i); }
  let indices;
  if (g.index) indices = new Uint32Array(g.index.array);
  else { indices = new Uint32Array(pos.count); for (let i = 0; i < pos.count; i++) indices[i] = i; }
  return { vertices, indices };
}
