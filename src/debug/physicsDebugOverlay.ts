import * as THREE from 'three';
import type { ArcadeCarPhysics } from '../physics/arcadeCarPhysics';
import type { TrackPropAssetStats } from '../track/trackTypes';

/**
 * Live Rapier physics debug overlay:
 * - Renders exact Rapier `world.debugRender()` collider wireframes (with flat ground dimmed
 *   so the car's rounded-cuboid hull, wall trimesh, and jump ramp stand out crisply)
 * - Draws the 4 wheel suspension rays (green = hit, red = miss)
 * - Draws live velocity (cyan), applied drive impulse (orange), and active wall-contact normal (yellow)
 * - Renders a live telemetry badge with exact wall contact manifold info
 */
export class PhysicsDebugOverlay {
  readonly group = new THREE.Group();

  private readonly rapierLines: THREE.LineSegments;
  private readonly rapierGeo: THREE.BufferGeometry;
  private readonly wallHighlightLines: THREE.LineSegments | null;
  private readonly hasWalls: boolean;
  private readonly rayLines: THREE.LineSegments;
  private readonly rayPosArr = new Float32Array(4 * 2 * 3);
  private readonly rayColArr = new Float32Array(4 * 2 * 3);

  private readonly velArrow: THREE.ArrowHelper;
  private readonly wallNormalArrow: THREE.ArrowHelper;
  private readonly driveArrow: THREE.ArrowHelper;

  private readonly panelEl: HTMLElement;
  private readonly propAssetStats?: TrackPropAssetStats;
  private visible = false;

  private readonly tmpDir = new THREE.Vector3();

