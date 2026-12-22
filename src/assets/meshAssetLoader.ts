import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { unpackAssetBundle } from './assetBundle';

export type ColliderRole = 'wall' | 'ground';
export type PropColliderKind = 'wall' | 'ground-bump' | 'mixed' | 'none';

export interface TriangleColliderSink {
  pushTriangle(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ): void;
}

export interface ColliderMeshData {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  readonly bbox: THREE.Box3;
}

export interface MeshAssetStats {
  readonly visualMeshes: number;
  readonly visualTriangles: number;
  readonly wallColliderTriangles: number;
  readonly groundColliderTriangles: number;
}

/**
 * Engine-level reusable 3D asset template with cleanly separated visual and
 * physics collision meshes extracted from a single GLB.
 *
 * Authoring convention (Sculta / glTF node hierarchy):
 * - Visual meshes live under `group("visual")` (or any non-collider node).
 * - Static wall collision meshes live under `group("collider/wall")` (or `col_wall*` / `collider_wall*`).
 * - Drivable / rollable ground collision meshes live under `group("collider/ground")` (or `col_ground*` / `collider_ground*`).
 * - Per-instance tintable materials use material names starting with `tint_` (or exact `tint`).
 */
export interface MeshAssetTemplate {
  readonly id: string;
  readonly visual: THREE.Group;
  readonly wallCollider: ColliderMeshData | null;
  readonly groundCollider: ColliderMeshData | null;
  readonly colliderKind: PropColliderKind;
  readonly visualBounds: THREE.Box3;
  readonly stats: MeshAssetStats;
}

export interface InstantiateAssetOptions {
  readonly name?: string;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  /** Standard Three.js Y-up rotation in radians. */
  readonly rotY?: number;
  readonly scale?: number;
  /** Optional hex color override applied to materials named `tint_*` or `tint`. */
  readonly tint?: string;
  readonly userData?: Record<string, unknown>;
}

/**
 * Classifies whether a glTF node belongs to a collision mesh hierarchy rather than visual geometry.
 */
export function classifyColliderRole(obj: THREE.Object3D, stopAt?: THREE.Object3D): ColliderRole | null {
  const chain: string[] = [];
  let curr: THREE.Object3D | null = obj;
  while (curr && curr !== stopAt) {
    if (curr.name) {
      chain.push(curr.name.toLowerCase());
    }
    curr = curr.parent;
  }

  // Check explicit node name prefixes first (e.g. col_wall, collider_ground)
  for (const name of chain) {
    if (
      name.startsWith('col_wall') ||
      name.startsWith('collider_wall') ||
      name.startsWith('wall_collider')
    ) {
      return 'wall';
    }
    if (
      name.startsWith('col_ground') ||
      name.startsWith('collider_ground') ||
      name.startsWith('ground_collider')
    ) {
      return 'ground';
    }
  }

  // Check Sculta `group("collider/wall")` and `group("collider/ground")` hierarchy:
  // chain is leaf-to-root, so parent `collider` appears after child `wall` / `ground`.
  const hasColliderGroup = chain.some((n) => n === 'collider' || n === 'colliders');
  if (hasColliderGroup) {
    if (chain.includes('ground') || chain.includes('bump')) return 'ground';
    if (chain.includes('wall') || chain.includes('walls')) return 'wall';
    return 'wall';
  }

  return null;
}

function isTintableMaterialName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === 'tint' || lower.startsWith('tint_');
}

function countGeometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) {
    return Math.floor(geo.index.count / 3);
  }
  const pos = geo.attributes.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

function bakeColliderMeshes(meshes: readonly THREE.Mesh[]): ColliderMeshData | null {
  if (meshes.length === 0) return null;

  const positions: number[] = [];
  const indices: number[] = [];
  const v = new THREE.Vector3();
  const bbox = new THREE.Box3();

  for (const mesh of meshes) {
    const posAttr = mesh.geometry.attributes.position;
    if (!posAttr || posAttr.count === 0) continue;

    const baseVertex = positions.length / 3;
    const mat = mesh.matrixWorld;
    const flipWinding = mat.determinant() < 0;

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(mat);
      positions.push(v.x, v.y, v.z);
      bbox.expandByPoint(v);
    }

    const idxAttr = mesh.geometry.index;
    if (idxAttr) {
      for (let i = 0; i + 2 < idxAttr.count; i += 3) {
        const a = baseVertex + idxAttr.getX(i);
        const b = baseVertex + idxAttr.getX(i + 1);
        const c = baseVertex + idxAttr.getX(i + 2);
        if (flipWinding) {
          indices.push(a, c, b);
        } else {
          indices.push(a, b, c);
        }
      }
    } else {
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        const a = baseVertex + i;
        const b = baseVertex + i + 1;
        const c = baseVertex + i + 2;
        if (flipWinding) {
          indices.push(a, c, b);
        } else {
          indices.push(a, b, c);
        }
      }
    }
  }

  if (indices.length === 0) return null;

  return {
    vertices: new Float32Array(positions),
    indices: new Uint32Array(indices),
    triangleCount: indices.length / 3,
    bbox,
  };
}

