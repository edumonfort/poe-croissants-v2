import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'meshoptimizer';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  ormMap?: THREE.Texture;
}

export class AssetLoader {
  private readonly gltfLoader: GLTFLoader;
  private readonly textureLoader: THREE.TextureLoader;
  private readonly rgbeLoader: RGBELoader;
  private readonly gltfCache = new Map<string, GLTF>();

  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    this.textureLoader = new THREE.TextureLoader();
    this.rgbeLoader = new RGBELoader();
  }

  async loadGLB(path: string): Promise<GLTF> {
    const cached = this.gltfCache.get(path);
    if (cached) return cached;
    const gltf = await this.gltfLoader.loadAsync(path);
    this.gltfCache.set(path, gltf);
    return gltf;
  }

  async tryLoadGLB(path: string): Promise<GLTF | null> {
    try {
      return await this.loadGLB(path);
    } catch {
      return null;
    }
  }

  async loadEnvironmentHDRI(renderer: THREE.WebGLRenderer, hdrPath: string): Promise<THREE.Texture | null> {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const hdrTex = await this.rgbeLoader.loadAsync(hdrPath);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const envRT = pmrem.fromEquirectangular(hdrTex);
      // Descartar HDRI fuente inmediatamente tras prefiltrado PMREM (regla style-guide 3)
      hdrTex.dispose();
      pmrem.dispose();
      return envRT.texture;
    } catch (err) {
      console.warn('[AssetLoader] HDRI fallback procedural:', err);
      return null;
    }
  }

  async loadPbrSet(
    folder: string,
    repeatX = 1,
    repeatY = 1
  ): Promise<PbrTextureSet | null> {
    const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = 4;
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    try {
      const map = configure(await this.textureLoader.loadAsync(`${folder}/diffuse.jpg`), true);
      let normalMap: THREE.Texture | undefined;
      let ormMap: THREE.Texture | undefined;
      try {
        normalMap = configure(await this.textureLoader.loadAsync(`${folder}/normal.jpg`), false);
      } catch {
        // opcional
      }
      try {
        ormMap = configure(await this.textureLoader.loadAsync(`${folder}/orm.jpg`), false);
      } catch {
        // opcional
      }
      return { map, normalMap, ormMap };
    } catch {
      return null;
    }
  }
}
