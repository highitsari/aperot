# Models

Drop `.glb` (or `.gltf`) files in this folder. They are served at `/models/<file>` and can be loaded with the helper in `src/asset-loader.js`:

```js
const assets = createAssetLoader({ scene });
await assets.loadModel('my-model.glb', { position: [0, 0, -2], scale: 1 });
```