function disposeMeshResources(mesh: THREE.Mesh): void {
  mesh.geometry.dispose();
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if ('map' in m && m.map && typeof (m.map as THREE.Texture).dispose === 'function') {
      (m.map as THREE.Texture).dispose();
    }
    m.dispose();
  }
}

function pruneEmptyColliderGroups(root: THREE.Object3D): void {
  const toRemove: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj === root) return;
    const lower = obj.name.toLowerCase();
    if (
      (lower === 'collider' || lower === 'colliders' || lower === 'wall' || lower === 'ground') &&
      obj.children.length === 0 &&
      !(obj as THREE.Mesh).isMesh
    ) {
      toRemove.push(obj);
    }
  });
  // Prune bottom-up so nested empty groups disappear cleanly
  for (let i = toRemove.length - 1; i >= 0; i--) {
    toRemove[i]!.parent?.remove(toRemove[i]!);
  }
}

/**
 * Splits a parsed glTF scene into render-only visual geometry and pre-baked low-poly
 * collision trimeshes (`wall` and/or `ground`). Collider nodes are removed from the
 * visual tree and their GPU geometries/materials are immediately disposed.
 */
export function extractMeshAssetTemplate(id: string, scene: THREE.Group): MeshAssetTemplate {
  scene.updateMatrixWorld(true);

  const wallMeshes: THREE.Mesh[] = [];
  const groundMeshes: THREE.Mesh[] = [];
  const visualMeshes: THREE.Mesh[] = [];

  scene.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const role = classifyColliderRole(mesh, scene);
    if (role === 'wall') {
      wallMeshes.push(mesh);
    } else if (role === 'ground') {
      groundMeshes.push(mesh);
    } else {
      visualMeshes.push(mesh);
    }
  });

  const wallCollider = bakeColliderMeshes(wallMeshes);
  const groundCollider = bakeColliderMeshes(groundMeshes);

  // Strip collider meshes from the render scene graph & free their WebGL resources
  for (const colMesh of [...wallMeshes, ...groundMeshes]) {
    colMesh.parent?.remove(colMesh);
    disposeMeshResources(colMesh);
  }
  pruneEmptyColliderGroups(scene);
  pruneEmptyColliderGroups(scene);

  const visualBounds = new THREE.Box3();
  let visualTriangles = 0;
  for (const mesh of visualMeshes) {
    visualTriangles += countGeometryTriangles(mesh.geometry);
    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      const worldBox = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      visualBounds.union(worldBox);
    }
  }

  // Ultra-flat decorative assets (e.g. wood shavings < 0.14m tall) receive shadows cleanly
  // without casting self-shadow acne artifacts onto the desk.
  const castsShadow = !visualBounds.isEmpty() && visualBounds.max.y >= 0.14;
  for (const mesh of visualMeshes) {
    mesh.castShadow = castsShadow;
    mesh.receiveShadow = true;
  }

  const colliderKind: PropColliderKind =
    wallCollider && groundCollider
      ? 'mixed'
      : wallCollider
        ? 'wall'
        : groundCollider
          ? 'ground-bump'
          : 'none';

  return {
    id,
    visual: scene,
    wallCollider,
    groundCollider,
    colliderKind,
    visualBounds,
    stats: {
      visualMeshes: visualMeshes.length,
      visualTriangles,
      wallColliderTriangles: wallCollider?.triangleCount ?? 0,
      groundColliderTriangles: groundCollider?.triangleCount ?? 0,
    },
  };
}

/**
 * Transforms a pre-baked local-space collider mesh into world space and appends its
 * triangles to a `TriangleColliderSink` without per-triangle heap allocations.
 */
