# WebGPU S1 — Fondation du renderer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** iTowns rend une `View` avec `WebGPURenderer` (`three/webgpu`), sur le backend WebGPU ou, en repli, sur le backend WebGL2, et le premier shader GLSL (`HorizonGradient`) est porté en TSL.

**Architecture:** Une fabrique `Renderer/RendererFactory.ts` crée le `WebGPURenderer`. `c3DEngine` expose une promesse `ready` (résolue après `await renderer.init()`) et un booléen `initialized`. `Capabilities` lit les limites du backend réel. `MainLoop` attend `ready` avant le premier `requestAnimationFrame`. `EffectComposer` (pmndrs) et `PointCloudRenderer` sont détachés (`null`) jusqu'à S5/S6, et `renderView` appelle directement `renderer.render`. Bundles et exemples résolvent `three/webgpu` et `three/tsl`.

**Tech Stack:** three r182 (`three/webgpu`, `three/tsl`), TypeScript/JS (ESM), mocha + babel (unit), puppeteer (functional), webpack 5.

**Spec:** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (sections 4.1, 4.2, 5 — S1 —, 10)

## Global Constraints

- Branche de travail : `feat/webgpu`, créée depuis `feat/webgpu-tsl-design`. Ne pas merger dans `master` avant la fin de S8 (décision 10).
- three `^0.182.0`. Imports : classes du cœur depuis `'three'`, renderer et NodeMaterials depuis `'three/webgpu'`, nœuds TSL depuis `'three/tsl'`. Les deux entrées partagent `three.core.js`, donc les classes sont identiques.
- `WebGPURenderer` uniquement (décision H1). Un renderer fourni par l'utilisateur qui n'est pas un `WebGPURenderer` est refusé avec une erreur explicite.
- Les tests unitaires passent après **chaque** commit : `cd packages/Main && npm run test-unit`.
- Régressions attendues sur cette branche jusqu'à S7 : rendu des couches raster et terrain (`LayeredMaterial` en GLSL, traité en S3), picking GPU (`readRenderTargetPixels` synchrone, traité en S4), nuages de points EDL et splats (S5/S6), ciel réaliste (S7). Ne pas tenter de les corriger dans S1.
- Code : pas de commentaire superflu. Respecter ESLint (`npx eslint <fichiers>`) et `npm run typecheck` (à la racine).
- Commits conventionnels, avec `!` et un pied `BREAKING CHANGE:` quand l'API publique change. Pied obligatoire : `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Renderer/RendererFactory.ts` | Create | Créer un `WebGPURenderer` à partir des options iTowns ; nommer le backend actif |
| `packages/Main/src/Core/System/Capabilities.js` | Rewrite | Lire les limites GPU depuis `renderer.backend` (WebGPU ou WebGL2) |
| `packages/Main/src/Renderer/Shader/SampleTestVS.glsl`, `SampleTestFS.glsl` | Delete | Plus de test de liaison GLSL |
| `packages/Main/src/Renderer/c3DEngine.js` | Modify | Fabrique, `ready`/`initialized`, `RenderTarget`, composer et nuages de points détachés |
| `packages/Main/src/Core/MainLoop.ts` | Modify | Attendre `gfxEngine.ready` avant de planifier une frame |
| `packages/Main/src/Core/Prefab/Globe/SkyController.ts` | Modify | Repli sur le ciel simple si le composer est absent |
| `packages/Main/src/Core/Prefab/Globe/HorizonGradient.ts` | Rewrite | Bande d'horizon en `MeshBasicNodeMaterial` + TSL |
| `packages/Main/src/Core/Prefab/Globe/Shaders/HorizonGradientVS.glsl`, `HorizonGradientFS.glsl` | Delete | Remplacés par TSL |
| `packages/Main/src/Core/View.js` | Modify | JSDoc de `options.renderer` (WebGPURenderer, `forceWebGL`) |
| `webpack.config.mjs` | Modify | `three/webgpu` et `three/tsl` en externals du bundle ESM |
| `examples/*.html`, `examples/demo/index.html` | Modify | Entrées d'importmap `three/webgpu` et `three/tsl` |
| `packages/Main/test/unit/bootstrap.js` | Modify | Le mock `Renderer` imite un `WebGPURenderer` initialisé (backend WebGL2) |
| `packages/Main/test/unit/view.js` | Modify | Retirer l'ancien test « Capabilities » GLSL |
| `packages/Main/test/unit/rendererfactory.js` | Create | Tests de la fabrique |
| `packages/Main/test/unit/capabilities.js` | Create | Tests de `Capabilities` par backend |
| `packages/Main/test/unit/c3dengine.js` | Create | Tests de `ready`/`initialized` |
| `packages/Main/test/unit/mainloop.js` | Create | Test de l'attente de `ready` |
| `packages/Main/test/unit/horizongradient.js` | Create | Tests de `update()` sur les uniforms TSL |
| `test/hooks_functional.js` | Modify | Option `{ forceWebGL }` de `loadExample` |
| `test/functional/pages/webgpu_smoke.html` | Create | Page minimale : `View` sans couche |
| `test/functional/webgpu_backend.js` | Create | Vérifie le backend obtenu et qu'une frame est rendue |

---

### Task 0: Branche de travail

- [ ] **Step 1: Créer la branche**

```bash
cd /Users/kevinetourneau/Git/itowns
git switch feat/webgpu-tsl-design
git switch -c feat/webgpu
```

- [ ] **Step 2: Vérifier la base de tests**

```bash
cd packages/Main && npm run test-unit 2>&1 | tail -5
```

Expected : `N passing`, `0 failing`. Noter `N`, qui sert de référence pour les tâches suivantes.

---

### Task 1: Fabrique de renderer

**Files:**
- Create: `packages/Main/src/Renderer/RendererFactory.ts`
- Test: `packages/Main/test/unit/rendererfactory.js`

**Interfaces:**
- Produces:
  - `interface RendererOptions { antialias?: boolean; alpha?: boolean; logarithmicDepthBuffer?: boolean; forceWebGL?: boolean }`
  - `createRenderer(options?: RendererOptions): WebGPURenderer` : renderer **non initialisé**, sur un nouveau `<canvas>`. Valeurs par défaut : `antialias: true`, `alpha: true`, `logarithmicDepthBuffer: true`, `forceWebGL: false`.
  - `type BackendName = 'webgpu' | 'webgl2' | 'uninitialized'`
  - `getBackendName(renderer): BackendName` : renvoie `'uninitialized'` tant que `renderer.initialized` est faux, car le backend peut encore basculer en repli WebGL2 pendant `init()`.

- [ ] **Step 1: Écrire le test qui échoue**

`packages/Main/test/unit/rendererfactory.js` :