  constructor(
    panelEl: HTMLElement,
    wallVertices: Float32Array,
    wallIndices: Uint32Array,
    propAssetStats?: TrackPropAssetStats,
  ) {
    this.panelEl = panelEl;
    this.propAssetStats = propAssetStats;
    this.group.visible = false;

    // 1. Live Rapier world.debugRender() lines (car roundCuboid, ramp, walls, ground)
    this.rapierGeo = new THREE.BufferGeometry();
    const rapierMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
    });
    this.rapierLines = new THREE.LineSegments(this.rapierGeo, rapierMat);
    this.rapierLines.frustumCulled = false;
    this.rapierLines.renderOrder = 10;
    this.group.add(this.rapierLines);

    // 2. Highlighted wireframe specifically for the Rapier wall trimesh collider (bright magenta)
    this.hasWalls = wallVertices.length > 0 && wallIndices.length > 0;
    if (this.hasWalls) {
      const wallTriGeo = new THREE.BufferGeometry();
      wallTriGeo.setAttribute('position', new THREE.BufferAttribute(wallVertices, 3));
      wallTriGeo.setIndex(new THREE.BufferAttribute(wallIndices, 1));
      const wallWireGeo = new THREE.WireframeGeometry(wallTriGeo);
      wallTriGeo.dispose();
      const wallWireMat = new THREE.LineBasicMaterial({
        color: 0xff3df0,
        transparent: true,
        opacity: 0.75,
        depthTest: true,
      });
      this.wallHighlightLines = new THREE.LineSegments(wallWireGeo, wallWireMat);
      this.wallHighlightLines.renderOrder = 11;
      this.group.add(this.wallHighlightLines);
    } else {
      this.wallHighlightLines = null;
    }

    // 3. 4-wheel suspension rays
    const rayGeo = new THREE.BufferGeometry();
    rayGeo.setAttribute('position', new THREE.BufferAttribute(this.rayPosArr, 3));
    rayGeo.setAttribute('color', new THREE.BufferAttribute(this.rayColArr, 3));
    const rayMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      depthTest: false,
    });
    this.rayLines = new THREE.LineSegments(rayGeo, rayMat);
    this.rayLines.frustumCulled = false;
    this.rayLines.renderOrder = 12;
    this.group.add(this.rayLines);

    // 4. Vector arrows (velocity, wall inward normal, drive impulse)
    this.velArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(),
      1,
      0x4de3ff,
      0.6,
      0.35,
    );
    this.wallNormalArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(),
      2.5,
      0xffe600,
      0.7,
      0.45,
    );
    this.driveArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(),
      1,
      0xff8a1f,
      0.5,
      0.3,
    );
    this.wallNormalArrow.visible = false;
    this.driveArrow.visible = false;
    this.velArrow.visible = false;
    this.group.add(this.velArrow, this.wallNormalArrow, this.driveArrow);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.group.visible = v;
    this.panelEl.hidden = !v;
  }

  toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  update(physics: ArcadeCarPhysics, carPos: THREE.Vector3): void {
    if (!this.visible) return;

    // 1. Update Rapier debugRender() lines — filter out distant flat ground edges to keep view crisp
    const buffers = physics.world.debugRender();
    const rawVerts = buffers.vertices;
    const rawCols = buffers.colors;

    const keptVerts: number[] = [];
    const keptCols: number[] = [];
    const segCount = Math.floor(rawVerts.length / 6);

    for (let i = 0; i < segCount; i++) {
      const vi = i * 6;
      const x0 = rawVerts[vi]!;
      const y0 = rawVerts[vi + 1]!;
      const z0 = rawVerts[vi + 2]!;
      const x1 = rawVerts[vi + 3]!;
      const y1 = rawVerts[vi + 4]!;
      const z1 = rawVerts[vi + 5]!;

      // Skip faraway flat ground triangles (> 14m from car and y ≈ 0) so the viewport stays readable
      const isFlatGround = Math.abs(y0) < 0.02 && Math.abs(y1) < 0.02;
      if (isFlatGround) {
        const mx = (x0 + x1) * 0.5 - carPos.x;
        const mz = (z0 + z1) * 0.5 - carPos.z;
        if (mx * mx + mz * mz > 14 * 14) continue;
      }

      // Skip wall segments here since wallHighlightLines already draws them cleanly in magenta
      const isWallEdge = y0 <= -0.45 || y1 <= -0.45 || y0 > 2.2 || y1 > 2.2;
      if (isWallEdge) continue;

      keptVerts.push(x0, y0 + 0.02, z0, x1, y1 + 0.02, z1);

      const ci = i * 8;
      if (isFlatGround) {
        // Subtle dim grid for nearby ground trimesh
        keptCols.push(0.25, 0.55, 0.4, 0.35, 0.25, 0.55, 0.4, 0.35);
      } else {
        // Bright cyan for dynamic car collider & ramp triangles
        const r0 = rawCols[ci] ?? 0;
        const g0 = rawCols[ci + 1] ?? 1;
        const b0 = rawCols[ci + 2] ?? 0.85;
        keptCols.push(r0, g0, b0, 1, r0, g0, b0, 1);
      }
    }

    this.rapierGeo.setAttribute('position', new THREE.Float32BufferAttribute(keptVerts, 3));
    this.rapierGeo.setAttribute('color', new THREE.Float32BufferAttribute(keptCols, 4));

    // 2. Update 4 wheel suspension rays
    const dbg = physics.getDebugInfo();
    for (let i = 0; i < 4; i++) {
      const ray = dbg.wheelRays[i]!;
      const pIdx = i * 6;
      this.rayPosArr[pIdx] = ray.origin.x;
      this.rayPosArr[pIdx + 1] = ray.origin.y;
      this.rayPosArr[pIdx + 2] = ray.origin.z;
      this.rayPosArr[pIdx + 3] = ray.end.x;
      this.rayPosArr[pIdx + 4] = ray.end.y;
      this.rayPosArr[pIdx + 5] = ray.end.z;

      const r = ray.hit ? 0.15 : 1.0;
      const g = ray.hit ? 1.0 : 0.22;
      const b = ray.hit ? 0.35 : 0.22;
      this.rayColArr[pIdx] = r;
      this.rayColArr[pIdx + 1] = g;
      this.rayColArr[pIdx + 2] = b;
      this.rayColArr[pIdx + 3] = r;
      this.rayColArr[pIdx + 4] = g;
      this.rayColArr[pIdx + 5] = b;
    }
    this.rayLines.geometry.attributes.position!.needsUpdate = true;
    this.rayLines.geometry.attributes.color!.needsUpdate = true;

    // 3. Update arrows
    const arrowOriginY = carPos.y + 0.65;

    const velLen = Math.hypot(dbg.vel.x, dbg.vel.z);
    if (velLen > 0.2) {
      this.tmpDir.set(dbg.vel.x / velLen, 0, dbg.vel.z / velLen);
      this.velArrow.position.set(carPos.x, arrowOriginY, carPos.z);
      this.velArrow.setDirection(this.tmpDir);
      this.velArrow.setLength(Math.min(6, 0.8 + velLen * 0.22), 0.55, 0.3);
      this.velArrow.visible = true;
    } else {
      this.velArrow.visible = false;
    }

    if (dbg.wallContactCount > 0 || dbg.wallSlideTimer > 0) {
      this.wallNormalArrow.position.set(carPos.x, arrowOriginY + 0.15, carPos.z);
      this.wallNormalArrow.setDirection(dbg.wallNormal);
      this.wallNormalArrow.setLength(2.8, 0.7, 0.42);
      this.wallNormalArrow.visible = true;
    } else {
      this.wallNormalArrow.visible = false;
    }

    const driveLen = Math.hypot(dbg.driveImpulse.x, dbg.driveImpulse.z);
    if (driveLen > 0.01) {
      this.tmpDir.set(dbg.driveImpulse.x / driveLen, 0, dbg.driveImpulse.z / driveLen);
      this.driveArrow.position.set(carPos.x, arrowOriginY + 0.05, carPos.z);
      this.driveArrow.setDirection(this.tmpDir);
      this.driveArrow.setLength(Math.min(4.5, 0.7 + driveLen * 4.5), 0.45, 0.26);
      this.driveArrow.visible = true;
    } else {
      this.driveArrow.visible = false;
    }

    // 4. Update live debug HUD panel
    const activeWall = dbg.wallContactCount > 0 || dbg.wallSlideTimer > 0;
    const contactText =
      dbg.wallContactCount > 0
        ? `HIT (${dbg.wallContactCount}m, d=${dbg.wallMinDist.toFixed(3)})`
        : dbg.wallSlideTimer > 0
          ? `SLIDE (${(dbg.wallSlideTimer * 1000).toFixed(0)}ms)`
          : 'NO';
    const normalText = activeWall
      ? `(${dbg.wallNormal.x.toFixed(2)}, ${dbg.wallNormal.z.toFixed(2)})`
      : '--';

    const propStatsRow = this.propAssetStats
      ? `<div class="dbg-row"><span>Props (Vis/Col)</span><span>${this.propAssetStats.visualTriangles.toLocaleString()} / ${(
          this.propAssetStats.wallColliderTriangles + this.propAssetStats.groundColliderTriangles
        ).toLocaleString()} tris (${this.propAssetStats.propCount})</span></div>`
      : '';

    this.panelEl.innerHTML = `
      <div class="dbg-title">PHYSICS DEBUG (P)</div>
      <div class="dbg-row"><span>Hull</span><span>roundCylinder r=0.76 h=0.48</span></div>
      <div class="dbg-row"><span>Wall Mesh</span><span>${this.hasWalls ? 'Vertical trimesh (magenta)' : 'None (open edges)'}</span></div>
      ${propStatsRow}
      <div class="dbg-row"><span>Wall Slide</span><span class="${activeWall ? 'dbg-hot' : ''}">${contactText}</span></div>
      <div class="dbg-row"><span>Wall Normal</span><span>${normalText}</span></div>
      <div class="dbg-row"><span>Grounded</span><span>${dbg.groundedCount}/4 wheels</span></div>
      <div class="dbg-row"><span>vFwd / vLat</span><span>${dbg.vFwd.toFixed(1)} / ${dbg.vLat.toFixed(1)} m/s</span></div>
      <div class="dbg-row"><span>AngVel Y</span><span>${dbg.angVelY.toFixed(2)} rad/s</span></div>
      <div class="dbg-legend">
        <span style="color:#ff3df0">■ Wall Mesh</span>
        <span style="color:#ffe600">→ Wall Normal</span>
        <span style="color:#4de3ff">→ Vel</span>
        <span style="color:#ff8a1f">→ Drive</span>
      </div>
    `;
  }
}
