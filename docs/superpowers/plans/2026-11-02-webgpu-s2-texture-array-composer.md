# WebGPU S2 — Composition raster `TextureArrayComposer` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les textures raster (couleur et élévation) d'une tuile sont composées dans une texture array avec `WebGPURenderer`, sur les deux backends, sans aucun appel GL direct.

**Architecture:** `Renderer/WebGLComposer.ts` (GLSL `ShaderMaterial` + `WebGLArrayRenderTarget` + `gl.viewport`) est remplacé par `Renderer/TextureArrayComposer.ts`. Il crée un `RenderTarget` (cœur three) de profondeur `count`, force `texture.isArrayTexture = true` (sinon un array d'une couche devient une texture 2D), puis rend chaque texture source dans sa couche avec `renderer.setRenderTarget(rt, layer)` et un `QuadMesh` dont le `fragmentNode` TSL est `texture(source)`. Comme on rend dans un render target, three n'applique ni conversion d'espace couleur ni tone mapping, et itowns ne définit aucun `colorSpace` : la copie est brute, comme l'ancien shader. Le backend WebGL de three restaure framebuffer et viewport après un rendu imbriqué, ce qui supprime le `gl.viewport` manuel. La composition reste déclenchée par `TileMesh.onBeforeRender` (rendu imbriqué, supporté par `Renderer._renderScene` qui sauvegarde et restaure son contexte).

**Tech Stack:** three r182 (`three/webgpu` : `QuadMesh`, `NodeMaterial`, `WebGPURenderer` ; `three/tsl` : `texture`), TypeScript, mocha + babel (unit), puppeteer (functional).

**Spec:** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (§4.3-3, §5 — S2 —) ; constats S0 : `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md`.

## Global Constraints

- Branche `feat/webgpu` (worktree `.worktrees/webgpu`). Ne pas merger dans `master` avant la fin de S8.
- three `^0.182.0`. Classes du cœur (`RenderTarget`, `Texture`, `NoBlending`…) depuis `'three'`, renderer/NodeMaterials/`QuadMesh` depuis `'three/webgpu'`, nœuds TSL depuis `'three/tsl'`.
- `GPUShaderStageShim` doit rester le premier import de `Main.js`, `RendererFactory.ts` et `test/unit/bootstrap.js`.
- Tests unitaires verts après **chaque** commit : `cd packages/Main && npm run test-unit` (base : 593 passing, 3 pending).
- Régressions attendues jusqu'à S7 : `LayeredMaterial` est encore un `ShaderMaterial` GLSL, donc les tuiles ne s'affichent pas sous `WebGPURenderer` avant S3. La validation visuelle « une tuile avec plusieurs couches » de S2 se fait donc par le test fonctionnel du composeur (Task 3), qui échantillonne l'array en TSL comme le fera S3.
- Les couches ignorées (entrée non-`Texture`) consomment quand même leur index de couche : `LayeredMaterial` calcule `offsetScales` et `textureOffset` avec ce même comptage.
- Pas de commentaire superflu. ESLint (`npx eslint <fichiers>`) et `npm run typecheck` (racine) propres.
- Commits conventionnels, pied `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`, `git commit --no-verify`, `git add` de chemins explicites.

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Renderer/TextureArrayComposer.ts` | Create | Composer des textures 2D dans les couches d'un `RenderTarget` array via `WebGPURenderer` |
| `packages/Main/test/unit/texturearraycomposer.js` | Create | Tests unitaires du composeur (renderer espion) |
| `packages/Main/src/Renderer/WebGLComposer.ts` | Delete | Remplacé |
| `packages/Main/src/Renderer/LayeredMaterial.ts` | Modify | Utiliser `composeTextureArray`, typer le renderer `WebGPURenderer` |
| `packages/Main/src/Renderer/RenderTargetCache.ts` | Modify | Typer `RenderTarget` au lieu de `WebGLArrayRenderTarget` |
| `packages/Main/src/Core/TileMesh.ts` | Modify | Typer `onBeforeRender(renderer: WebGPURenderer)` |
| `packages/Main/test/unit/bootstrap.js` | Modify | Mock `Renderer` : `getActiveCubeFace`, `getActiveMipmapLevel` |
| `packages/Main/src/Main.js` | Modify | Exporter `composeTextureArray` (utilisé par la page de test fonctionnel) |
| `test/functional/pages/texture_array_composer.html` | Create | Page qui compose puis relit les couches sur le GPU |
| `test/functional/texture_array_composer.js` | Create | Test fonctionnel WebGL2 (+ WebGPU si `WEBGPU=1`) |

---

### Task 1: `TextureArrayComposer`

**Files:**
- Create: `packages/Main/src/Renderer/TextureArrayComposer.ts`
- Create: `packages/Main/test/unit/texturearraycomposer.js`

**Interfaces:**
- Consumes: `RasterTile` (`packages/Main/src/Renderer/RasterTile.ts`, champ `textures: THREE.Texture[]`).
- Produces: `export function composeTextureArray(width: number, height: number, count: number, tiles: { textures: Texture[] }[], max: number, renderer: WebGPURenderer): RenderTarget | null` — même sémantique que l'ancien `makeDataArrayRenderTarget` : `null` si `count === 0` ; sinon un `RenderTarget` de profondeur `count`, `texture.isArrayTexture === true`, paramètres d'échantillonnage copiés depuis la première texture valide ; état du renderer (render target, couche active, niveau de mip, `xr.enabled`) restauré.

- [ ] **Step 1: Write the failing test**

`packages/Main/test/unit/texturearraycomposer.js` :

```js
import assert from 'assert';
import * as THREE from 'three';
import { composeTextureArray } from 'Renderer/TextureArrayComposer';

function spyRenderer() {
    const previous = new THREE.RenderTarget(1, 1);
    const calls = [];
    return {
        previous,
        calls,
        xr: { enabled: true },
        getRenderTarget: () => previous,
        getActiveCubeFace: () => 2,
        getActiveMipmapLevel: () => 1,
        setRenderTarget(rt, layer = 0, mip = 0) { calls.push(['target', rt, layer, mip, this.xr.enabled]); },
        render() { calls.push(['render']); },
    };
}

function texture(params = {}) {
    return Object.assign(new THREE.Texture(), params);
}

describe('TextureArrayComposer', function () {
    it('returns null when there is no texture', function () {
        assert.equal(composeTextureArray(4, 4, 0, [], 16, spyRenderer()), null);
    });

    it('renders each texture into its own layer and restores the renderer', function () {
        const renderer = spyRenderer();
        const rt = composeTextureArray(4, 4, 3, [{ textures: [texture(), texture()] }, { textures: [texture()] }], 16, renderer);
        const targets = renderer.calls.filter(c => c[0] === 'target');
        assert.deepEqual(targets.slice(0, 3).map(c => [c[1], c[2]]), [[rt, 0], [rt, 1], [rt, 2]]);
        assert.equal(renderer.calls.filter(c => c[0] === 'render').length, 3);
        assert.deepEqual(targets[3].slice(1, 4), [renderer.previous, 2, 1]);
        assert.equal(rt.depth, 3);
        assert.equal(rt.texture.image.depth, 3);
    });

    it('keeps the layer index of skipped entries', function () {
        const renderer = spyRenderer();
        const rt = composeTextureArray(4, 4, 3, [{ textures: [texture(), {}, texture()] }], 16, renderer);
        const layers = renderer.calls.filter(c => c[0] === 'target' && c[1] === rt).map(c => c[2]);
        assert.deepEqual(layers, [0, 2]);
    });

    it('stops at max layers', function () {
        const renderer = spyRenderer();
        composeTextureArray(4, 4, 2, [{ textures: [texture(), texture(), texture()] }], 2, renderer);
        assert.equal(renderer.calls.filter(c => c[0] === 'render').length, 2);
    });

    it('produces an array texture even with a single layer', function () {
        const rt = composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, spyRenderer());
        assert.equal(rt.texture.isArrayTexture, true);
        assert.equal(rt.depthBuffer, false);
    });

    it('copies sampling parameters from the first texture', function () {
        const first = texture({
            magFilter: THREE.NearestFilter,
            minFilter: THREE.NearestFilter,
            wrapS: THREE.RepeatWrapping,
            wrapT: THREE.MirroredRepeatWrapping,
            format: THREE.RedFormat,
            type: THREE.FloatType,
            anisotropy: 16,
            premultiplyAlpha: true,
        });
        const rt = composeTextureArray(4, 4, 2, [{ textures: [first, texture()] }], 16, spyRenderer());
        for (const key of ['magFilter', 'minFilter', 'wrapS', 'wrapT', 'format', 'type', 'anisotropy', 'premultiplyAlpha']) {
            assert.equal(rt.texture[key], first[key], key);
        }
    });

    it('disables XR while composing and restores it', function () {
        const renderer = spyRenderer();
        composeTextureArray(4, 4, 1, [{ textures: [texture()] }], 16, renderer);
        assert.equal(renderer.calls[0][4], false);
        assert.equal(renderer.xr.enabled, true);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/texturearraycomposer.js`
Expected: FAIL — `Cannot find module 'Renderer/TextureArrayComposer'`.

- [ ] **Step 3: Write minimal implementation**

`packages/Main/src/Renderer/TextureArrayComposer.ts` :

```ts
import { NoBlending, RenderTarget, Texture } from 'three';
import { NodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu';
import { texture as textureNode } from 'three/tsl';

interface TextureSet {
    textures: Texture[];
}

let copyQuad: QuadMesh | null = null;
let copySource: ReturnType<typeof textureNode> | null = null;

function getCopyQuad(): { quad: QuadMesh, source: ReturnType<typeof textureNode> } {
    if (!copyQuad || !copySource) {
        copySource = textureNode(new Texture());
        const material = new NodeMaterial();
        material.fragmentNode = copySource;
        material.blending = NoBlending;
        material.depthTest = false;
        material.depthWrite = false;
        copyQuad = new QuadMesh(material);
    }
    return { quad: copyQuad, source: copySource };
}

/**
 * Renders 2D textures into the layers of an array render target.
 * Entries that are not textures keep their layer index but leave it empty.
 *
 * @param width - The width of each layer.
 * @param height - The height of each layer.
 * @param count - The number of layers.
 * @param tiles - The texture sets, flattened in order into layers.
 * @param max - The maximum number of layers to fill.
 * @param renderer - The renderer used to fill the layers.
 * @returns The array render target, owned by the caller, or null.
 */
export function composeTextureArray(
    width: number,
    height: number,
    count: number,
    tiles: TextureSet[],
    max: number,
    renderer: WebGPURenderer,
): RenderTarget | null {
    if (count === 0) { return null; }

    const renderTarget = new RenderTarget(width, height, { depth: count, depthBuffer: false });
    const arrayTexture = renderTarget.texture;
    arrayTexture.isArrayTexture = true;

    const { quad, source } = getCopyQuad();
    const previousRenderTarget = renderer.getRenderTarget();
    const previousLayer = renderer.getActiveCubeFace();
    const previousMipmapLevel = renderer.getActiveMipmapLevel();
    const wasXREnabled = renderer.xr.enabled;
    renderer.xr.enabled = false;

    let layer = 0;
    let configured = false;
    for (const tile of tiles) {
        for (let i = 0; i < tile.textures.length && layer < max; ++i, ++layer) {
            const texture = tile.textures[i];
            if (!texture.isTexture) { continue; }

            if (!configured) {
                arrayTexture.magFilter = texture.magFilter;
                arrayTexture.minFilter = texture.minFilter;
                arrayTexture.wrapS = texture.wrapS;
                arrayTexture.wrapT = texture.wrapT;
                arrayTexture.format = texture.format;
                arrayTexture.type = texture.type;
                arrayTexture.internalFormat = texture.internalFormat;
                arrayTexture.anisotropy = texture.anisotropy;
                arrayTexture.premultiplyAlpha = texture.premultiplyAlpha;
                configured = true;
            }

            source.value = texture;
            renderer.setRenderTarget(renderTarget, layer);
            quad.render(renderer);
        }
    }

    renderer.setRenderTarget(previousRenderTarget, previousLayer, previousMipmapLevel);
    renderer.xr.enabled = wasXREnabled;

    return renderTarget;
}
```

Notes pour l'implémenteur :
- `QuadMesh.render(renderer)` appelle `renderer.render(quadMesh, camera)` : le renderer espion du test n'a besoin que de `render`.
- Si le typecheck refuse `arrayTexture.isArrayTexture = true` (propriété en lecture seule dans `@types/three`), utiliser un cast local minimal et documenter pourquoi dans le rapport, sans commentaire superflu dans le code.
- Si `@types/three` ne déclare pas `xr` sur `WebGPURenderer`, même traitement.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/texturearraycomposer.js`
Expected: `7 passing`.

- [ ] **Step 5: Lint, typecheck, commit**

```bash
npx eslint packages/Main/src/Renderer/TextureArrayComposer.ts packages/Main/test/unit/texturearraycomposer.js
npm run typecheck
git add packages/Main/src/Renderer/TextureArrayComposer.ts packages/Main/test/unit/texturearraycomposer.js
git commit --no-verify -m "feat(renderer): compose raster textures into array render targets with WebGPURenderer" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Brancher `LayeredMaterial` sur le composeur et supprimer `WebGLComposer`

**Files:**
- Modify: `packages/Main/src/Renderer/LayeredMaterial.ts` (import ligne 8 ; `updateLayersUniformsForType` lignes ~93-175 ; `updateLayersUniforms` ligne ~502)
- Modify: `packages/Main/src/Renderer/RenderTargetCache.ts`
- Modify: `packages/Main/src/Core/TileMesh.ts:163`
- Modify: `packages/Main/test/unit/bootstrap.js` (mock `Renderer`, près de `getRenderTarget() {}`)
- Delete: `packages/Main/src/Renderer/WebGLComposer.ts`
- Test: `packages/Main/test/unit/layeredmaterial.js`, `packages/Main/test/unit/dataSourceProvider.js` (existants)

**Interfaces:**
- Consumes: `composeTextureArray` (Task 1).
- Produces: `LayeredMaterial#updateLayersUniforms(renderer: WebGPURenderer): void` ; `RenderTargetCache` stocke des `RenderTarget` (cœur three). Aucun autre module ne doit encore référencer `WebGLComposer` ou `WebGLArrayRenderTarget` dans `packages/Main/src`.

- [ ] **Step 1: Write the failing test**

Ajouter à la fin du `describe` de `packages/Main/test/unit/layeredmaterial.js` :

```js
    it('composes color textures into an array render target', () => {
        node.material.renderTargetCache = view.tileLayer.renderTargetCache;
        layer.visible = true;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        const textures = material.uniforms.colorTextures.value;
        assert.ok(textures);
        assert.equal(textures.isArrayTexture, true);
        assert.equal(textures.isDataArrayTexture, undefined);
    });
```

(`isDataArrayTexture` est propre à `WebGLArrayRenderTarget` ; il disparaît avec le nouveau composeur.)

Si `colorTextures.value` reste `null` dans ce test parce que les textures de test n'ont pas d'image de taille non nulle, donner une image à la texture poussée plus haut dans ce fichier (`new THREE.Texture({ width: 4, height: 4 })`) plutôt que de modifier `LayeredMaterial`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/layeredmaterial.js`
Expected: FAIL sur `isDataArrayTexture` (vaut `true` avec `WebGLArrayRenderTarget`) ou sur `isArrayTexture`.

- [ ] **Step 3: Implement**

1. `LayeredMaterial.ts` :
   - remplacer `import { makeDataArrayRenderTarget } from './WebGLComposer';` par `import { composeTextureArray } from './TextureArrayComposer';` et ajouter `import type { WebGPURenderer } from 'three/webgpu';` ;
   - dans `updateLayersUniformsForType`, `renderer: WebGPURenderer` et `const rt = composeTextureArray(width, height, count, tiles, max, renderer);` ;
   - `public updateLayersUniforms(renderer: WebGPURenderer): void` ;
   - les types des uniforms `elevationTextures` / `colorTextures` (lignes ~225 et ~231) passent de `THREE.DataArrayTexture | null` à `THREE.Texture | null`.
2. `RenderTargetCache.ts` : remplacer chaque `THREE.WebGLArrayRenderTarget` par `THREE.RenderTarget`.
3. `TileMesh.ts` : `override onBeforeRender(renderer: WebGPURenderer)` avec `import type { WebGPURenderer } from 'three/webgpu';`. Si la signature de base de `Object3D.onBeforeRender` dans `@types/three` impose `WebGLRenderer`, garder un paramètre compatible (`renderer: THREE.WebGLRenderer | WebGPURenderer` puis cast vers `WebGPURenderer` à l'appel) et le signaler dans le rapport.
4. `test/unit/bootstrap.js`, mock `Renderer` : ajouter `getActiveCubeFace() { return 0; }` et `getActiveMipmapLevel() { return 0; }` à côté de `getRenderTarget() {}`.
5. `git rm packages/Main/src/Renderer/WebGLComposer.ts`.

- [ ] **Step 4: Verify**

```bash
cd packages/Main && npm run base-test-unit -- test/unit/layeredmaterial.js test/unit/dataSourceProvider.js
npm run test-unit 2>&1 | grep -E "passing|failing|pending"
cd ../.. && grep -rn "WebGLComposer\|WebGLArrayRenderTarget\|makeDataArrayRenderTarget" packages/Main/src || echo clean
```

Expected : les deux fichiers passent (dont `anisotropy === 16` dans `dataSourceProvider.js`) ; suite complète = base Task 1 + 1, `0 failing` ; `clean`.

- [ ] **Step 5: Lint, typecheck, commit**

```bash
npx eslint packages/Main/src/Renderer/LayeredMaterial.ts packages/Main/src/Renderer/RenderTargetCache.ts packages/Main/src/Core/TileMesh.ts packages/Main/test/unit/bootstrap.js packages/Main/test/unit/layeredmaterial.js
npm run typecheck
git add packages/Main/src/Renderer/LayeredMaterial.ts packages/Main/src/Renderer/RenderTargetCache.ts packages/Main/src/Core/TileMesh.ts packages/Main/test/unit/bootstrap.js packages/Main/test/unit/layeredmaterial.js packages/Main/src/Renderer/WebGLComposer.ts
git commit --no-verify -m "refactor(renderer): replace WebGLComposer with TextureArrayComposer" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Test fonctionnel du composeur sur GPU

**Files:**
- Modify: `packages/Main/src/Main.js` (ajouter l'export à côté des autres exports `Renderer/…`, après la ligne `getMaxColorSamplerUnitsCount`)
- Create: `test/functional/pages/texture_array_composer.html`
- Create: `test/functional/texture_array_composer.js`

**Interfaces:**
- Consumes: `composeTextureArray` (Task 1) ; `loadExample(url, screenshotName, { forceWebGL })`, `enableGLForTest`, `disableGLForTest` de `test/hooks_functional.js` ; `view.mainLoop.gfxEngine.ready` (S1).
- Produces: export public `composeTextureArray` depuis `itowns` ; `window.composerResult` sur la page : `{ backend: 'webgpu'|'webgl', layers: [{ composed: number[][], direct: number[][] }], single: { isArray: boolean, composed: number[][], direct: number[][] } }`.

- [ ] **Step 1: Export**

Dans `packages/Main/src/Main.js` :

```js
export { composeTextureArray } from 'Renderer/TextureArrayComposer';
```

- [ ] **Step 2: Page de test**

`test/functional/pages/texture_array_composer.html`. Même en-tête que `test/functional/pages/webgpu_smoke.html` (shim classique puis importmap identique), puis :

```html
    <body>
        <div id="viewerDiv"></div>
        <script type="module">
            import * as itowns from 'itowns';
            import * as THREE from 'three';
            import { NodeMaterial, QuadMesh } from 'three/webgpu';
            import { texture, uniform } from 'three/tsl';

            const SIZE = 4;
            const CORNERS = [[0, 0], [SIZE - 1, 0], [0, SIZE - 1], [SIZE - 1, SIZE - 1]];

            function source(k) {
                const data = new Uint8Array(SIZE * SIZE * 4);
                for (let y = 0; y < SIZE; y++) {
                    for (let x = 0; x < SIZE; x++) {
                        data.set([x * 60, y * 60, 40 + k * 70, 255], (y * SIZE + x) * 4);
                    }
                }
                const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
                t.magFilter = THREE.NearestFilter;
                t.minFilter = THREE.NearestFilter;
                t.needsUpdate = true;
                return t;
            }

            const viewerDiv = document.getElementById('viewerDiv');
            const view = new itowns.View('EPSG:4978', viewerDiv);
            window.view = view;

            async function readCorners(renderer, quad, target) {
                renderer.setRenderTarget(target);
                quad.render(renderer);
                renderer.setRenderTarget(null);
                const out = [];
                for (const [x, y] of CORNERS) {
                    const px = await renderer.readRenderTargetPixelsAsync(target, x, y, 1, 1);
                    out.push(Array.from(px.slice(0, 4)));
                }
                return out;
            }

            async function run() {
                await view.mainLoop.gfxEngine.ready;
                const renderer = view.renderer;
                const target = new THREE.RenderTarget(SIZE, SIZE, { depthBuffer: false });
                target.texture.magFilter = THREE.NearestFilter;
                target.texture.minFilter = THREE.NearestFilter;
                const sources = [source(0), source(1), source(2)];

                const layer = uniform(0, 'int');
                const directNode = texture(sources[0]);
                const direct = new QuadMesh(new NodeMaterial());
                direct.material.fragmentNode = directNode;

                async function sample(rt, count, srcs) {
                    const sampled = new QuadMesh(new NodeMaterial());
                    sampled.material.fragmentNode = texture(rt.texture).depth(layer);
                    const layers = [];
                    for (let k = 0; k < count; k++) {
                        layer.value = k;
                        directNode.value = srcs[k];
                        layers.push({
                            composed: await readCorners(renderer, sampled, target),
                            direct: await readCorners(renderer, direct, target),
                        });
                    }
                    return layers;
                }

                const rt = itowns.composeTextureArray(SIZE, SIZE, 3,
                    [{ textures: [sources[0], sources[1]] }, { textures: [sources[2]] }], 16, renderer);
                const layers = await sample(rt, 3, sources);

                const rt1 = itowns.composeTextureArray(SIZE, SIZE, 1, [{ textures: [sources[1]] }], 16, renderer);
                const [single] = await sample(rt1, 1, [sources[1]]);

                window.composerResult = {
                    backend: renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl',
                    layers,
                    single: { isArray: rt1.texture.isArrayTexture === true, ...single },
                };
            }

            window.composerDone = run().catch((e) => { window.composerError = String(e && e.stack || e); });
        </script>
    </body>
</html>
```

- [ ] **Step 3: Test fonctionnel (RED avant Task 1-2 n'est pas applicable : écrire puis exécuter)**

`test/functional/texture_array_composer.js` :

```js
import assert from 'assert';

const URL = 'test/functional/pages/texture_array_composer.html';

async function result() {
    await page.waitForFunction(() => window.composerResult || window.composerError, { timeout: 30000 });
    return page.evaluate(() => ({ error: window.composerError, ...window.composerResult }));
}

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    assert.equal(res.layers.length, 3);
    res.layers.forEach((l, k) => {
        assert.deepEqual(l.composed, l.direct, `layer ${k}`);
        assert.equal(l.composed[0][2], 40 + k * 70, `layer ${k} blue`);
    });
    assert.equal(new Set(res.layers[0].composed.map(p => p.join())).size, 4);
    assert.equal(res.single.isArray, true);
    assert.deepEqual(res.single.composed, res.single.direct);
}

describe('texture_array_composer', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('composes layers on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('composes layers on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
```

- [ ] **Step 4: Run**

```bash
npm run build
npx mocha -t 200000 --require test/hooks_functional.js test/functional/texture_array_composer.js
WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js test/functional/texture_array_composer.js
```

Expected : sans `WEBGPU`, `1 passing, 1 pending` ; avec `WEBGPU=1`, `2 passing` (macOS).

Preuve de régression à fournir dans le rapport : remettre temporairement `arrayTexture.isArrayTexture = true;` en commentaire dans `TextureArrayComposer.ts`, reconstruire, constater l'échec du cas `single` (array d'une couche) au moins sur un backend, puis restaurer. Ne pas committer cet état.

Si la lecture des pixels renvoie des lignes inversées entre `composed` et `direct`, le défaut est dans le composeur (orientation des UV du `QuadMesh`), pas dans le test : corriger le composeur (et ajouter un cas unitaire si pertinent), jamais la comparaison.

- [ ] **Step 5: Lint, commit**

```bash
npx eslint packages/Main/src/Main.js test/functional/texture_array_composer.js
git add packages/Main/src/Main.js test/functional/pages/texture_array_composer.html test/functional/texture_array_composer.js
git commit --no-verify -m "test: check texture array composition on WebGL 2 and WebGPU" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Vérification finale de S2 (contrôleur)

- [ ] `npm run test-unit 2>&1 | grep -E "passing|failing|pending"` (racine) → `0 failing`.
- [ ] `npm run lint`, `npm run typecheck`, `npm run build` → propres.
- [ ] `grep -rn "WebGLComposer\|WebGLArrayRenderTarget\|gl\.viewport" packages/Main/src || echo clean` → `clean`.
- [ ] Tests fonctionnels `webgpu_backend.js` et `texture_array_composer.js`, avec et sans `WEBGPU=1`.