```js
import assert from 'assert';
import { createRenderer, getBackendName } from 'Renderer/RendererFactory';

describe('RendererFactory', function () {
    it('creates an uninitialized WebGPURenderer with iTowns defaults', function () {
        const renderer = createRenderer();
        assert.ok(renderer.isWebGPURenderer);
        assert.equal(renderer.initialized, false);
        assert.equal(renderer.logarithmicDepthBuffer, true);
        assert.equal(renderer.alpha, true);
        assert.ok(renderer.domElement);
    });

    it('honours explicit options', function () {
        const renderer = createRenderer({ logarithmicDepthBuffer: false, alpha: false });
        assert.equal(renderer.logarithmicDepthBuffer, false);
        assert.equal(renderer.alpha, false);
    });

    it('uses the WebGL2 backend when forceWebGL is set', function () {
        const renderer = createRenderer({ forceWebGL: true });
        assert.equal(renderer.backend.isWebGLBackend, true);
    });

    it('names the backend only once initialized', function () {
        assert.equal(getBackendName({ initialized: false, backend: { isWebGPUBackend: true } }), 'uninitialized');
        assert.equal(getBackendName({ initialized: true, backend: { isWebGPUBackend: true } }), 'webgpu');
        assert.equal(getBackendName({ initialized: true, backend: { isWebGLBackend: true } }), 'webgl2');
    });
});
```

- [ ] **Step 2: Lancer le test pour le voir échouer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/rendererfactory.js 2>&1 | tail -8
```

Expected : FAIL, `Cannot find module 'Renderer/RendererFactory'`.

- [ ] **Step 3: Implémenter**

`packages/Main/src/Renderer/RendererFactory.ts` :

```ts
import { WebGPURenderer } from 'three/webgpu';

export interface RendererOptions {
    antialias?: boolean;
    alpha?: boolean;
    logarithmicDepthBuffer?: boolean;
    /** Use the WebGL 2 backend even if WebGPU is available. */
    forceWebGL?: boolean;
}

export type BackendName = 'webgpu' | 'webgl2' | 'uninitialized';

/**
 * Creates the renderer used by iTowns. The returned renderer is not
 * initialized: `await renderer.init()` selects the WebGPU backend, or falls
 * back to WebGL 2 when WebGPU is unavailable.
 */
export function createRenderer(options: RendererOptions = {}): WebGPURenderer {
    return new WebGPURenderer({
        canvas: document.createElement('canvas'),
        antialias: options.antialias ?? true,
        alpha: options.alpha ?? true,
        logarithmicDepthBuffer: options.logarithmicDepthBuffer ?? true,
        forceWebGL: options.forceWebGL ?? false,
    });
}

export function getBackendName(renderer: {
    initialized: boolean;
    backend: { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
}): BackendName {
    if (!renderer.initialized) {
        return 'uninitialized';
    }
    return renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
}
```

- [ ] **Step 4: Lancer le test pour le voir passer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/rendererfactory.js 2>&1 | tail -8
```

Expected : `4 passing`.

- [ ] **Step 5: Lint, typecheck, commit**

```bash
cd /Users/kevinetourneau/Git/itowns
npx eslint packages/Main/src/Renderer/RendererFactory.ts packages/Main/test/unit/rendererfactory.js
npm run typecheck
git add packages/Main/src/Renderer/RendererFactory.ts packages/Main/test/unit/rendererfactory.js
git commit -m "feat(renderer): add WebGPURenderer factory" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Capabilities lues depuis le backend

**Files:**
- Rewrite: `packages/Main/src/Core/System/Capabilities.js`
- Delete: `packages/Main/src/Renderer/Shader/SampleTestVS.glsl`, `packages/Main/src/Renderer/Shader/SampleTestFS.glsl`
- Modify: `packages/Main/test/unit/bootstrap.js` (mock `Renderer`), `packages/Main/test/unit/view.js` (lignes ~133-154, imports lignes 2 et 11)
- Test: `packages/Main/test/unit/capabilities.js`

**Interfaces:**
- Consumes: un renderer initialisé, exposant `renderer.backend` et `renderer.logarithmicDepthBuffer`.
- Produces : l'API publique est inchangée (`isLogDepthBufferSupported()`, `getMaxTextureUnitsCount()`, `getMaxTextureSize()`, `isFloatTextureLinearFilteringSupported()`, `updateCapabilities(renderer)`). Seul le contrat change : `updateCapabilities` exige un `WebGPURenderer` **initialisé** et lève une erreur sinon.
- Mock `Renderer` (bootstrap) après modification : `isWebGPURenderer = true`, `initialized = true`, `init()` résout `this`, `logarithmicDepthBuffer = true`, `isWebGLBackend = true`, `gl = this.context` (`backend` vaut toujours `this`).

Note : entre ce commit et la Task 3, `c3DEngine` crée encore un `WebGLRenderer`, ce qui fait échouer `updateCapabilities` dans un navigateur. C'est accepté sur la branche, et les tests unitaires restent verts grâce au mock.

- [ ] **Step 1: Écrire le test qui échoue**

`packages/Main/test/unit/capabilities.js` :

```js
import assert from 'assert';
import Capabilities from 'Core/System/Capabilities';
import { getMaxColorSamplerUnitsCount } from 'Renderer/LayeredMaterial';
import Renderer from './bootstrap';

const GL_MAX_TEXTURE_IMAGE_UNITS = 0x8872;
const GL_MAX_TEXTURE_SIZE = 0x0D33;

describe('Capabilities', function () {
    after(function () {
        Capabilities.updateCapabilities(new Renderer());
    });

    it('reads limits from the WebGL 2 backend', function () {
        const renderer = {
            logarithmicDepthBuffer: true,
            backend: {
                isWebGLBackend: true,
                gl: {
                    MAX_TEXTURE_IMAGE_UNITS: GL_MAX_TEXTURE_IMAGE_UNITS,
                    MAX_TEXTURE_SIZE: GL_MAX_TEXTURE_SIZE,
                    getParameter: p => (p === GL_MAX_TEXTURE_IMAGE_UNITS ? 42 : 8192),
                },
                extensions: { has: name => name === 'OES_texture_float_linear' },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 42);
        assert.equal(getMaxColorSamplerUnitsCount(), 41);
        assert.equal(Capabilities.getMaxTextureSize(), 8192);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), true);
        assert.equal(Capabilities.isLogDepthBufferSupported(), true);
    });

    it('reads limits from the WebGPU backend', function () {
        const renderer = {
            logarithmicDepthBuffer: false,
            backend: {
                isWebGPUBackend: true,
                device: {
                    limits: {
                        maxSampledTexturesPerShaderStage: 16,
                        maxSamplersPerShaderStage: 12,
                        maxTextureDimension2D: 16384,
                    },
                    features: new Set(),
                },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 12);
        assert.equal(Capabilities.getMaxTextureSize(), 16384);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), false);
        assert.equal(Capabilities.isLogDepthBufferSupported(), false);
    });

    it('detects float32-filterable on WebGPU', function () {
        const renderer = {
            backend: {
                isWebGPUBackend: true,
                device: {
                    limits: { maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16, maxTextureDimension2D: 8192 },
                    features: new Set(['float32-filterable']),
                },
            },
        };
        Capabilities.updateCapabilities(renderer);
        assert.equal(Capabilities.isFloatTextureLinearFilteringSupported(), true);
    });

    it('throws when the renderer backend is unknown', function () {
        assert.throws(() => Capabilities.updateCapabilities({ backend: {} }), /WebGPURenderer/);
    });
});
```

- [ ] **Step 2: Lancer le test pour le voir échouer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/capabilities.js 2>&1 | tail -15
```