export function pushTransformedCollider(
  collider: ColliderMeshData,
  sink: TriangleColliderSink,
  x: number,
  y: number,
  z: number,
  rotY: number,
  scale = 1,
): void {
  const verts = collider.vertices;
  const idx = collider.indices;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);

  const tx = (vi: number): [number, number, number] => {
    const lx = verts[vi * 3]! * scale;
    const ly = verts[vi * 3 + 1]! * scale;
    const lz = verts[vi * 3 + 2]! * scale;
    return [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  };

  for (let i = 0; i + 2 < idx.length; i += 3) {
    sink.pushTriangle(tx(idx[i]!), tx(idx[i + 1]!), tx(idx[i + 2]!));
  }
}

interface WorldGroundTriangle {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
}

interface WorldGroundSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  triangles: WorldGroundTriangle[];
}

/**
 * Fast AABB-pruned vertical height sampler backed directly by transformed ground-bump
 * collision meshes (used by skidmarks and surface draping for any arbitrary collider shape).
 */
export class GroundColliderSampler {
  private readonly surfaces: WorldGroundSurface[] = [];

  addTransformedCollider(
    collider: ColliderMeshData,
    x: number,
    y: number,
    z: number,
    rotY: number,
    scale = 1,
  ): void {
    const verts = collider.vertices;
    const idx = collider.indices;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const triangles: WorldGroundTriangle[] = [];

    for (let i = 0; i + 2 < idx.length; i += 3) {
      const i0 = idx[i]! * 3;
      const i1 = idx[i + 1]! * 3;
      const i2 = idx[i + 2]! * 3;

      const ax0 = verts[i0]! * scale;
      const ay0 = verts[i0 + 1]! * scale;
      const az0 = verts[i0 + 2]! * scale;
      const ax = x + ax0 * cos + az0 * sin;
      const ay = y + ay0;
      const az = z - ax0 * sin + az0 * cos;

      const bx0 = verts[i1]! * scale;
      const by0 = verts[i1 + 1]! * scale;
      const bz0 = verts[i1 + 2]! * scale;
      const bx = x + bx0 * cos + bz0 * sin;
      const by = y + by0;
      const bz = z - bx0 * sin + bz0 * cos;

      const cx0 = verts[i2]! * scale;
      const cy0 = verts[i2 + 1]! * scale;
      const cz0 = verts[i2 + 2]! * scale;
      const cx = x + cx0 * cos + cz0 * sin;
      const cy = y + cy0;
      const cz = z - cx0 * sin + cz0 * cos;

      // Only keep upward-facing triangles (ny > 0 in right-handed Y-up: (b-a) x (c-a))
      const abx = bx - ax;
      const abz = bz - az;
      const acx = cx - ax;
      const acz = cz - az;
      const ny = abz * acx - abx * acz;
      if (ny <= 1e-5) continue;

      if (ax < minX) minX = ax;
      if (bx < minX) minX = bx;
      if (cx < minX) minX = cx;
      if (ax > maxX) maxX = ax;
      if (bx > maxX) maxX = bx;
      if (cx > maxX) maxX = cx;
      if (az < minZ) minZ = az;
      if (bz < minZ) minZ = bz;
      if (cz < minZ) minZ = cz;
      if (az > maxZ) maxZ = az;
      if (bz > maxZ) maxZ = bz;
      if (cz > maxZ) maxZ = cz;

      triangles.push({ ax, ay, az, bx, by, bz, cx, cy, cz });
    }

    if (triangles.length > 0) {
      this.surfaces.push({ minX, maxX, minZ, maxZ, triangles });
    }
  }

  sampleHeight(x: number, z: number): number {
    let maxH = 0;
    for (const s of this.surfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      for (const t of s.triangles) {
        const v0x = t.bx - t.ax;
        const v0z = t.bz - t.az;
        const v1x = t.cx - t.ax;
        const v1z = t.cz - t.az;
        const v2x = x - t.ax;
        const v2z = z - t.az;

        const denom = v0x * v1z - v1x * v0z;
        if (Math.abs(denom) < 1e-8) continue;
        const inv = 1 / denom;
        const u = (v2x * v1z - v1x * v2z) * inv;
        if (u < -1e-4) continue;
        const v = (v0x * v2z - v2x * v0z) * inv;
        if (v < -1e-4 || u + v > 1 + 1e-4) continue;

        const h = t.ay + u * (t.by - t.ay) + v * (t.cy - t.ay);
        if (h > maxH) maxH = h;
      }
    }
    return maxH;
  }
}

/**
 * Central engine asset registry & cache:
 * - Loads packed `.bin` (`MAST`) asset bundles in a single HTTP request (and standalone `.glb`s)
 * - Parses embedded GLBs in parallel and caches split visual/collider templates
 * - Shares GPU `BufferGeometry` & `Material` instances across all placed props (with cached tint variants)
 */
