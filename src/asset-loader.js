import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Loads .glb/.gltf models from public/models/ (served at /models/ by Vite).
// Each file is fetched once and cached; every call returns an independent clone.
//
// Usage:
//   const assets = createAssetLoader({ scene });
//   const chair = await assets.loadModel('chair.glb', { position: [1, 0, -2], scale: 0.5 });
export function createAssetLoader({ scene, basePath = '/models/' } = {}) {
  const loader = new GLTFLoader();
  const cache = new Map();

  function fetchGLTF(url) {
    if (!cache.has(url)) {
      cache.set(
        url,
        new Promise((resolve, reject) => {
          loader.load(url, resolve, undefined, reject);
        })
      );
    }
    return cache.get(url);
  }

  async function loadModel(path, options = {}) {
    const {
      position = [0, 0, 0],
      rotation = [0, 0, 0],
      scale = 1,
      parent = scene,
      name,
    } = options;

    const url = basePath + String(path).replace(/^\/+/, '');
    const gltf = await fetchGLTF(url);
    const model = gltf.scene.clone(true);

    if (name) model.name = name;
    model.position.set(...position);
    model.rotation.set(...rotation);
    if (typeof scale === 'number') model.scale.setScalar(scale);
    else model.scale.set(...scale);

    if (parent) parent.add(model);
    return model;
  }

  return { loadModel, THREE };
}