Expected : FAIL. L'implémentation actuelle appelle `renderer.getContext()`, qui n'existe pas sur ces objets.

- [ ] **Step 3: Réécrire `Capabilities.js`**

Remplacer tout le contenu de `packages/Main/src/Core/System/Capabilities.js` par :

```js
// default values
let logDepthBufferSupported = false;
let maxTexturesUnits = 8;
let maxTextureSize = 4096;
let floatTextureLinearFilteringSupported = true;

export default {
    isLogDepthBufferSupported() {
        return logDepthBufferSupported;
    },
    getMaxTextureUnitsCount() {
        return maxTexturesUnits;
    },
    getMaxTextureSize() {
        return maxTextureSize;
    },
    isFloatTextureLinearFilteringSupported() {
        return floatTextureLinearFilteringSupported;
    },
    /**
     * Reads the GPU limits of an initialized WebGPURenderer.
     * @param {import('three/webgpu').WebGPURenderer} renderer - must be initialized
     * (`await renderer.init()`), since the backend may fall back from WebGPU to WebGL 2.
     */
    updateCapabilities(renderer) {
        const backend = renderer.backend;
        if (backend.isWebGPUBackend) {
            const { limits, features } = backend.device;
            maxTexturesUnits = Math.min(limits.maxSampledTexturesPerShaderStage, limits.maxSamplersPerShaderStage);
            maxTextureSize = limits.maxTextureDimension2D;
            floatTextureLinearFilteringSupported = features.has('float32-filterable');
        } else if (backend.isWebGLBackend) {
            const gl = backend.gl;
            maxTexturesUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
            maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
            floatTextureLinearFilteringSupported = backend.extensions.has('OES_texture_float_linear');
        } else {
            throw new Error('GPU capabilities require an initialized WebGPURenderer (three/webgpu).');
        }
        logDepthBufferSupported = renderer.logarithmicDepthBuffer === true;
    },
};
```

- [ ] **Step 4: Supprimer les shaders de test GLSL**

```bash
cd /Users/kevinetourneau/Git/itowns
git rm packages/Main/src/Renderer/Shader/SampleTestVS.glsl packages/Main/src/Renderer/Shader/SampleTestFS.glsl
grep -rn "SampleTest" packages/*/src || echo "no reference left"
```

Expected : `no reference left`.

- [ ] **Step 5: Adapter le mock `Renderer`**

Dans `packages/Main/test/unit/bootstrap.js`, classe `Renderer`, remplacer la ligne :

```js
        this.backend = this;
```

par :

```js
        this.isWebGPURenderer = true;
        this.initialized = true;
        this.logarithmicDepthBuffer = true;
        this.isWebGLBackend = true;
        this.backend = this;
```

Puis, juste après le bloc `this.context = { ... };`, ajouter :

```js
        this.gl = this.context;
```

Enfin, ajouter la méthode suivante à côté de `render() {}` :

```js
    init() { return Promise.resolve(this); }
```

- [ ] **Step 6: Retirer l'ancien test GLSL de `view.js`**

Dans `packages/Main/test/unit/view.js` :
- supprimer entièrement le bloc `it('Capabilities', () => { ... });` (environ lignes 133 à 154) ;
- supprimer l'import ligne 2 `import { getMaxColorSamplerUnitsCount } from 'Renderer/LayeredMaterial';` et l'import ligne 11 `import Capabilities from 'Core/System/Capabilities';`, après avoir vérifié qu'ils ne servent plus :

```bash
cd packages/Main && grep -n "Capabilities\|getMaxColorSamplerUnitsCount" test/unit/view.js || echo "unused"
```

Expected (après suppression) : `unused`.

- [ ] **Step 7: Lancer les tests**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/capabilities.js 2>&1 | tail -8
npm run test-unit 2>&1 | tail -5
```

Expected : `4 passing` pour `capabilities.js` ; suite complète `0 failing`, avec `N + 7` passing (N de la Task 0, +4 pour la fabrique, −1 pour l'ancien test, +4 nouveaux).

- [ ] **Step 8: Lint, typecheck, commit**

```bash
cd /Users/kevinetourneau/Git/itowns
npx eslint packages/Main/src/Core/System/Capabilities.js packages/Main/test/unit/capabilities.js packages/Main/test/unit/bootstrap.js packages/Main/test/unit/view.js
npm run typecheck
git add -A packages/Main/src/Core/System/Capabilities.js packages/Main/src/Renderer/Shader packages/Main/test/unit
git commit -m "feat(core)!: read GPU capabilities from the WebGPURenderer backend" \
  -m "BREAKING CHANGE: Capabilities.updateCapabilities() now requires an initialized THREE.WebGPURenderer." \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: `c3DEngine` sur `WebGPURenderer`

**Files:**
- Modify: `packages/Main/src/Renderer/c3DEngine.js`
- Modify: `packages/Main/src/Core/Prefab/Globe/SkyController.ts` (setter `realisticLighting`, lignes ~38-54)
- Modify: `packages/Main/src/Core/View.js` (JSDoc du constructeur, ligne ~158 ; JSDoc de `get renderer`, ligne ~276)
- Modify: `webpack.config.mjs` (externals, ligne ~170)
- Modify: `examples/*.html`, `examples/demo/index.html` (importmaps)
- Test: `packages/Main/test/unit/c3dengine.js`

**Interfaces:**
- Consumes: `createRenderer(options)` (Task 1), `Capabilities.updateCapabilities(renderer)` (Task 2).
- Produces (sur `c3DEngine`) :
  - `ready: Promise<void>` : résolue quand le renderer est initialisé **et** que `Capabilities` est à jour ; rejetée si `init()` échoue.
  - `initialized: boolean`
  - `composer: null` et `pointCloudRenderer: null` (remplacés en S6 et S5).
  - `renderView(view)` appelle `renderer.clear()` puis `renderer.render(view.scene, view._camXR ?? view.camera3D)`, puis le rendu des labels.
  - Option `forceWebGL` transmise à `createRenderer`.
  - Le constructeur lève `Error(/WebGPURenderer/)` si le renderer fourni n'a pas `isWebGPURenderer`.