export class AssetRegistry {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<string, MeshAssetTemplate>();
  private readonly bundlePromises = new Map<string, Promise<Map<string, MeshAssetTemplate>>>();
  private readonly glbPromises = new Map<string, Promise<MeshAssetTemplate>>();
  private readonly tintMaterialCache = new Map<string, THREE.Material>();

  get(id: string): MeshAssetTemplate | undefined {
    return this.templates.get(id);
  }

  getOrThrow(id: string): MeshAssetTemplate {
    const tpl = this.templates.get(id);
    if (!tpl) {
      throw new Error(`Asset "${id}" has not been loaded into AssetRegistry`);
    }
    return tpl;
  }

  /**
   * Fetches and parses an `MAST` binary asset bundle once, caching every asset template.
   * Safe to call concurrently — deduplicates in-flight fetches.
   */
  loadBundle(url: string): Promise<Map<string, MeshAssetTemplate>> {
    const existing = this.bundlePromises.get(url);
    if (existing) return existing;

    const promise = (async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch asset bundle "${url}" (HTTP ${response.status})`);
      }
      const buffer = await response.arrayBuffer();
      const rawAssets = unpackAssetBundle(buffer);
      const loaded = new Map<string, MeshAssetTemplate>();

      await Promise.all(
        Array.from(rawAssets.entries()).map(async ([id, glbBuffer]) => {
          const gltf = await this.loader.parseAsync(glbBuffer, '');
          const template = extractMeshAssetTemplate(id, gltf.scene);
          this.templates.set(id, template);
          loaded.set(id, template);
        }),
      );

      return loaded;
    })().catch((err) => {
      this.bundlePromises.delete(url);
      throw err;
    });

    this.bundlePromises.set(url, promise);
    return promise;
  }

  /**
   * Loads a single standalone GLB and splits its visual & collision meshes.
   */
  loadGlb(id: string, url: string): Promise<MeshAssetTemplate> {
    const cached = this.templates.get(id);
    if (cached) return Promise.resolve(cached);
    const inflight = this.glbPromises.get(id);
    if (inflight) return inflight;

    const promise = this.loader
      .loadAsync(url)
      .then((gltf) => {
        const template = extractMeshAssetTemplate(id, gltf.scene);
        this.templates.set(id, template);
        return template;
      })
      .catch((err) => {
        this.glbPromises.delete(id);
        throw err;
      });

    this.glbPromises.set(id, promise);
    return promise;
  }

  /**
   * Instantiates a lightweight visual clone of a cached template sharing all GPU
   * BufferGeometries and untinted Materials. Marks meshes with `userData.sharedAsset = true`
   * so track disposal never frees shared template buffers.
   */
  instantiateVisual(template: MeshAssetTemplate, options: InstantiateAssetOptions = {}): THREE.Group {
    const wrapper = new THREE.Group();
    if (options.name) wrapper.name = options.name;
    wrapper.position.set(options.x ?? 0, options.y ?? 0, options.z ?? 0);
    wrapper.rotation.y = options.rotY ?? 0;
    const s = options.scale ?? 1;
    if (s !== 1) wrapper.scale.setScalar(s);

    const visualClone = template.visual.clone(true);
    const tintHex = options.tint;

    visualClone.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.userData = { ...mesh.userData, sharedAsset: true };

      if (!tintHex) return;
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) =>
          isTintableMaterialName(m.name) ? this.getTintedMaterial(template.id, m, tintHex) : m,
        );
      } else if (isTintableMaterialName(mesh.material.name)) {
        mesh.material = this.getTintedMaterial(template.id, mesh.material, tintHex);
      }
    });

    wrapper.add(visualClone);
    if (options.userData) {
      wrapper.userData = { ...wrapper.userData, ...options.userData };
    }
    return wrapper;
  }

  private getTintedMaterial(
    assetId: string,
    baseMat: THREE.Material,
    tintHex: string,
  ): THREE.Material {
    const key = `${assetId}|${baseMat.name}|${tintHex.toLowerCase()}`;
    const cached = this.tintMaterialCache.get(key);
    if (cached) return cached;

    const cloned = baseMat.clone();
    if ('color' in cloned && cloned.color instanceof THREE.Color) {
      cloned.color.set(tintHex);
    }
    this.tintMaterialCache.set(key, cloned);
    return cloned;
  }
}

/** Shared engine-wide asset registry instance. */
export const assetRegistry = new AssetRegistry();
