import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export class ModelCache {
  private scenes = new Map<string, THREE.Group>();
  private boxes = new Map<string, THREE.Box3>();

  constructor(private base: string) {}

  private url(path: string) {
    return `${this.base}${path}`;
  }

  async load(name: string, path: string): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) =>
      loader.load(this.url(path), (gltf) => resolve(gltf as { scene: THREE.Group }), undefined, reject)
    );
    const scene = gltf.scene;
    scene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    this.scenes.set(name, scene);
    const box = new THREE.Box3().setFromObject(scene);
    this.boxes.set(name, box);
  }

  async loadAll(): Promise<void> {
    const entries: [string, string][] = [
      ['player0', 'models/blocky-characters/character-a.glb'],
      ['player1', 'models/blocky-characters/character-b.glb'],
      ['enemy-drone', 'models/blocky-characters/character-c.glb'],
      ['enemy-sentinel', 'models/blocky-characters/character-d.glb'],
      ['enemy-corruptor', 'models/blocky-characters/character-e.glb'],
      ['blaster', 'models/blaster-kit/blaster-a.glb'],
      ['blaster-enemy', 'models/blaster-kit/blaster-b.glb'],
      ['bullet', 'models/blaster-kit/bullet-foam.glb'],
      ['crate', 'models/space-station-kit/container.glb'],
      ['barrel', 'models/space-kit/barrel.glb'],
      ['rock', 'models/space-kit/rock.glb'],
      ['meteor', 'models/space-kit/meteor.glb'],
      ['machine', 'models/space-kit/machine_barrel.glb'],
      ['wall', 'models/modular-space-kit/template-wall.glb'],
      ['wall-half', 'models/modular-space-kit/template-wall-half.glb'],
      ['floor', 'models/modular-space-kit/template-floor.glb'],
      ['floor-big', 'models/modular-space-kit/template-floor-big.glb'],
      ['gate', 'models/modular-space-kit/gate.glb'],
      ['corridor', 'models/modular-space-kit/corridor.glb'],
    ];
    const results = await Promise.allSettled(entries.map(([name, path]) => this.load(name, path)));
    const fails: string[] = [];
    results.forEach((r, i) => {
      if (r.status === 'rejected') fails.push(`${entries[i][0]}: ${r.reason}`);
    });
    if (fails.length) {
      console.warn('[ModelCache] Some models failed to load:', fails.join('; '));
    }
  }

  has(name: string): boolean {
    return this.scenes.has(name);
  }

  getLoadedNames(): string[] {
    return Array.from(this.scenes.keys());
  }

  private cloneScene(scene: THREE.Group): THREE.Group {
    const copy = scene.clone(true);
    copy.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else {
          mesh.material = mesh.material.clone();
        }
      }
    });
    return copy;
  }

  clone(name: string): THREE.Group | null {
    const scene = this.scenes.get(name);
    if (!scene) return null;
    return this.cloneScene(scene);
  }

  fit(name: string, width?: number, height?: number, depth?: number, uniform = false): THREE.Group | null {
    const scene = this.scenes.get(name);
    const box = this.boxes.get(name);
    if (!scene || !box) return null;
    const clone = this.cloneScene(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    if (uniform && height) {
      const s = height / size.y;
      clone.scale.set(s, s, s);
    } else {
      clone.scale.set(width ? width / size.x : 1, height ? height / size.y : 1, depth ? depth / size.z : 1);
    }
    const center = new THREE.Vector3();
    box.getCenter(center);
    clone.position.sub(center.clone().multiply(clone.scale));
    clone.position.y += (height || size.y * clone.scale.y) / 2;
    return clone;
  }
}

export function tint(obj: THREE.Object3D, color: number, emissive?: number): void {
  const c = new THREE.Color(color);
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && mesh.material) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of materials) {
        if ('color' in m) (m as THREE.MeshStandardMaterial).color.multiply(c);
        if (emissive !== undefined && 'emissive' in m) {
          (m as THREE.MeshStandardMaterial).emissive.setHex(emissive);
          (m as THREE.MeshStandardMaterial).emissiveIntensity = 0.4;
        }
      }
    }
  });
}

export function addShadow(obj: THREE.Object3D, radius: number): void {
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 16),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  obj.add(shadow);
}