- [ ] **Step 1: Écrire le test qui échoue**

`packages/Main/test/unit/c3dengine.js` :

```js
import assert from 'assert';
import c3DEngine from 'Renderer/c3DEngine';
import Capabilities from 'Core/System/Capabilities';
import Renderer from './bootstrap';

describe('c3DEngine', function () {
    after(function () {
        Capabilities.updateCapabilities(new Renderer());
    });

    it('is ready synchronously with an initialized renderer', async function () {
        const engine = new c3DEngine(new Renderer());
        assert.equal(engine.initialized, true);
        await engine.ready;
        assert.equal(engine.composer, null);
        assert.equal(engine.pointCloudRenderer, null);
    });

    it('waits for renderer.init() before reading capabilities', async function () {
        const renderer = new Renderer();
        renderer.initialized = false;
        let resolveInit;
        renderer.init = () => new Promise((resolve) => { resolveInit = resolve; });
        renderer.context.getParameter = () => 24;

        const engine = new c3DEngine(renderer);
        assert.equal(engine.initialized, false);

        resolveInit(renderer);
        await engine.ready;
        assert.equal(engine.initialized, true);
        assert.equal(Capabilities.getMaxTextureUnitsCount(), 24);
    });

    it('rejects ready when renderer.init() fails', async function () {
        const renderer = new Renderer();
        renderer.initialized = false;
        renderer.init = () => Promise.reject(new Error('no GPU'));

        const engine = new c3DEngine(renderer);
        await assert.rejects(engine.ready, /no GPU/);
        assert.equal(engine.initialized, false);
    });

    it('refuses a renderer that is not a WebGPURenderer', function () {
        const renderer = new Renderer();
        renderer.isWebGPURenderer = false;
        assert.throws(() => new c3DEngine(renderer), /WebGPURenderer/);
    });

    it('renders the scene directly with the renderer', function () {
        const renderer = new Renderer();
        const calls = [];
        renderer.render = (scene, camera) => calls.push([scene, camera]);
        const engine = new c3DEngine(renderer);
        const view = { scene: {}, camera3D: {} };
        engine.renderView(view);
        assert.deepEqual(calls, [[view.scene, view.camera3D]]);
    });
});
```

Note : dans le test « rejects », `WEBGL.isWebGL2Available()` renvoie `false` sous le bootstrap (pas de `window.WebGL2RenderingContext`). `getWebGL2ErrorMessage()` est alors ajouté au `DOMElement` mocké sans erreur (comportement vérifié).

- [ ] **Step 2: Lancer le test pour le voir échouer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/c3dengine.js 2>&1 | tail -15
```

Expected : FAIL (`engine.initialized` undefined, `composer` n'est pas null).

- [ ] **Step 3: Modifier les imports de `c3DEngine.js`**

Remplacer :

```js
import { deprecatedC3DEngineWebGLOptions } from 'Core/Deprecated/Undeprecator';
import { EffectComposer } from 'postprocessing';
import PointCloudRenderer from 'Renderer/PointCloudRenderer';
```

par :

```js
import { deprecatedC3DEngineWebGLOptions } from 'Core/Deprecated/Undeprecator';
import { createRenderer } from 'Renderer/RendererFactory';
```

- [ ] **Step 4: Remplacer la cible de rendu plein écran**

Remplacer :

```js
        this.fullSizeRenderTarget = new THREE.WebGLRenderTarget(this.width, this.height);
```

par :

```js
        this.fullSizeRenderTarget = new THREE.RenderTarget(this.width, this.height);
```

- [ ] **Step 5: Rendre `onWindowResize` tolérant à l'absence de composer**

Remplacer :

```js
            this.pointCloudRenderer.setSize(this.width, this.height);
            this.composer.setSize(this.width, this.height);
        }.bind(this);
```

par :

```js
            this.pointCloudRenderer?.setSize(this.width, this.height);
            this.composer?.setSize(this.width, this.height);
        }.bind(this);
```

- [ ] **Step 6: Créer le renderer via la fabrique et refuser les renderers non WebGPU**

Remplacer :

```js
            this.renderer = renderer || new THREE.WebGLRenderer({
                canvas: document.createElement('canvas'),
                antialias: options.antialias,
                alpha: options.alpha,
                logarithmicDepthBuffer: options.logarithmicDepthBuffer,
            });
```

par :

```js
            this.renderer = renderer || createRenderer({
                antialias: options.antialias,
                alpha: options.alpha,
                logarithmicDepthBuffer: options.logarithmicDepthBuffer,
                forceWebGL: options.forceWebGL,
            });
            if (!this.renderer.isWebGPURenderer) {
                throw new Error('iTowns requires a THREE.WebGPURenderer (import it from "three/webgpu").');
            }
```

- [ ] **Step 7: Détacher le rendu des nuages de points et simplifier `renderView`**

Remplacer tout le bloc qui va de `this.pointCloudRenderer = new PointCloudRenderer(...)` jusqu'à la fin de `this.renderView = function _(view) { ... }.bind(this);` par :

```js
        // TODO(webgpu): point cloud post-processing (EDL, HQ splats) and the
        // effect composer are reinstated with TSL passes.
        this.pointCloudRenderer = null;
        this.composer = null;

        this.renderView = function _(view) {
            this.renderer.clear();
            this.renderer.render(view.scene, view._camXR ?? view.camera3D);
            if (view.tileLayer) {
                this.label2dRenderer.render(view.tileLayer.object3d, view.camera3D);
            }
        }.bind(this);
```

- [ ] **Step 8: Initialisation asynchrone**

Supprimer la ligne :

```js
        Capabilities.updateCapabilities(this.renderer);
```

Dans le bloc `if (!renderer) { ... }`, supprimer les deux lignes :

```js
            // need to set pointCloudRenderer size
            this.pointCloudRenderer.setSize(viewerDiv.clientWidth, viewerDiv.clientHeight);
```

Remplacer la fin du constructeur :

```js
        // Use floating-point render buffer, as radiance/luminance will be stored here.
        /** @type {EffectComposer} */
        this.composer = new EffectComposer(this.renderer, {
            frameBufferType: THREE.HalfFloatType,
        });
    }
```

par :

```js
        /** @type {boolean} */
        this.initialized = false;
        const onInitialized = () => {
            Capabilities.updateCapabilities(this.renderer);
            this.initialized = true;
        };
        if (this.renderer.initialized) {
            onInitialized();
            /** @type {Promise<void>} */
            this.ready = Promise.resolve();
        } else {
            this.ready = this.renderer.init().then(onInitialized, (error) => {
                if (!WEBGL.isWebGL2Available()) {
                    viewerDiv.appendChild(WEBGL.getWebGL2ErrorMessage());
                }
                throw error;
            });
        }
    }
```

- [ ] **Step 9: `dispose` et JSDoc**

Dans `dispose()`, remplacer `this.composer.dispose();` par `this.composer?.dispose();`.

Remplacer la JSDoc de `getRenderer()` :

```js
    /**
     * return renderer THREE.js
     * @returns {THREE.WebGLRenderer}
     */
```

par :

```js
    /**
     * @returns {import('three/webgpu').WebGPURenderer} the renderer of this engine
     */
```

Ajouter au-dessus de `class c3DEngine {` :

```js
/**
 * Owns the THREE.WebGPURenderer of a view. The renderer uses the WebGPU backend
 * when available and falls back to WebGL 2 otherwise.
 *
 * Options (used only when no renderer instance is given):
 * - `antialias` (default `true`), `alpha` (default `true`),
 *   `logarithmicDepthBuffer` (default `true`);
 * - `forceWebGL` (default `false`): use the WebGL 2 backend even if WebGPU is available.
 *
 * Rendering must wait for {@link c3DEngine#ready}.
 */
```

`renderViewToBuffer` reste inchangé : son passage en lecture asynchrone fait partie de S4.

- [ ] **Step 10: Lancer le test c3DEngine**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/c3dengine.js 2>&1 | tail -10
```

Expected : `5 passing`.

- [ ] **Step 11: Repli du ciel réaliste**

Dans `packages/Main/src/Core/Prefab/Globe/SkyController.ts`, remplacer le début du setter :

```ts
    set realisticLighting(value: boolean) {
        if (this._activeSky && this._realisticLighting === value) { return; }
        this._realisticLighting = value;
```

par :

```ts
    set realisticLighting(value: boolean) {
        const available = Boolean(this._view.mainLoop.gfxEngine.composer);
        if (value && !available) {
            console.warn('Realistic lighting is not available yet with the WebGPU renderer; using the simple sky.');
        }
        const realistic = value && available;
        if (this._activeSky && this._realisticLighting === realistic) { return; }
        this._realisticLighting = realistic;
```

Dans la suite du setter, remplacer `this._activeSky = value ? this.realisticSky : this.simpleSky;` par `this._activeSky = realistic ? this.realisticSky : this.simpleSky;`.

- [ ] **Step 12: JSDoc de `View`**

Dans `packages/Main/src/Core/View.js`, remplacer :

```js
     * @param {WebGLRenderer | object} [options.renderer] - {@link WebGLRenderer} instance to use, otherwise
     * a default one will be constructed. In this case, if options.renderer is an object, it will be used to
     * configure the renderer (see {@link c3DEngine}.  If not present, a new &lt;canvas> will be created and
     * added to viewerDiv (mutually exclusive with mainLoop)
```

par :

```js
     * @param {WebGPURenderer | object} [options.renderer] - THREE.WebGPURenderer instance (from `three/webgpu`)
     * to use, otherwise a default one will be constructed. In this case, if options.renderer is an object, it
     * will be used to configure the renderer (`antialias`, `alpha`, `logarithmicDepthBuffer`, and `forceWebGL`
     * to use the WebGL 2 backend even if WebGPU is available; see {@link c3DEngine}). If not present, a new
     * &lt;canvas> will be created and added to viewerDiv (mutually exclusive with mainLoop)
```

et, dans la JSDoc de `get renderer()` :

```js
     * @returns {THREE.WebGLRenderer} the WebGLRenderer used to render this view.
```

par :

```js
     * @returns {WebGPURenderer} the WebGPURenderer used to render this view.
```

- [ ] **Step 13: Externals webpack**

Dans `webpack.config.mjs`, remplacer :

```js
                if (request === 'three' && !excludesToExternals.find(p => context.includes(p))) {
                    return callback(null, 'three');
                }
```

par :

```js
                if (['three', 'three/webgpu', 'three/tsl'].includes(request)
                    && !excludesToExternals.find(p => context.includes(p))) {
                    return callback(null, request);
                }
```

- [ ] **Step 14: Importmaps des exemples**

```bash
cd /Users/kevinetourneau/Git/itowns
node -e '
const fs = require("fs");
const files = fs.readdirSync("examples").filter(f => f.endsWith(".html")).map(f => `examples/${f}`).concat("examples/demo/index.html");
const re = /^(\s*)"three": "(https:\/\/unpkg\.com\/three@[\d.]+)\/build\/three\.module\.js"(,?)$/m;
let n = 0;
for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    if (!re.test(src) || src.includes("\"three/webgpu\"")) continue;
    fs.writeFileSync(f, src.replace(re, (m, ind, base, comma) =>
        `${ind}"three": "${base}/build/three.module.js",\n${ind}"three/webgpu": "${base}/build/three.webgpu.js",\n${ind}"three/tsl": "${base}/build/three.tsl.js"${comma}`));
    n++;
}
console.log(`updated ${n} files`);
'
grep -L '"three/webgpu"' examples/*.html examples/demo/index.html
```

Expected : `updated 72 files` (71 exemples + `demo/index.html`). Le `grep -L` ne liste que le seul exemple sans importmap three (vérifier qu'il n'importe pas `three`).

- [ ] **Step 15: Suite unitaire, build, lint, typecheck**

```bash
cd /Users/kevinetourneau/Git/itowns/packages/Main && npm run test-unit 2>&1 | tail -5
cd /Users/kevinetourneau/Git/itowns && npm run build 2>&1 | tail -5
grep -c "three/webgpu" dist/itowns.js
npx eslint packages/Main/src/Renderer/c3DEngine.js packages/Main/src/Core/Prefab/Globe/SkyController.ts packages/Main/src/Core/View.js packages/Main/test/unit/c3dengine.js webpack.config.mjs
npm run typecheck
```

Expected : `0 failing` ; build OK ; `grep -c` ≥ 1 (import externe conservé, pas de copie de three dans le bundle) ; eslint et typecheck propres. Le test `globeview.js` crée une `GlobeView` avec `realisticLighting: true` : il passe grâce au repli du Step 11, avec un `console.warn` attendu.

- [ ] **Step 16: Commit**

```bash
git add -A packages/Main/src packages/Main/test/unit webpack.config.mjs examples
git commit -m "feat(renderer)!: render views with THREE.WebGPURenderer" \
  -m "c3DEngine creates a WebGPURenderer (WebGPU backend, WebGL 2 fallback) and exposes a ready promise. The pmndrs effect composer and point cloud post-processing are detached until their TSL replacements land." \
  -m "BREAKING CHANGE: options.renderer must be a THREE.WebGPURenderer from three/webgpu; applications must map three/webgpu and three/tsl in their import maps or bundler." \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: `MainLoop` attend l'initialisation du renderer

**Files:**
- Modify: `packages/Main/src/Core/MainLoop.ts` (`scheduleViewUpdate`, lignes ~123-141)
- Test: `packages/Main/test/unit/mainloop.js`

**Interfaces:**
- Consumes: `gfxEngine.ready: Promise<void>`, `gfxEngine.initialized: boolean` (Task 3).
- Produces : aucun `requestAnimationFrame` n'est demandé avant `ready`. Si `ready` est rejetée, aucune frame n'est demandée, et l'erreur reste visible via `c3DEngine.ready`.

- [ ] **Step 1: Écrire le test qui échoue**

`packages/Main/test/unit/mainloop.js` :

```js
import assert from 'assert';
import MainLoop from 'Core/MainLoop';

function makeEngine({ initialized }) {
    let resolveReady;
    const ready = new Promise((resolve) => { resolveReady = resolve; });
    return {
        engine: { renderer: { xr: { isPresenting: false } }, initialized, ready },
        resolveReady,
    };
}

describe('MainLoop', function () {
    const originalRaf = global.requestAnimationFrame;
    let rafCalls;

    beforeEach(function () {
        rafCalls = 0;
        global.requestAnimationFrame = () => { rafCalls++; };
    });

    afterEach(function () {
        global.requestAnimationFrame = originalRaf;
    });

    it('requests a frame immediately when the engine is initialized', function () {
        const { engine } = makeEngine({ initialized: true });
        new MainLoop({}, engine).scheduleViewUpdate({}, true);
        assert.equal(rafCalls, 1);
    });

    it('waits for engine.ready before requesting the first frame', async function () {
        const { engine, resolveReady } = makeEngine({ initialized: false });
        const mainLoop = new MainLoop({}, engine);
        mainLoop.scheduleViewUpdate({}, true);
        mainLoop.scheduleViewUpdate({}, true);
        assert.equal(rafCalls, 0);

        resolveReady();
        await engine.ready;
        await Promise.resolve();
        assert.equal(rafCalls, 1);
    });
});
```

- [ ] **Step 2: Lancer le test pour le voir échouer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/mainloop.js 2>&1 | tail -10
```

Expected : FAIL sur le second test (`1 !== 0`).

- [ ] **Step 3: Implémenter**

Dans `packages/Main/src/Core/MainLoop.ts`, remplacer :

```ts
            if (!this.gfxEngine.renderer.xr.isPresenting) {
                requestAnimationFrame((timestamp) => { this.step(view, timestamp); });
            }
```

par :

```ts
            if (!this.gfxEngine.renderer.xr.isPresenting) {
                const requestStep = () => {
                    requestAnimationFrame((timestamp) => { this.step(view, timestamp); });
                };
                if (this.gfxEngine.initialized) {
                    requestStep();
                } else {
                    // Rejection is reported through c3DEngine#ready.
                    this.gfxEngine.ready.then(requestStep, () => {});
                }
            }
```

- [ ] **Step 4: Tests, lint, typecheck**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/mainloop.js 2>&1 | tail -6
npm run test-unit 2>&1 | tail -5
cd /Users/kevinetourneau/Git/itowns
npx eslint packages/Main/src/Core/MainLoop.ts packages/Main/test/unit/mainloop.js
npm run typecheck
```

Expected : `2 passing`, suite complète `0 failing`, lint et typecheck propres. Si le typecheck signale que `ready` ou `initialized` n'existent pas sur `c3DEngine` (inférence JS), vérifier que les JSDoc `@type` du Step 8 de la Task 3 sont bien placés avant la **première** affectation de chaque propriété.

- [ ] **Step 5: Commit**

```bash
git add packages/Main/src/Core/MainLoop.ts packages/Main/test/unit/mainloop.js
git commit -m "fix(core): wait for renderer initialization before scheduling frames" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: `HorizonGradient` en TSL

**Files:**
- Rewrite: `packages/Main/src/Core/Prefab/Globe/HorizonGradient.ts`
- Delete: `packages/Main/src/Core/Prefab/Globe/Shaders/HorizonGradientVS.glsl`, `packages/Main/src/Core/Prefab/Globe/Shaders/HorizonGradientFS.glsl`
- Test: `packages/Main/test/unit/horizongradient.js`

**Interfaces:**
- Consumes: rien de nouveau (`SimpleSky` n'utilise que `new HorizonGradient(scene)`, `update(view, spread)`, `visible` et `mesh.visible`).
- Produces :
  - `mesh: THREE.Mesh<THREE.PlaneGeometry, MeshBasicNodeMaterial>`
  - `readonly uniforms: { fogColor: UniformNode<Color>; sinHorizon: UniformNode<number>; bandHalfWidth: UniformNode<number>; geodeticUp: UniformNode<Vector3> }`

**Règles de traduction appliquées** (spec section 4.2) :
- `gl_Position = vec4(position.xy, 0, 1)` devient `vertexNode = vec4(positionGeometry.xy, 0, 1)`.
- `transpose(mat3(viewMatrix)) * (uProjectionMatrixInverse * clip).xyz` devient `transformDirection(cameraProjectionMatrixInverse.mul(clip).xyz, cameraWorldMatrix)`. La rotation de la matrice monde de la caméra est la transposée de celle de `viewMatrix`. La normalisation faite par `transformDirection` ne change pas le résultat, qui est re-normalisé ensuite. L'uniform `uProjectionMatrixInverse` et le `onBeforeRender` disparaissent.
- `gl_FragDepth = 1.0` devient `depthNode = float(1)`.
- `if (alpha < 1e-3) discard;` devient `alphaTest = 1e-3`.
- `linearToSRGB` manuel : supprimé, car `WebGPURenderer` convertit la sortie vers `outputColorSpace`.
- `groundColor` : uniform jamais lu par le shader, supprimé.

- [ ] **Step 1: Écrire le test qui échoue**

`packages/Main/test/unit/horizongradient.js` :

```js
import assert from 'assert';
import * as THREE from 'three';
import { ellipsoidSizes } from '@itowns/geographic';
import HorizonGradient from 'Core/Prefab/Globe/HorizonGradient';

describe('HorizonGradient', function () {
    it('uses a node material drawn last at the far plane', function () {
        const scene = new THREE.Scene();
        const gradient = new HorizonGradient(scene);
        assert.ok(gradient.mesh.material.isNodeMaterial);
        assert.ok(gradient.mesh.material.depthNode);
        assert.equal(gradient.mesh.renderOrder, 999);
        assert.equal(gradient.mesh.frustumCulled, false);
        assert.ok(scene.children.includes(gradient.mesh));
    });

    it('updates the TSL uniforms from the camera and the fog', function () {
        const gradient = new HorizonGradient(new THREE.Scene());
        const altitude = 1000;
        const a = ellipsoidSizes.x;
        const view = {
            scene: { fog: new THREE.Fog(0x336699, 1, 1000) },
            camera3D: { position: new THREE.Vector3(a + altitude, 0, 0) },
        };

        gradient.update(view, 0.5);

        const { fogColor, sinHorizon, bandHalfWidth, geodeticUp } = gradient.uniforms;
        assert.ok(fogColor.value.equals(new THREE.Color(0x336699)));
        assert.ok(geodeticUp.value.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-12);
        const expected = -Math.sqrt(altitude * (2 * a + altitude)) / (a + altitude);
        assert.ok(Math.abs(sinHorizon.value - expected) < 1e-9);
        assert.equal(bandHalfWidth.value, 0.04);
    });

    it('does not update when hidden', function () {
        const gradient = new HorizonGradient(new THREE.Scene());
        gradient.visible = false;
        gradient.update({
            scene: { fog: new THREE.Fog(0xffffff, 1, 10) },
            camera3D: { position: new THREE.Vector3(ellipsoidSizes.x * 2, 0, 0) },
        }, 1);
        assert.equal(gradient.uniforms.sinHorizon.value, 0);
    });
});
```

- [ ] **Step 2: Lancer le test pour le voir échouer**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/horizongradient.js 2>&1 | tail -10
```

Expected : FAIL (`isNodeMaterial` undefined, `uniforms` undefined).

- [ ] **Step 3: Réécrire `HorizonGradient.ts`**

Remplacer tout le contenu de `packages/Main/src/Core/Prefab/Globe/HorizonGradient.ts` par :

```ts
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
    cameraProjectionMatrixInverse,
    cameraWorldMatrix,
    dot,
    exp,
    float,
    max,
    normalize,
    positionGeometry,
    select,
    transformDirection,
    uniform,
    varying,
    vec4,
} from 'three/tsl';
import { ellipsoidSizes } from '@itowns/geographic';
import GlobeView from 'Core/Prefab/GlobeView';

const geodeticUp = new THREE.Vector3();

/**
 * Screen-space atmospheric horizon band rendered as a full-screen quad.
 *
 * This helper draws a soft gradient near the geometric horizon to visually
 * blend ground fog into the sky.
 *
 * Notes:
 * - Based on `ellipsoidSizes`.
 * - It relies on scene fog color (`view.scene.fog`).
 * - It is rendered late (`renderOrder = 999`) as a transparent pass.
 */
class HorizonGradient {
    mesh: THREE.Mesh<THREE.PlaneGeometry, MeshBasicNodeMaterial>;

    readonly uniforms = {
        fogColor: uniform(new THREE.Color()),
        sinHorizon: uniform(0),
        bandHalfWidth: uniform(0.04),
        geodeticUp: uniform(new THREE.Vector3()),
    };

    constructor(scene: THREE.Scene) {
        const { fogColor, sinHorizon, bandHalfWidth, geodeticUp: up } = this.uniforms;

        const clipPosition = vec4(positionGeometry.xy, 0, 1);
        const worldDirection = varying(
            transformDirection(cameraProjectionMatrixInverse.mul(clipPosition).xyz, cameraWorldMatrix),
        );
        // Elevation of the ray relative to the geodetic up
        const sinElevation = dot(normalize(worldDirection), up);
        // Gaussian fade above the horizon, constant fog below
        const t = sinElevation.sub(sinHorizon).div(max(bandHalfWidth, 1e-4));
        const alpha = select(t.lessThanEqual(0), float(1), exp(t.mul(t).mul(-0.5)));

        const material = new MeshBasicNodeMaterial({
            depthTest: true,
            depthWrite: true,
            transparent: true,
            blending: THREE.NormalBlending,
            fog: false,
        });
        material.vertexNode = clipPosition;
        material.colorNode = fogColor;
        material.opacityNode = alpha;
        material.alphaTest = 1e-3;
        material.depthNode = float(1);

        this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 999;

        scene.add(this.mesh);
    }

    /*
     * Updates shader uniforms from the current globe camera and fog state.
     */
    update(view: GlobeView, fogSpreadValue: number) {
        if (!this.mesh) { return; }

        const fog = view.scene.fog as THREE.Fog | null;
        if (!fog || !this.mesh.visible) { return; }

        const uniforms = this.uniforms;
        uniforms.fogColor.value.copy(fog.color);

        // Geodetic surface normal: (x/a², y/a², z/b²) normalized
        const pos = view.camera3D.position;
        const a = ellipsoidSizes.x;
        const b = ellipsoidSizes.z;
        const a2 = a * a;
        const b2 = b * b;
        geodeticUp.set(pos.x / a2, pos.y / a2, pos.z / b2).normalize();

        // Geodetic altitude: distance from camera to ellipsoid along the normal
        const nx = geodeticUp.x;
        const ny = geodeticUp.y;
        const nz = geodeticUp.z;
        const surfaceR = 1.0 / Math.sqrt((nx * nx + ny * ny) / a2 + (nz * nz) / b2);
        const hGeo = Math.max(0, pos.dot(geodeticUp) - surfaceR);

        // Depression angle from horizontal to the geometric horizon
        uniforms.sinHorizon.value = -Math.sqrt(hGeo * (2 * surfaceR + hGeo)) / (surfaceR + hGeo);

        // Band width scales with fog spread
        // Scaling value was determined experimentally
        uniforms.bandHalfWidth.value = fogSpreadValue * 0.08;

        uniforms.geodeticUp.value.copy(geodeticUp);
    }

    get visible() {
        return this.mesh.visible;
    }

    set visible(visible: boolean) {
        this.mesh.visible = visible;
    }
}

export default HorizonGradient;
```

- [ ] **Step 4: Supprimer les shaders GLSL**

```bash
cd /Users/kevinetourneau/Git/itowns
git rm packages/Main/src/Core/Prefab/Globe/Shaders/HorizonGradientVS.glsl packages/Main/src/Core/Prefab/Globe/Shaders/HorizonGradientFS.glsl
grep -rn "HorizonGradient.*glsl" packages/*/src || echo "no reference left"
```

Expected : `no reference left`. Si `Shaders/` est désormais vide, git le retire automatiquement.

- [ ] **Step 5: Tests, lint, typecheck**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/horizongradient.js 2>&1 | tail -6
npm run test-unit 2>&1 | tail -5
cd /Users/kevinetourneau/Git/itowns
npx eslint packages/Main/src/Core/Prefab/Globe/HorizonGradient.ts packages/Main/test/unit/horizongradient.js
npm run typecheck
```

Expected : `3 passing`, suite complète `0 failing`, lint et typecheck propres. Si `@types/three` rejette `material.colorNode = fogColor` (type `UniformNode<Color>`), utiliser `vec3(fogColor)` (importé depuis `three/tsl`).

- [ ] **Step 6: Commit**

```bash
git add -A packages/Main/src/Core/Prefab/Globe packages/Main/test/unit/horizongradient.js
git commit -m "refactor(globe): port HorizonGradient to TSL" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Test fonctionnel des deux backends

**Files:**
- Modify: `test/hooks_functional.js` (`loadExample`, ligne ~120)
- Create: `test/functional/pages/webgpu_smoke.html`
- Create: `test/functional/webgpu_backend.js`

**Interfaces:**
- Consumes: `view.renderer.backend`, `view.mainLoop.gfxEngine.initialized` (Task 3), `MAIN_LOOP_EVENTS.AFTER_RENDER`.
- Produces: `loadExample(url, screenshotName, { forceWebGL = false } = {})`. Avec `forceWebGL`, `navigator.gpu` est masqué avant le chargement de la page. Le serveur statique des tests ignore les paramètres d'URL, d'où ce mécanisme plutôt qu'un `?forceWebGL`.

La page de fumée utilise une `View` **sans couche**, car `GlobeView` et les couches dépendent encore de `LayeredMaterial` en GLSL jusqu'à S3.

- [ ] **Step 1: Ajouter l'option `forceWebGL` à `loadExample`**

Dans `test/hooks_functional.js`, remplacer :

```js
const loadExample = async (url, screenshotName) => {
    url = `http://localhost:${itownsPort}/${url}`;

    global.page.close();
    global.page = await browser.newPage();
```

par :

```js
const loadExample = async (url, screenshotName, { forceWebGL = false } = {}) => {
    url = `http://localhost:${itownsPort}/${url}`;

    global.page.close();
    global.page = await browser.newPage();

    if (forceWebGL) {
        // Without navigator.gpu, WebGPURenderer falls back to its WebGL 2 backend.
        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true });
        });
    }
```

- [ ] **Step 2: Créer la page de fumée**

`test/functional/pages/webgpu_smoke.html` :

```html
<!DOCTYPE html>
<html>
    <head>
        <title>WebGPU smoke test</title>
        <meta charset="UTF-8">
        <style>html, body, #viewerDiv { margin: 0; width: 100%; height: 100%; }</style>
        <script type="importmap">
        {
            "imports": {
                "itowns": "../../../dist/itowns.js",
                "three": "https://unpkg.com/three@0.182.0/build/three.module.js",
                "three/webgpu": "https://unpkg.com/three@0.182.0/build/three.webgpu.js",
                "three/tsl": "https://unpkg.com/three@0.182.0/build/three.tsl.js",
                "three/addons/": "https://unpkg.com/three@0.182.0/examples/jsm/"
            }
        }
        </script>
    </head>
    <body>
        <div id="viewerDiv"></div>
        <script type="module">
            import * as itowns from 'itowns';
            import * as THREE from 'three';
            import { MeshBasicNodeMaterial } from 'three/webgpu';

            window.itowns = itowns;
            const viewerDiv = document.getElementById('viewerDiv');
            const view = new itowns.View('EPSG:4978', viewerDiv);
            const cube = new THREE.Mesh(
                new THREE.BoxGeometry(1, 1, 1),
                new MeshBasicNodeMaterial({ color: 0xff0000 }),
            );
            view.scene.add(cube);
            cube.updateMatrixWorld();
            view.camera3D.position.set(0, 0, 5);
            view.camera3D.lookAt(0, 0, 0);
            view.camera3D.updateMatrixWorld();
            window.view = view;
            view.notifyChange(view.camera3D);
        </script>
    </body>
</html>
```

- [ ] **Step 3: Écrire le test fonctionnel**

`test/functional/webgpu_backend.js` :

```js
import assert from 'assert';

const URL = 'test/functional/pages/webgpu_smoke.html';

const backendInfo = () => page.evaluate(() => ({
    initialized: view.mainLoop.gfxEngine.initialized,
    webgpu: view.renderer.backend.isWebGPUBackend === true,
    webgl: view.renderer.backend.isWebGLBackend === true,
}));

describe('webgpu_backend', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders with the WebGL 2 backend when WebGPU is unavailable', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        const info = await backendInfo();
        assert.deepEqual(info, { initialized: true, webgpu: false, webgl: true });
    });

    it('renders with the WebGPU backend when available', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        const info = await backendInfo();
        assert.deepEqual(info, { initialized: true, webgpu: true, webgl: false });
    });
});
```

Note : le second `it` est une `function` (pas une flèche) pour pouvoir appeler `this.skip()`. Le titre est donc capturé au niveau du `describe`.

- [ ] **Step 4: Construire et exécuter**

```bash
cd /Users/kevinetourneau/Git/itowns
npm run build 2>&1 | tail -3
npx mocha -t 200000 --require test/hooks_functional.js test/functional/webgpu_backend.js
```

Expected : le test WebGL 2 passe. Le test WebGPU passe, ou apparaît `pending` (skipped) si Chrome headless n'expose pas d'adaptateur WebGPU (à confronter au verdict du spike E de S0). `loadExample` échoue s'il y a une `pageerror` : en cas d'échec, lire le message (avec `DEBUG=1` pour un navigateur visible) et corriger la cause dans `c3DEngine` ou `MainLoop`, pas dans le test.

- [ ] **Step 5: Vérification visuelle manuelle (poste avec GPU)**

```bash
SCREENSHOT_FOLDER=/tmp/itowns-s1 DEBUG=1 npx mocha -t 200000 --require test/hooks_functional.js test/functional/webgpu_backend.js
```

Expected : deux captures dans `/tmp/itowns-s1/` montrant un carré rouge sur fond `#030508` (couleur de fond de `c3DEngine`).

- [ ] **Step 6: Lint et commit**

```bash
npx eslint test/hooks_functional.js test/functional/webgpu_backend.js
git add test/hooks_functional.js test/functional/pages/webgpu_smoke.html test/functional/webgpu_backend.js
git commit -m "test: add WebGPU and WebGL 2 backend smoke test" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 7: Vérification finale de S1

- [ ] **Step 1: Suite unitaire de tous les packages**

```bash
cd /Users/kevinetourneau/Git/itowns && npm run test-unit 2>&1 | grep -E "passing|failing|pending"
```

Expected : `0 failing` dans chaque package.

- [ ] **Step 2: Lint et typecheck globaux**

```bash
npm run lint 2>&1 | tail -5
npm run typecheck
```

Expected : aucune erreur.

- [ ] **Step 3: Vérifier qu'aucune trace de `WebGLRenderer` ne reste dans le cœur du rendu**

```bash
grep -rn "WebGLRenderer\b" packages/Main/src/Renderer/c3DEngine.js packages/Main/src/Core/System/Capabilities.js packages/Main/src/Core/MainLoop.ts || echo "clean"
```

Expected : `clean`. Les autres occurrences (`PointCloudRenderer`, `WebGLComposer`, `RealisticSky`, `WebXR`…) relèvent de S2 à S7.

- [ ] **Step 4: Bilan**

Lister dans la description de la PR interne (`feat/webgpu`) les régressions connues (cf. Global Constraints), qui seront levées par S2 à S7.
