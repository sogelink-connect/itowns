# WebGPU S4 — Picking asynchrone et raycast CPU — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** la navigation Globe, Planar et Street et `pickObjectsAt` fonctionnent avec `WebGPURenderer` sur les deux backends. Les contrôles s'appuient sur un raycast CPU du terrain. Les lectures GPU (`readRenderTargetPixelsAsync`) passent par une API publique asynchrone.

**Architecture :**
- `c3DEngine.renderViewToBuffer` devient `async`. Il émet le rendu et la copie GPU de façon synchrone, au moment de l'appel. Le buffer qu'il renvoie est normalisé : lignes du bas vers le haut, sans padding, sur les deux backends.
- Un module pur, `Core/TerrainRaycast.ts`, fait avancer le rayon caméra par pas bornés par la hauteur au-dessus du terrain, puis affine par bissection. L'élévation vient de `DEMUtils.getElevationValueAt`. `View.getPickingPositionFromRaycast` (synchrone) l'expose, et il remplace `getPickingPositionFromDepth` partout où le code est synchrone : contrôles, `CameraUtils`, échelle, `pickTerrainCoordinates`.
- Deviennent `async` :
  - `View.readDepthBuffer`, `getPickingPositionFromDepth`, `pickObjectsAt`, `pickFeaturesAt` ;
  - `Picking.pickTilesAt`, `pickPointsAt`, `pickObjectsAt` ;
  - les `pickObjectsAt` des couches.

  Toute modification d'état temporaire (render modes, picking des points, clear alpha) est restaurée **avant** le premier `await`. `GlobeControls.updateTarget` affine sa cible avec la lecture GPU quand elle revient.

**Ordre des tâches :** le raycast CPU (Task 1) et le portage des consommateurs synchrones (Task 2) passent en premier, pour que les contrôles ne dépendent plus de la profondeur GPU avant que l'API GPU devienne asynchrone (Task 3). Lecture asynchrone et API async sont livrées dans un même commit, car un `renderViewToBuffer` async avec des appelants synchrones casserait les tests. Viennent ensuite les couches, `StreetControls` et l'affinage (Task 4), les exemples et tests fonctionnels (Task 5), puis la vérification (Task 6).

**Tech Stack :** three r182 (`three/webgpu`, `readRenderTargetPixelsAsync`), TypeScript, mocha + babel (unit), puppeteer (functional).

**Spec :** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (§4.3-8, §4.4, §5 — S4 —). Conclusions du spike : `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md` (Spike A).

## Global Constraints

- Branche `feat/webgpu` (worktree `.worktrees/webgpu`). Ne pas pousser ni merger dans `master` avant la fin de S8.
- three `^0.182.0`. Classes du cœur depuis `'three'`, `WebGPURenderer` et les NodeMaterials depuis `'three/webgpu'`.
- Spec §4.3-8 : « `renderViewToBuffer` devient `async` et s'appuie sur `readRenderTargetPixelsAsync`. Les contrôles utilisent comme **chemin principal un raycast CPU** sur le terrain. La lecture GPU asynchrone ne sert qu'à affiner le point quand elle revient. »
- Spec §4.4 : « `View.readDepthBuffer`, les fonctions de `Picking` basées sur la profondeur ou l'ID et `c3DEngine.renderViewToBuffer` deviennent `async`. »
- Spike A : « on ne fait pas dépendre le comportement des contrôles du backend ». Les contrôles n'attendent jamais une lecture GPU pour réagir.
- Invariant de lecture GPU : entre l'appel d'une fonction de picking et l'émission de son `renderViewToBuffer`, aucun `await`. Les états temporaires (`RenderMode.scope`, `enablePicking`, `setClearAlpha`, wireframe/opacité/visibilité de la couche) sont restaurés de façon synchrone, avant le premier `await`. Les entrées mutables (coordonnées souris, caméra) sont capturées avant le premier `await` : coordonnées copiées, caméra clonée avec `camera3D.clone()`.
- Contrat de `renderViewToBuffer` : `zone.x`/`zone.y` sont en coordonnées vue (origine en haut à gauche). Le buffer renvoyé fait `4 * width * height` octets et sa première ligne est la ligne **du bas** de la zone (convention WebGL), sur les deux backends.
- Les deux backends doivent passer les tests fonctionnels (`WEBGPU=1` et sans).
- Tests unitaires verts après **chaque** commit : `cd packages/Main && npm run test-unit`. Un seul fichier : `cd packages/Main && npm run base-test-unit -- test/unit/<f>.js`.
- Tests fonctionnels : `npm run build` puis `npx mocha -t 200000 --require test/hooks_functional.js test/functional/<f>.js` (WebGL 2), et la même commande préfixée par `WEBGPU=1` (WebGPU).
- Pas de commentaire superflu. ESLint (`npx eslint <fichiers>`) et `npm run typecheck` (racine, après `npm run build`) propres.
- Commits conventionnels, pied `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`, `git commit --no-verify`, `git add` de chemins explicites.

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Renderer/PixelReadback.ts` | Create | `toBottomUpRows` : normalise une lecture GPU (padding WebGPU, sens des lignes) |
| `packages/Main/src/Renderer/c3DEngine.js` | Modify | `renderViewToBuffer` async, décodage de la profondeur log de r182 |
| `packages/Main/test/unit/pixelreadback.js` | Create | Tests de `toBottomUpRows` |
| `packages/Main/test/unit/c3dengine.js` | Modify | Tests de `renderViewToBuffer` et du décodage de profondeur |
| `packages/Main/test/unit/bootstrap.js` | Modify | Le mock de `readRenderTargetPixelsAsync` renvoie une promesse de buffer |
| `test/functional/pages/render_view_to_buffer.html`, `test/functional/render_view_to_buffer.js` | Create | Sens des lignes, padding et lectures concurrentes sur les deux backends |
| `packages/Main/src/Core/TerrainRaycast.ts` | Create | `marchRay` (pur) et `raycastTerrain(view, viewCoords, target)` |
| `packages/Main/test/unit/terrainraycast.js` | Create | Tests de `marchRay` et de `raycastTerrain` |
| `packages/Main/src/Core/View.js` | Modify | `getPickingPositionFromRaycast`, consommateurs synchrones, API GPU async |
| `packages/Main/src/Controls/{GlobeControls,PlanarControls,StreetControls}.js`, `packages/Main/src/Utils/CameraUtils.js`, `packages/Debug/src/Debug.js` | Modify | Raycast CPU ; affinage GPU dans `GlobeControls.updateTarget` |
| `packages/Main/src/Core/Picking.js` | Modify | Fonctions async, `raycastObjectsAt` synchrone |
| `packages/Main/src/Layer/{GeometryLayer,TiledGeometryLayer,OGC3DTilesLayer}.js`, `packages/Main/src/Layer/PointCloudLayer.ts`, `packages/Debug/src/TileDebug.js` | Modify | `pickObjectsAt` async |
| `packages/Main/test/unit/{view,globecontrol,globeview,cameraUtils}.js` | Modify | Stubs et attentes async |
| `examples/**` (11 fichiers), `test/functional/{view_3d_map,view_multiglobe,misc_clamp_ground,view_25d_map,GlobeControls,CameraUtils}.js` | Modify | `await` et nouveau nom du raycast |

---

### Task 1 : raycast CPU du terrain

**Files:**
- Create: `packages/Main/src/Core/TerrainRaycast.ts`
- Create: `packages/Main/test/unit/terrainraycast.js`
- Modify: `packages/Main/src/Core/View.js` (nouvelle méthode `getPickingPositionFromRaycast`, juste avant `getPickingPositionFromDepth`)

**Interfaces:**
- Consumes : `DEMUtils.getElevationValueAt(layer, coord)` (`Utils/DEMUtils`), synchrone, renvoie `number | undefined`. Il accepte un `Coordinates` dans n'importe quel CRS et le convertit lui-même. `Ellipsoid` et `Coordinates` de `@itowns/geographic`. `view.viewToNormalizedCoords(viewCoords, target)`.
- Produces :
  - `marchRay(height: (t: number) => number, rate: number, tMax: number): number | undefined` ;
  - `raycastTerrain(view, viewCoords: THREE.Vector2, target?: THREE.Vector3): THREE.Vector3 | undefined` ;
  - `View.getPickingPositionFromRaycast(mouse: THREE.Vector2 | null = null, target = new THREE.Vector3()): THREE.Vector3 | undefined`, synchrone. Il renvoie le point du terrain sous la position vue, ou le centre de la vue si `mouse` est nul.

Algorithme :
- `height(t)` est l'altitude du point `ray.at(t)` moins l'élévation du terrain à sa verticale. L'altitude vaut `as('EPSG:4326').z` pour une vue globe (`referenceCrs === 'EPSG:4978'`) et `z` pour une vue plane. L'élévation vaut 0 quand `DEMUtils` ne renvoie rien.
- Le pas vaut `max(height(t) / rate, MIN_STEP)`, avec `rate = |dir·up| + MAX_SLOPE` (`up` est la verticale sous la caméra). Tant que la pente du terrain reste inférieure à `MAX_SLOPE` (1, soit 45°), un pas ne peut pas traverser le terrain.
- Au premier `height ≤ 0`, on fait `BISECTION_STEPS` itérations de bissection.
- On s'arrête après `MAX_STEPS` pas ou quand `t ≥ tMax = camera.far`.
- Si `height(0) ≤ 0` (caméra sous le terrain), le résultat est `undefined`.

- [ ] **Step 1 : écrire les tests unitaires**

`packages/Main/test/unit/terrainraycast.js` :

```js
import assert from 'assert';
import * as THREE from 'three';
import GlobeView from 'Core/Prefab/GlobeView';
import PlanarView from 'Core/Prefab/PlanarView';
import { Coordinates, Extent } from '@itowns/geographic';
import { getLookAtFromMath } from 'Utils/CameraUtils';
import { marchRay } from 'Core/TerrainRaycast';
import Renderer from './bootstrap';

function firstCrossing(height, tMax, step = 0.01) {
    for (let t = 0; t <= tMax; t += step) {
        if (height(t) <= 0) { return t; }
    }
}

describe('marchRay', function () {
    it('hits flat ground looking straight down', function () {
        const t = marchRay(t => 100 - t, 1 + 1, 1e4);
        assert.ok(Math.abs(t - 100) < 0.01, `${t}`);
    });

    it('finds the first crossing of a hill at a grazing angle', function () {
        const dz = 0.01;
        const hill = x => 45 * Math.exp(-(((x - 1000) / 100) ** 2));
        const height = t => (50 - dz * t) - hill(t);
        const t = marchRay(height, dz + 1, 1e5);
        const expected = firstCrossing(height, 2000);
        assert.ok(t < 1000, `${t}`);
        assert.ok(Math.abs(t - expected) < 0.05, `${t} vs ${expected}`);
    });

    it('returns undefined for a ray going up', function () {
        assert.equal(marchRay(t => 100 + 0.5 * t, 0.5 + 1, 1e4), undefined);
    });

    it('returns undefined when the origin is under the terrain', function () {
        assert.equal(marchRay(t => -1 - t, 2, 1e4), undefined);
    });
});

describe('View#getPickingPositionFromRaycast', function () {
    it('hits the ellipsoid without elevation on a globe view', function () {
        const renderer = new Renderer();
        const placement = { coord: new Coordinates('EPSG:4326', 2.35, 48.85), range: 250000 };
        const view = new GlobeView(renderer.domElement, placement, { renderer });
        view.camera3D.updateMatrixWorld();
        const expected = getLookAtFromMath(view, view.camera3D);
        const picked = view.getPickingPositionFromRaycast();
        assert.ok(picked.distanceTo(expected) < 1, `${picked.distanceTo(expected)}`);
    });

    it('hits the z=0 plane without elevation on a planar view', function () {
        const renderer = new Renderer();
        const extent = new Extent('EPSG:3946', 1837816.94334, 1847692.32501, 5170036.4587, 5178412.82698);
        const view = new PlanarView(renderer.domElement, extent, { renderer });
        view.camera3D.updateMatrixWorld();
        const picked = view.getPickingPositionFromRaycast();
        assert.ok(Math.abs(picked.z) < 0.1, `${picked.z}`);
    });

    it('returns undefined without tile layer', function () {
        const renderer = new Renderer();
        const placement = { coord: new Coordinates('EPSG:4326', 2.35, 48.85), range: 250000 };
        const view = new GlobeView(renderer.domElement, placement, { renderer });
        view.tileLayer = undefined;
        assert.equal(view.getPickingPositionFromRaycast(new THREE.Vector2(1, 1)), undefined);
    });
});
```

Si le constructeur de `PlanarView` attend d'autres arguments dans ce dépôt, reprendre la construction de `packages/Main/test/unit/planarView.js` sans changer l'assertion. Si `view.tileLayer` n'est pas assignable, utiliser `Object.defineProperty(view, 'tileLayer', { value: undefined })`.

- [ ] **Step 2 : lancer le test et constater l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/terrainraycast.js`
Expected : FAIL, le module `Core/TerrainRaycast` est introuvable.

- [ ] **Step 3 : implémenter `TerrainRaycast.ts`**

```ts
import * as THREE from 'three';
import { Coordinates, Ellipsoid } from '@itowns/geographic';
import DEMUtils from 'Utils/DEMUtils';

const MAX_SLOPE = 1;
const MIN_STEP = 0.1;
const MAX_STEPS = 512;
const BISECTION_STEPS = 30;

/**
 * Finds the first `t` in `[0, tMax]` where `height(t)` becomes non-positive.
 * Steps are `height(t) / rate`, so terrain slopes below `rate - |dz|` cannot
 * be stepped over; the crossing is then refined by bisection.
 * @param height - Signed height above the terrain of the ray point at `t`.
 * @param rate - Upper bound of the height decrease per unit of `t`.
 * @param tMax - Search limit.
 * @returns The ray parameter of the first crossing, or `undefined`.
 */
export function marchRay(height: (t: number) => number, rate: number, tMax: number): number | undefined {
    let t0 = 0;
    let h0 = height(t0);
    if (h0 <= 0) { return undefined; }
    for (let i = 0; i < MAX_STEPS && t0 < tMax; i++) {
        const t1 = Math.min(t0 + Math.max(h0 / rate, MIN_STEP), tMax);
        const h1 = height(t1);
        if (h1 <= 0) {
            let lo = t0;
            let hi = t1;
            for (let k = 0; k < BISECTION_STEPS; k++) {
                const mid = (lo + hi) / 2;
                if (height(mid) > 0) { lo = mid; } else { hi = mid; }
            }
            return hi;
        }
        t0 = t1;
        h0 = h1;
    }
    return undefined;
}

interface RaycastView {
    referenceCrs: string;
    tileLayer?: object;
    camera3D: THREE.Camera & { far: number };
    viewToNormalizedCoords(viewCoords: THREE.Vector2, target?: THREE.Vector2): THREE.Vector2;
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const point = new THREE.Vector3();
const up = new THREE.Vector3();
const coord = new Coordinates('EPSG:4978');
const geographic = new Coordinates('EPSG:4326');
const ellipsoid = new Ellipsoid();

/**
 * Intersects the camera ray through `viewCoords` with the terrain of the
 * view's tile layer, using the elevation data available on the CPU.
 * @param view - The view.
 * @param viewCoords - Position in view coordinates (pixels).
 * @param target - Receives the intersection.
 * @returns `target`, or `undefined` if the ray does not hit the terrain.
 */
export function raycastTerrain(
    view: RaycastView,
    viewCoords: THREE.Vector2,
    target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 | undefined {
    const layer = view.tileLayer;
    if (!layer) { return undefined; }
    const camera = view.camera3D;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(view.viewToNormalizedCoords(viewCoords, ndc), camera);
    const ray = raycaster.ray;
    const isGlobe = view.referenceCrs === 'EPSG:4978';
    coord.setCrs(view.referenceCrs);

    if (isGlobe) {
        ellipsoid.geodeticSurfaceNormal(coord.setFromVector3(ray.origin), up);
    } else {
        up.set(0, 0, 1);
    }

    const height = (t: number) => {
        ray.at(t, point);
        coord.setFromVector3(point);
        const elevation = DEMUtils.getElevationValueAt(layer, coord) ?? 0;
        const altitude = isGlobe ? coord.as('EPSG:4326', geographic).z : point.z;
        return altitude - elevation;
    };

    const t = marchRay(height, Math.abs(ray.direction.dot(up)) + MAX_SLOPE, camera.far);
    return t === undefined ? undefined : ray.at(t, target);
}
```

Adapter les annotations de type si `tsc` les refuse : `DEMUtils` est en JS, et la signature réelle de `Ellipsoid.geodeticSurfaceNormal` (`packages/Geographic/src/Ellipsoid.ts:52`) peut prendre un `Coordinates` ou un `Vector3`. La logique ne doit pas changer. Si `geodeticSurfaceNormal` n'accepte pas un `Coordinates`, utiliser `up.copy(ray.origin).normalize()`.

- [ ] **Step 4 : ajouter `View.getPickingPositionFromRaycast`**

Dans `packages/Main/src/Core/View.js`, ajouter `import { raycastTerrain } from 'Core/TerrainRaycast';` et, juste avant la JSDoc de `getPickingPositionFromDepth` :

```js
    /**
     * Returns the world position on the terrain (view's crs: referenceCrs)
     * under view coordinates. The position is computed on the CPU, by
     * intersecting the camera ray with the elevation data of the tile layer;
     * it is available synchronously, unlike {@link View#getPickingPositionFromDepth}.
     *
     * @param {THREE.Vector2 | null} [mouse] - position in view coordinates (in
     * pixels). If null, the view's center is used.
     * @param {THREE.Vector3} [target=THREE.Vector3()] - receives the result.
     * @returns {THREE.Vector3|undefined} the world position on the terrain, or
     * undefined if the ray does not hit it.
     */
    getPickingPositionFromRaycast(mouse = null, target = new THREE.Vector3()) {
        const viewCoords = mouse || this.mainLoop.gfxEngine.getWindowSize().multiplyScalar(0.5);
        return raycastTerrain(this, viewCoords, target);
    }
```

Vérifier que `getWindowSize()` renvoie un nouveau `Vector2`. Si elle renvoie une instance partagée, utiliser `.clone()`.

- [ ] **Step 5 : relancer les tests**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/terrainraycast.js`
Expected : PASS (7 tests).

- [ ] **Step 6 : lint, suite unitaire, commit**

```bash
npx eslint packages/Main/src/Core/TerrainRaycast.ts packages/Main/src/Core/View.js packages/Main/test/unit/terrainraycast.js
cd packages/Main && npm run test-unit && cd ../..
git add packages/Main/src/Core/TerrainRaycast.ts packages/Main/src/Core/View.js packages/Main/test/unit/terrainraycast.js
git commit --no-verify -m "feat(core): add a CPU terrain raycast and View#getPickingPositionFromRaycast

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2 : les consommateurs synchrones passent au raycast CPU

**Files:**
- Modify: `packages/Main/src/Core/View.js` (`getDistanceFromCamera` l. ~831, `pickTerrainCoordinates` l. ~1124)
- Modify: `packages/Main/src/Controls/GlobeControls.js` (l. 589, 597, 696, 752, 767, 807, 1019, 1210)
- Modify: `packages/Main/src/Controls/PlanarControls.js` (l. 867-877)
- Modify: `packages/Main/src/Controls/StreetControls.js` (l. 41)
- Modify: `packages/Main/src/Utils/CameraUtils.js` (l. 203)
- Modify: `packages/Debug/src/Debug.js` (l. 107)
- Modify: `packages/Main/test/unit/globecontrol.js` (l. 16), `packages/Main/test/unit/globeview.js` (l. 29), `packages/Main/test/unit/cameraUtils.js` (l. 39)
- Modify: `test/functional/GlobeControls.js` (l. 11-14), `test/functional/CameraUtils.js` (l. 10-11)

**Interfaces:**
- Consumes : `View.getPickingPositionFromRaycast(mouse, target)` (Task 1), même signature et même retour que l'actuel `getPickingPositionFromDepth` synchrone.
- Produces : plus aucun appel synchrone à `getPickingPositionFromDepth` dans `packages/*/src`, hormis `View.pickFeaturesAt` (porté à la Task 3). Les stubs de test surchargent `getPickingPositionFromRaycast`.

- [ ] **Step 1 : renommer les stubs de test (ils échoueront tant que le code n'est pas porté)**

- Dans `packages/Main/test/unit/globecontrol.js:16`, `packages/Main/test/unit/globeview.js:29` et `packages/Main/test/unit/cameraUtils.js:39`, remplacer la propriété surchargée `getPickingPositionFromDepth` par `getPickingPositionFromRaycast`. Garder le corps du stub et renommer aussi l'expression de fonction nommée s'il y en a une.
- Dans `test/functional/GlobeControls.js` et `test/functional/CameraUtils.js`, remplacer `view.getPickingPositionFromDepth = function fn(` par `view.getPickingPositionFromRaycast = function fn(`.

Run : `cd packages/Main && npm run base-test-unit -- test/unit/globecontrol.js test/unit/globeview.js test/unit/cameraUtils.js`
Expected : FAIL ou résultats changés. Le code appelle encore `getPickingPositionFromDepth`, que le stub ne surcharge plus. Noter les tests en échec dans le rapport.

- [ ] **Step 2 : porter le code**

Remplacer `getPickingPositionFromDepth(` par `getPickingPositionFromRaycast(`, avec les mêmes arguments, aux endroits suivants :
- `View.getDistanceFromCamera` et `View.pickTerrainCoordinates` ;
- les 8 appels de `GlobeControls.js` ;
- `PlanarControls.getWorldPointAtScreenXY`, y compris la JSDoc l. 867 : « obtained with getPickingPositionFromRaycast » ;
- `StreetControls.pick` l. 41 ;
- `CameraUtils.setfromCamera` l. 203 ;
- `Debug.js` l. 107.

Ne pas toucher à `View.pickFeaturesAt` (Task 3).

Vérification : `grep -rn "getPickingPositionFromDepth" packages/*/src` ne doit lister que la définition dans `View.js` et l'appel de `pickFeaturesAt`.

- [ ] **Step 3 : relancer les tests unitaires**

Run : `cd packages/Main && npm run test-unit`
Expected : PASS. Si `planarControls.js` change de résultat (le raycast touche le plan z=0 hors de l'emprise des tuiles, là où l'ancienne lecture de profondeur tombait sur le plan mathématique à `groundLevel`), lire le test. S'il vérifie une valeur numérique exacte issue du repli sur `groundLevel`, le stub `getPickingPositionFromRaycast = () => undefined` restaure le chemin testé. Décrire ce choix dans le rapport.

- [ ] **Step 4 : tests fonctionnels des contrôles sur les deux backends**

Run : `npm run build && npx mocha -t 200000 --require test/hooks_functional.js test/functional/GlobeControls.js test/functional/CameraUtils.js test/functional/view_25d_map.js && WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js test/functional/GlobeControls.js test/functional/CameraUtils.js`
Expected : PASS pour `GlobeControls.js` et `CameraUtils.js` sur les deux backends. `view_25d_map.js` peut encore échouer sur son appel à `getPickingPositionFromDepth` (porté à la Task 5) : noter le message d'erreur dans le rapport, sans le corriger ici.

- [ ] **Step 5 : lint, commit**

```bash
npx eslint packages/Main/src/Core/View.js packages/Main/src/Controls/GlobeControls.js packages/Main/src/Controls/PlanarControls.js packages/Main/src/Controls/StreetControls.js packages/Main/src/Utils/CameraUtils.js packages/Debug/src/Debug.js packages/Main/test/unit/globecontrol.js packages/Main/test/unit/globeview.js packages/Main/test/unit/cameraUtils.js test/functional/GlobeControls.js test/functional/CameraUtils.js
git add packages/Main/src/Core/View.js packages/Main/src/Controls/GlobeControls.js packages/Main/src/Controls/PlanarControls.js packages/Main/src/Controls/StreetControls.js packages/Main/src/Utils/CameraUtils.js packages/Debug/src/Debug.js packages/Main/test/unit/globecontrol.js packages/Main/test/unit/globeview.js packages/Main/test/unit/cameraUtils.js test/functional/GlobeControls.js test/functional/CameraUtils.js
git commit --no-verify -m "refactor(controls): pick the terrain with the CPU raycast

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3 : lecture GPU asynchrone et API de picking async (cœur)

**Files:**
- Create: `packages/Main/src/Renderer/PixelReadback.ts`
- Create: `packages/Main/test/unit/pixelreadback.js`
- Modify: `packages/Main/src/Renderer/c3DEngine.js` (`renderViewToBuffer` l. 211-230, `depthBufferRGBAValueToOrthoZ` l. 267-279, imports)
- Modify: `packages/Main/test/unit/bootstrap.js` (mock `readRenderTargetPixelsAsync`, l. ~438)
- Modify: `packages/Main/test/unit/c3dengine.js`
- Create: `test/functional/pages/render_view_to_buffer.html`
- Create: `test/functional/render_view_to_buffer.js`
- Modify: `packages/Main/src/Core/View.js` (`pickObjectsAt` l. ~755, `pickFeaturesAt` l. ~908, `readDepthBuffer` l. ~996, `getPickingPositionFromDepth` l. ~1038, champs privés l. ~139)
- Modify: `packages/Main/src/Core/Picking.js`
- Modify: `packages/Main/test/unit/view.js` (l. 67-74, 124-142)
- Create: `packages/Main/test/unit/picking.js`

**Interfaces:**
- Consumes : `packDepthToRGBAValues(v)` (`Renderer/Nodes/common/depthPacking.ts`) renvoie 4 flottants dans [0, 1]. `unpack1K(Vector4, factor?)` (`Renderer/LayeredMaterial`). `renderer.backend.isWebGPUBackend` (`true` sur WebGPU, `undefined` sur le backend WebGL et le mock).
- Produces :
  - `toBottomUpRows(raw: Uint8Array, width: number, height: number, topDown: boolean, out?: Uint8Array): Uint8Array` ;
  - `c3DEngine.renderViewToBuffer(view, zone?): Promise<Uint8Array>`, qui respecte le contrat des Global Constraints ;
  - `c3DEngine.depthBufferRGBAValueToOrthoZ(rgba, camera): number` : distance de vue `-viewZ` pour une caméra perspective en profondeur log, sinon z NDC ;
  - `View.readDepthBuffer(x, y, width, height, buffer?): Promise<Uint8Array>` ;
  - `View.getPickingPositionFromDepth(mouse?, target?): Promise<THREE.Vector3 | undefined>` ;
  - `View.pickObjectsAt(mouseOrEvt, radius?, where?): Promise<object[]>` ;
  - `View.pickFeaturesAt(mouseOrEvt, radius?, ...where): Promise<object>` ;
  - `Picking.pickTilesAt`, `Picking.pickPointsAt` et `Picking.pickObjectsAt` (mêmes paramètres) renvoient `Promise<Array>` ;
  - `Picking.raycastObjectsAt(view, viewCoords, object, target = []): Array`, synchrone (l'ancien chemin `radius === 0`).

Les `pickObjectsAt` des couches (`GeometryLayer`, `TiledGeometryLayer`, `PointCloudLayer`) renvoient déjà le résultat de `Picking` et deviennent donc asynchrones sans modification ; leur JSDoc, `OGC3DTilesLayer`, `StreetControls`, `TileDebug` et l'affinage de `GlobeControls` relèvent de la Task 4. Entre les deux tâches, `StreetControls` reçoit une promesse (`buildings.length` vaut `undefined` : branche sol, sans erreur).

Faits établis dans three r182, que l'implémenteur doit **vérifier par le test fonctionnel** et non supposer :
- WebGPU (`WebGPUTextureUtils.copyTextureToBuffer`) : `origin.y` part du haut, les lignes vont du haut vers le bas, et chaque ligne fait `ceil(width*4/256)*256` octets. Le buffer fait donc `(height-1)*stride + width*4` octets.
- WebGL (`WebGLTextureUtils.copyTextureToBuffer`) : `gl.readPixels(x, y, …)` a son origine en bas, les lignes vont du bas vers le haut, sans padding.
- Les deux émettent la copie de façon synchrone, avant leur premier `await`.
- Le scissor du render target (`renderViewToRenderTarget`, origine en bas) doit couvrir la zone lue sur les deux backends. Si le test montre le contraire sous WebGPU, corriger le scissor dans `renderViewToRenderTarget` et le signaler dans le rapport.

- [ ] **Step 1 : écrire les tests unitaires de `toBottomUpRows`**

`packages/Main/test/unit/pixelreadback.js` :

```js
import assert from 'assert';
import { toBottomUpRows } from 'Renderer/PixelReadback';

function rows(width, height, stride, topDown) {
    const raw = new Uint8Array((height - 1) * stride + width * 4).fill(255);
    for (let r = 0; r < height; r++) {
        const screenRowFromBottom = topDown ? height - 1 - r : r;
        for (let i = 0; i < width * 4; i++) {
            raw[r * stride + i] = screenRowFromBottom * 10 + (i % 4);
        }
    }
    return raw;
}

describe('toBottomUpRows', function () {
    it('keeps a WebGL readback (bottom-up, unpadded)', function () {
        const out = toBottomUpRows(rows(2, 3, 8, false), 2, 3, false);
        assert.deepEqual(Array.from(out), [0, 1, 2, 3, 0, 1, 2, 3, 10, 11, 12, 13, 10, 11, 12, 13, 20, 21, 22, 23, 20, 21, 22, 23]);
    });

    it('flips and unpads a WebGPU readback (top-down, 256-byte rows)', function () {
        const out = toBottomUpRows(rows(3, 2, 256, true), 3, 2, true);
        assert.equal(out.length, 24);
        assert.deepEqual(Array.from(out.slice(0, 12)), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
        assert.deepEqual(Array.from(out.slice(12)), [10, 11, 12, 13, 10, 11, 12, 13, 10, 11, 12, 13]);
    });

    it('reads a single row whatever its padding', function () {
        const out = toBottomUpRows(new Uint8Array([1, 2, 3, 4]), 1, 1, true);
        assert.deepEqual(Array.from(out), [1, 2, 3, 4]);
    });

    it('writes into the given buffer', function () {
        const target = new Uint8Array(4);
        assert.equal(toBottomUpRows(new Uint8Array([1, 2, 3, 4]), 1, 1, false, target), target);
    });
});
```

- [ ] **Step 2 : lancer le test et constater l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pixelreadback.js`
Expected : FAIL, le module `Renderer/PixelReadback` est introuvable.

- [ ] **Step 3 : implémenter `PixelReadback.ts`**

```ts
/**
 * Copies a GPU readback of `width` × `height` RGBA8 pixels into `out`, bottom
 * row first. The row stride is derived from `raw.length`, so the 256-byte row
 * alignment of WebGPU buffer copies is dropped.
 * @param raw - Data returned by `readRenderTargetPixelsAsync`.
 * @param width - Zone width in pixels.
 * @param height - Zone height in pixels.
 * @param topDown - `true` if `raw` starts with the top row (WebGPU backend).
 * @param out - Destination of at least `width * height * 4` bytes.
 * @returns `out`.
 */
export function toBottomUpRows(
    raw: Uint8Array,
    width: number,
    height: number,
    topDown: boolean,
    out: Uint8Array = new Uint8Array(width * height * 4),
): Uint8Array {
    const rowBytes = width * 4;
    const stride = height > 1 ? (raw.length - rowBytes) / (height - 1) : rowBytes;
    for (let row = 0; row < height; row++) {
        const src = (topDown ? height - 1 - row : row) * stride;
        out.set(raw.subarray(src, src + rowBytes), row * rowBytes);
    }
    return out;
}
```

- [ ] **Step 4 : relancer le test**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pixelreadback.js`
Expected : PASS (4 tests).

- [ ] **Step 5 : écrire les tests unitaires de `c3DEngine`**

1. Dans `packages/Main/test/unit/bootstrap.js`, remplacer le mock `readRenderTargetPixelsAsync() { }` par :

   ```js
   readRenderTargetPixelsAsync(target, x, y, width, height) {
       return Promise.resolve(new Uint8Array(4 * width * height));
   }
   ```

2. Ajouter à la fin du `describe('c3DEngine', …)` de `packages/Main/test/unit/c3dengine.js` (ajouter `import * as THREE from 'three';` et `import { packDepthToRGBAValues } from 'Renderer/Nodes/common/depthPacking';`) :

```js
    const toBytes = v => packDepthToRGBAValues(v).map(c => Math.round(c * 255));

    it('decodes three r182 logarithmic depth to the view distance', function () {
        const engine = new c3DEngine(new Renderer());
        engine.renderer.logarithmicDepthBuffer = true;
        const camera = new THREE.PerspectiveCamera(30, 1, 1, 1e7);
        const distance = 1234.5;
        const logDepth = Math.log2(distance / camera.near) / Math.log2(camera.far / camera.near);
        const decoded = engine.depthBufferRGBAValueToOrthoZ(toBytes(logDepth), camera);
        assert.ok(Math.abs(decoded - distance) / distance < 1e-3, `${decoded}`);
    });

    it('decodes non-logarithmic depth to NDC z for the camera coordinate system', function () {
        const engine = new c3DEngine(new Renderer());
        engine.renderer.logarithmicDepthBuffer = false;
        const camera = new THREE.PerspectiveCamera(30, 1, 1, 1000);
        camera.coordinateSystem = THREE.WebGLCoordinateSystem;
        assert.ok(Math.abs(engine.depthBufferRGBAValueToOrthoZ(toBytes(0.25), camera) + 0.5) < 1e-4);
        camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
        assert.ok(Math.abs(engine.depthBufferRGBAValueToOrthoZ(toBytes(0.25), camera) - 0.25) < 1e-4);
    });

    it('renderViewToBuffer issues the render and the read synchronously', async function () {
        const engine = new c3DEngine(new Renderer());
        const calls = [];
        engine.renderer.render = () => calls.push('render');
        const read = engine.renderer.readRenderTargetPixelsAsync.bind(engine.renderer);
        engine.renderer.readRenderTargetPixelsAsync = (...args) => { calls.push(['read', ...args.slice(1)]); return read(...args); };
        const view = { scene: new THREE.Scene(), camera: { camera3D: new THREE.PerspectiveCamera() } };
        const pending = engine.renderViewToBuffer(view, { x: 2, y: 3, width: 4, height: 5 });
        assert.deepEqual(calls, ['render', ['read', 2, engine.height - 8, 4, 5]]);
        const buffer = await pending;
        assert.equal(buffer.length, 4 * 4 * 5);
    });
```

Si le mock `Renderer` n'expose pas `render`, `getRenderTarget`, `setRenderTarget` ou `clear`, les ajouter au mock comme méthodes vides. `getRenderTarget` renvoie `null`.

- [ ] **Step 6 : lancer les tests et constater l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/c3dengine.js`
Expected : FAIL. Le décodage log est faux (ancienne formule `2/log2(far+1)`), le cas WebGPU renvoie `-0.5`, et la lecture appelle encore `readRenderTargetPixels`.

- [ ] **Step 7 : implémenter dans `c3DEngine.js`**

Ajouter `import { toBottomUpRows } from 'Renderer/PixelReadback';`. Remplacer `renderViewToBuffer` et `depthBufferRGBAValueToOrthoZ` :

```js
    /**
     * Renders the view and reads a zone of it back from the GPU. The render
     * and the copy are issued when this method is called; only the transfer
     * is awaited, so render modes changed around the call can be restored
     * before awaiting.
     *
     * @param {View} view - The view to render
     * @param {object} [zone] - partial zone to render
     * @param {number} zone.x - x (in view coordinate)
     * @param {number} zone.y - y (in view coordinate)
     * @param {number} zone.width - width of area to render (in pixels)
     * @param {number} zone.height - height of area to render (in pixels)
     * @param {Uint8Array} [zone.buffer] - destination buffer
     * @returns {Promise<Uint8Array>} 4 bytes per pixel. The first pixel in
     * the array is the bottom-left pixel.
     */
    async renderViewToBuffer(view, zone) {
        if (!zone) {
            zone = {
                x: 0,
                y: 0,
                width: this.width,
                height: this.height,
            };
        }

        zone.buffer = zone.buffer || new Uint8Array(4 * zone.width * zone.height);
        const topDown = this.renderer.backend.isWebGPUBackend === true;

        this.renderViewToRenderTarget(view, this.fullSizeRenderTarget, zone);

        const raw = await this.renderer.readRenderTargetPixelsAsync(
            this.fullSizeRenderTarget,
            zone.x,
            topDown ? zone.y : this.height - (zone.y + zone.height),
            zone.width,
            zone.height);

        return toBottomUpRows(raw, zone.width, zone.height, topDown, zone.buffer);
    }
```

```js
    depthBufferRGBAValueToOrthoZ(depthBufferRGBA, camera) {
        depthRGBA.fromArray(depthBufferRGBA).divideScalar(255.0);
        const depth = unpack1K(depthRGBA);

        if (this.renderer.logarithmicDepthBuffer && camera.isPerspectiveCamera) {
            // Inverse of three's viewZToLogarithmicDepth: depth = log2(-viewZ / near) / log2(far / near)
            const near = Math.max(camera.near, 1e-6);
            return near * (camera.far / near) ** depth;
        }
        return camera.coordinateSystem === THREE.WebGPUCoordinateSystem ? depth : depth * 2.0 - 1.0;
    }
```

Supprimer l'import `Capabilities` s'il ne sert plus dans le fichier.

- [ ] **Step 8 : relancer les tests unitaires**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/c3dengine.js test/unit/pixelreadback.js`
Expected : PASS.

- [ ] **Step 9 : écrire le test fonctionnel**

`test/functional/pages/render_view_to_buffer.html` : en-tête et importmap identiques à `test/functional/pages/tile_material.html` (lignes 1-22), puis :

```html
        <div id="viewerDiv"></div>
        <script type="module">
            import * as itowns from 'itowns';
            import * as THREE from 'three';

            const viewerDiv = document.getElementById('viewerDiv');
            const view = new itowns.View('EPSG:4978', viewerDiv);
            window.view = view;

            function half(color, y) {
                const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial({ color }));
                mesh.position.y = y;
                return mesh;
            }

            async function run() {
                const engine = view.mainLoop.gfxEngine;
                await engine.ready;
                view.renderer.setClearColor(0x000000, 0);
                const scene = new THREE.Scene();
                scene.add(half(0xff0000, 0.5), half(0x0000ff, -0.5));
                const camera3D = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
                camera3D.position.z = 1;
                camera3D.updateMatrixWorld();
                const fake = { scene, camera: { camera3D } };
                const H = engine.height;
                const W = engine.width;
                const mid = Math.floor(H / 2);
                const read = zone => engine.renderViewToBuffer(fake, zone).then(b => Array.from(b));

                const [top, bottom] = await Promise.all([
                    read({ x: 0, y: 0, width: 7, height: 3 }),
                    read({ x: W - 7, y: H - 3, width: 7, height: 3 }),
                ]);
                const straddle = await read({ x: 10, y: mid - 3, width: 5, height: 6 });
                window.readbackResult = {
                    backend: view.renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl',
                    top,
                    bottom,
                    straddleFirstRow: straddle.slice(0, 20),
                    straddleLastRow: straddle.slice(100, 120),
                };
            }
            run().catch((e) => { window.readbackError = `${e.stack || e}`; });
        </script>
    </body>
</html>
```

`test/functional/render_view_to_buffer.js` :

```js
import assert from 'assert';

const URL = 'test/functional/pages/render_view_to_buffer.html';
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

async function result() {
    await page.waitForFunction(() => window.readbackResult || window.readbackError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.readbackError, ...window.readbackResult }));
}

function all(bytes, rgba, count, label) {
    assert.equal(bytes.length, count * 4, `${label}: length`);
    for (let i = 0; i < bytes.length; i += 4) {
        assert.deepEqual(bytes.slice(i, i + 4), rgba, `${label}: pixel ${i / 4}`);
    }
}

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    all(res.top, RED, 21, 'top-left zone');
    all(res.bottom, BLUE, 21, 'bottom-right zone');
    all(res.straddleFirstRow, BLUE, 5, 'first row is the bottom row');
    all(res.straddleLastRow, RED, 5, 'last row is the top row');
}

describe('render_view_to_buffer', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('reads zones back on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('reads zones back on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
```

Les zones `top` et `bottom` sont lues par un `Promise.all` lancé sans `await` intermédiaire. Elles partagent `fullSizeRenderTarget` : si la copie n'était pas émise de façon synchrone, `top` contiendrait le rendu de `bottom`. La largeur impaire (7) produit des lignes paddées sous WebGPU.

- [ ] **Step 10 : lancer le test fonctionnel sur les deux backends**

Run : `npm run build && npx mocha -t 200000 --require test/hooks_functional.js test/functional/render_view_to_buffer.js && WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js test/functional/render_view_to_buffer.js`
Expected : PASS sans `WEBGPU` (cas WebGL 2 ; le cas WebGPU est sauté s'il n'y a pas d'adaptateur), et PASS avec `WEBGPU=1` sur les deux cas. Si le sens des lignes ou le scissor est faux sur un backend, corriger `renderViewToBuffer` ou `renderViewToRenderTarget`, jamais le test.

- [ ] **Step 11 : tests unitaires de l'API async**

1. Dans `packages/Main/test/unit/view.js` :
   - l. 70-72 : rendre le test `async`, puis écrire `const picked = await viewer.pickObjectsAt({ x: 10, y: 10 }, 4);` et `const pickedFrom = await viewer.getPickingPositionFromDepth({ x: 10, y: 10 });`. Garder les assertions existantes.
   - Remplacer les deux tests `readDepthBuffer` (l. 124-142) par :

```js
    it('read pixel with readDepthBuffer returns a pixel buffer', async () => {
        viewer.tileLayer = { level0Nodes: [] };
        const bufferPixel = await viewer.readDepthBuffer(0, 0, 1, 1);

        assert.equal(bufferPixel.length, 4);
    });

    it('readDepthBuffer restores tile layer state when the read throws', async () => {
        viewer.tileLayer = { level0Nodes: [], wireframe: true, opacity: 0.5, visible: false };
        const engine = viewer.mainLoop.gfxEngine;
        const original = engine.renderViewToBuffer;
        const error = new Error('depth read failed');
        engine.renderViewToBuffer = () => { throw error; };
        try {
            await assert.rejects(viewer.readDepthBuffer(0, 0, 1, 1), e => e === error);
        } finally {
            engine.renderViewToBuffer = original;
        }
        assert.equal(viewer.tileLayer.wireframe, true);
        assert.equal(viewer.tileLayer.opacity, 0.5);
        assert.equal(viewer.tileLayer.visible, false);
    });

    it('readDepthBuffer restores tile layer state before the read resolves', () => {
        viewer.tileLayer = { level0Nodes: [], wireframe: true, opacity: 0.5, visible: false };
        const engine = viewer.mainLoop.gfxEngine;
        const original = engine.renderViewToBuffer;
        engine.renderViewToBuffer = () => new Promise(() => {});
        try {
            viewer.readDepthBuffer(0, 0, 1, 1);
        } finally {
            engine.renderViewToBuffer = original;
        }
        assert.equal(viewer.tileLayer.wireframe, true);
        assert.equal(viewer.tileLayer.opacity, 0.5);
        assert.equal(viewer.tileLayer.visible, false);
    });
```

2. Créer `packages/Main/test/unit/picking.js` :

```js
import assert from 'assert';
import * as THREE from 'three';
import Picking from 'Core/Picking';

function fakeView(renderViewToBuffer) {
    const camera3D = new THREE.PerspectiveCamera();
    camera3D.updateMatrixWorld();
    return {
        camera: { camera3D, width: 100, height: 100 },
        camera3D,
        referenceCrs: 'EPSG:4978',
        mainLoop: { gfxEngine: { renderViewToBuffer, renderer: { getClearAlpha: () => 1, setClearAlpha() {} }, getWindowSize: () => new THREE.Vector2(100, 100) } },
        viewToNormalizedCoords: (c, t = new THREE.Vector2()) => t.set(c.x / 50 - 1, 1 - c.y / 50),
    };
}

describe('Picking', function () {
    it('pickPointsAt disables point picking before the read resolves', function () {
        const calls = [];
        const points = { isPoints: true, baseId: 1, material: { enablePicking: v => calls.push(v) } };
        const layer = { root: {}, object3d: { traverse: cb => cb(points) } };
        const view = fakeView(() => new Promise(() => {}));
        const pending = Picking.pickPointsAt(view, new THREE.Vector2(10, 10), 0, layer);
        assert.ok(pending instanceof Promise);
        assert.deepEqual(calls, [true, false]);
    });

    it('pickObjectsAt restores the clear alpha before the read resolves', function () {
        const alphas = [];
        const view = fakeView(() => new Promise(() => {}));
        view.mainLoop.gfxEngine.renderer.setClearAlpha = a => alphas.push(a);
        Picking.pickObjectsAt(view, new THREE.Vector2(10, 10), 2, new THREE.Object3D());
        assert.deepEqual(alphas, [0, 1]);
    });

    it('raycastObjectsAt is synchronous', function () {
        const view = fakeView(() => assert.fail('no GPU read'));
        const result = Picking.raycastObjectsAt(view, new THREE.Vector2(10, 10), new THREE.Object3D());
        assert.ok(Array.isArray(result));
    });
});
```

Run : `cd packages/Main && npm run base-test-unit -- test/unit/view.js test/unit/picking.js`
Expected : FAIL (`raycastObjectsAt` n'existe pas, `pickPointsAt` ne désactive le picking qu'après la lecture, `readDepthBuffer` ne restaure pas avant de rendre une promesse rejetée).

- [ ] **Step 12 : porter `Picking.js`**

- `screenCoordsToNodeId` devient `async`. Son unique `await` porte sur le résultat de `RenderMode.scope(…)`, qui renvoie la promesse de `renderViewToBuffer`. Le scope restaure les modes de façon synchrone dès que le callback retourne, donc avant la fin de la lecture.
- `pickTilesAt` devient `async` : `const _ids = await screenCoordsToNodeId(…)`, le reste est inchangé.
- `pickPointsAt` devient `async`. Restructurer ainsi :

```js
    async pickPointsAt(view, viewCoords, radius, layer, result = []) {
        if (!layer.root) {
            return;
        }

        const pickable = [];
        layer.object3d.traverse((o) => {
            if (o.isPoints && o.baseId) {
                pickable.push(o);
            }
        });

        pickable.forEach(o => o.material.enablePicking(true));
        let pending;
        try {
            pending = view.mainLoop.gfxEngine.renderViewToBuffer(
                { camera: view.camera, scene: layer.object3d },
                {
                    x: viewCoords.x - radius,
                    y: viewCoords.y - radius,
                    width: 1 + radius * 2,
                    height: 1 + radius * 2,
                });
        } finally {
            pickable.forEach(o => o.material.enablePicking(false));
        }
        const buffer = await pending;
```

  La suite garde le décodage des candidats tel quel. La boucle finale itère sur `pickable` (au lieu de `layer.object3d.traverse`), sans l'appel `enablePicking(false)`. La distance à la caméra utilise une position caméra capturée **avant** l'`await` (`const cameraWorld = view.camera3D.getWorldPosition(new THREE.Vector3())`).
- Extraire le chemin `radius === 0` dans une méthode exportée :

```js
    /**
     * Synchronous picking with a `THREE.Raycaster` through the given view
     * coordinates.
     * @param {View} view - The view.
     * @param {THREE.Vector2} viewCoords - Position in view coordinates.
     * @param {THREE.Object3D} object - Object to intersect (recursively).
     * @param {Array} [target=[]] - Receives the intersections.
     * @returns {Array} `target`.
     */
    raycastObjectsAt(view, viewCoords, object, target = []) {
        raycaster.setFromCamera(view.viewToNormalizedCoords(viewCoords, normalized), view.camera3D);
        for (const inter of raycaster.intersectObject(object, true)) {
            inter.layer = findLayerInParent(inter.object);
            target.push(inter);
        }
        return target;
    },
```

- `pickObjectsAt` devient `async` :
  - `radius === 0` : `return this.raycastObjectsAt(view, viewCoords, object, target);` (utiliser le nom de l'objet exporté si `this` n'est pas fiable, par exemple via une constante locale `const Picking = { … }; export default Picking;`) ;
  - sinon : avant l'appel, capturer `const center = view.viewToNormalizedCoords(viewCoords, new THREE.Vector2());`, `const camera = view.camera3D.clone();` et `const width = view.camera.width; const height = view.camera.height;` ;
  - appeler `renderViewToBuffer` entre `setClearAlpha(0)` et `setClearAlpha(origClearAlpha)` placé dans un `finally` ;
  - puis `const pixels = await pending;` ;
  - la boucle de raycast utilise `center`, `camera`, `width` et `height` à la place de `normalized`, `view.camera3D`, `view.camera.width` et `view.camera.height`, avec un `Vector2` local.

Aucun `await` avant l'appel à `renderViewToBuffer` dans ces trois fonctions.

- [ ] **Step 13 : porter `View.js`**

1. `readDepthBuffer` devient non-`async`, mais renvoie la promesse :

```js
    readDepthBuffer(x, y, width, height, buffer) {
        // (sauvegarde wireframe/opacity/visible identique)
        try {
            return RenderMode.scope(this.tileLayer.level0Nodes, RenderMode.MODES.DEPTH, () => g.renderViewToBuffer(
                { camera: this.camera, scene: this.tileLayer.object3d },
                { x, y, width, height, buffer },
            ));
        } catch (e) {
            return Promise.reject(e);
        } finally {
            // (restauration identique)
        }
    }
```

   JSDoc : `@param {Uint8Array} [buffer]` et `@returns {Promise<Uint8Array>}`, avec une phrase indiquant que l'état de la couche est restauré avant que la promesse se résolve.

2. `getPickingPositionFromDepth` devient `async`. Capturer avant tout `await` : `x = Math.floor(mouse.x)`, `y = Math.floor(mouse.y)`, `dim`, et `const camera = this.camera3D.clone();`. Ensuite :
   - vue en pause : stocker la lecture pleine taille dans un champ privé `#fullSizeDepthRead` (une promesse), créé quand `#fullSizeDepthBuffer.needsUpdate` est vrai (remettre `needsUpdate = false` au même moment). Puis `await this.#fullSizeDepthRead` et indexer comme aujourd'hui ;
   - sinon : `const buffer = await this.readDepthBuffer(x, y, 1, 1, new Uint8Array(4));`. Supprimer `#pixelDepthBuffer` s'il n'a plus d'usage.
   - Remplacer `Capabilities.isLogDepthBufferSupported() && this.camera3D.type == 'PerspectiveCamera'` par `g.renderer.logarithmicDepthBuffer && camera.isPerspectiveCamera`. Utiliser `camera` (le clone) à la place de `this.camera3D` dans tout le décodage. Retirer l'import `Capabilities` s'il ne sert plus.
   - JSDoc : `@returns {Promise<THREE.Vector3|undefined>}`, avec une phrase renvoyant vers `getPickingPositionFromRaycast` pour un résultat synchrone.

3. `pickObjectsAt` devient `async`. Copier les coordonnées : `const mouse = (mouseOrEvt instanceof Event) ? this.eventToViewCoords(mouseOrEvt, new THREE.Vector2()) : new THREE.Vector2(mouseOrEvt.x, mouseOrEvt.y);`. Émettre toutes les sources de façon synchrone, puis attendre :

```js
        const pending = [];
        for (const source of sources) {
            if (source.isAtmosphere) {
                continue;
            }
            if (source.isGeometryLayer) {
                if (!source.ready) {
                    console.warn('view.pickObjectAt : layer is not ready : ', source);
                    continue;
                }
                pending.push(source.pickObjectsAt(this, mouse, radius, []));
            } else {
                pending.push(Picking.pickObjectsAt(this, mouse, radius, source, []));
            }
        }
        const lists = await Promise.all(pending);
        return lists.flatMap(list => list || []);
```

   JSDoc : `@returns {Promise<object[]>}`, et l'exemple `const picked = await view.pickObjectsAt({ x, y });`.

4. `pickFeaturesAt` devient `async`. Copier `mouse` dans un `Vector2` local, puis émettre en parallèle, sans `await` intermédiaire :
   - `const pendingObjects = this.pickObjectsAt(mouse, radius, ...where);`
   - si `layers.length > 0` : `const pendingPosition = this.getPickingPositionFromDepth(mouse, new THREE.Vector3());` et `const pendingTiles = Picking.pickTilesAt(this, mouse, radius, this.tileLayer);`
   - puis `await`. Calculer `precisions` avant les `await` (`getPixelsToMeters` est synchrone).
   - Utiliser un `Coordinates` local (`new Coordinates(this.referenceCrs).setFromVector3(position)`) au lieu du module-level `coordinates`. Si `position` est `undefined`, ignorer le filtrage des features de tuiles et renvoyer `result` avec les seuls objets.
   - JSDoc : `@returns {Promise<object>}`, exemples avec `await`.

- [ ] **Step 14 : relancer les tests unitaires**

Run : `cd packages/Main && npm run test-unit`
Expected : PASS (toute la suite).

- [ ] **Step 15 : lint, typecheck, commit**

```bash
npx eslint packages/Main/src/Core/View.js packages/Main/src/Core/Picking.js packages/Main/test/unit/view.js packages/Main/test/unit/picking.js packages/Main/src/Renderer/c3DEngine.js packages/Main/src/Renderer/PixelReadback.ts packages/Main/test/unit/pixelreadback.js packages/Main/test/unit/c3dengine.js packages/Main/test/unit/bootstrap.js test/functional/render_view_to_buffer.js
npm run build && npm run typecheck
git add packages/Main/src/Core/View.js packages/Main/src/Core/Picking.js packages/Main/test/unit/view.js packages/Main/test/unit/picking.js packages/Main/src/Renderer/PixelReadback.ts packages/Main/src/Renderer/c3DEngine.js packages/Main/test/unit/pixelreadback.js packages/Main/test/unit/c3dengine.js packages/Main/test/unit/bootstrap.js test/functional/pages/render_view_to_buffer.html test/functional/render_view_to_buffer.js
git commit --no-verify -m "feat(core)!: read GPU buffers asynchronously and make GPU picking async

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

### Task 4 : couches, StreetControls, TileDebug et affinage de `GlobeControls`

**Files:**
- Modify: `packages/Main/src/Layer/GeometryLayer.js` (l. 257), `packages/Main/src/Layer/TiledGeometryLayer.js` (l. 202), `packages/Main/src/Layer/PointCloudLayer.ts` (l. 614), `packages/Main/src/Layer/OGC3DTilesLayer.js` (l. 631)
- Modify: `packages/Main/src/Controls/StreetControls.js` (l. 45)
- Modify: `packages/Main/src/Controls/GlobeControls.js` (`updateTarget` l. 694)
- Modify: `packages/Debug/src/TileDebug.js` (l. 36)
- Modify: `packages/Main/test/unit/globecontrol.js`

**Interfaces:**
- Consumes : `Picking.raycastObjectsAt(view, viewCoords, object, target = [])` et `View.getPickingPositionFromDepth(mouse?, target?): Promise<THREE.Vector3 | undefined>` (Task 3), `View.getPickingPositionFromRaycast` (Task 1).
- Produces : le `pickObjectsAt(view, coords, radius, target)` de chaque couche renvoie `Promise<Array>` (JSDoc à jour) ; `GlobeControls.updateTarget()` pose la cible par raycast CPU puis l'affine par la profondeur GPU si la caméra n'a pas bougé.

- [ ] **Step 1 : écrire le test d'affinage**

Dans `packages/Main/test/unit/globecontrol.js`, ajouter un stub asynchrone à côté du stub `getPickingPositionFromRaycast` (Task 2) :

```js
    viewer.getPickingPositionFromDepth = () => Promise.resolve(undefined);
```

   Puis ajouter le test :

```js
    it('refines the target with the GPU depth when the camera has not moved', async function () {
        controls.updateTarget();
        const cpuRange = controls.getRange();
        const refined = viewer.camera3D.position.clone().lerp(controls.getCameraTargetPosition(), 0.5);
        viewer.getPickingPositionFromDepth = () => Promise.resolve(refined.clone());
        controls.updateTarget();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(Math.abs(controls.getRange() - cpuRange / 2) < cpuRange * 1e-3, `${controls.getRange()} vs ${cpuRange / 2}`);
        viewer.getPickingPositionFromDepth = () => Promise.resolve(undefined);
        controls.updateTarget();
    });
```

Si `getRange()` ou `getCameraTargetPosition()` ne mesurent pas la distance caméra-cible dans ce dépôt, utiliser `controls.camera.position.distanceTo(controls.getCameraTargetPosition())`.

Run : `cd packages/Main && npm run base-test-unit -- test/unit/globecontrol.js`
Expected : FAIL, la cible n'est pas affinée.

- [ ] **Step 2 : couches, StreetControls, TileDebug, GlobeControls**

- `GeometryLayer.pickObjectsAt`, `TiledGeometryLayer.pickObjectsAt` et `PointCloudLayer.pickObjectsAt` : inchangés dans le corps (ils renvoient déjà le résultat de `Picking`, désormais une promesse). JSDoc : `@returns {Promise<Array>}`.
- `OGC3DTilesLayer.pickObjectsAt` : déclarer la méthode `async` (contrat uniforme), corps inchangé, JSDoc `@returns {Promise<Array>}`.
- `StreetControls.pick` l. 45 :
  `const buildings = buildingsLayer ? Picking.raycastObjectsAt(view, view.eventToViewCoords(event), buildingsLayer.object3d) : [];`
  avec `import Picking from 'Core/Picking';`. Le rayon `-1` produisait une zone vide (aucun résultat). La comparaison de distance qui suit est l'intention du code.
- `TileDebug.js` : rendre la fonction englobante `async`. Écrire `const picked = await view.tileLayer.pickObjectsAt(view, mouseOrEvt);` et ne pas changer les arguments. Mettre à jour sa JSDoc `@returns {Promise<TileMesh>}` et vérifier ses appelants dans `packages/Debug/src` : un appelant qui utilise la valeur de retour doit l'attendre.
- `GlobeControls.updateTarget` : après la mise à jour CPU actuelle, lancer l'affinage :

```js
    updateTarget() {
        // Check if the middle of the screen is on the globe (to prevent having a dark-screen bug if outside the globe)
        if (this.view.getPickingPositionFromRaycast(null, pickedPosition)) {
            this.#setTargetOnScreenCenter(pickedPosition);
            this.#refineTarget();
        }
    }

    #setTargetOnScreenCenter(point) {
        // (corps actuel du if : distance, targetPosition, positionObject, matrixWorldInverse, spherical)
    }

    #refineTarget() {
        const request = ++this.#targetRequest;
        const cameraMatrix = this.camera.matrixWorld.clone();
        this.view.getPickingPositionFromDepth(null, new THREE.Vector3()).then((refined) => {
            if (!refined || request !== this.#targetRequest || !cameraMatrix.equals(this.camera.matrixWorld)) {
                return;
            }
            this.#setTargetOnScreenCenter(refined);
        });
    }
```

  avec un champ `#targetRequest = 0;`. Si la classe n'utilise pas déjà de champs privés `#` et que le build les refuse, utiliser `_targetRequest` et des méthodes préfixées `_`. La promesse ne doit jamais être rejetée sans gestionnaire : ajouter `.catch(() => {})`.

- [ ] **Step 3 : relancer les tests unitaires**

Run : `cd packages/Main && npm run test-unit`
Expected : PASS (toute la suite).

Vérification : `grep -rn "renderViewToBuffer\|readDepthBuffer\|getPickingPositionFromDepth\|pickObjectsAt\|pickTilesAt\|pickPointsAt" packages/*/src`. Chaque appel restant doit être attendu (`await`/`.then`), renvoyé tel quel, ou porter sur `raycastObjectsAt`.

- [ ] **Step 4 : lint, typecheck, commit**

```bash
npx eslint packages/Main/src/Layer/GeometryLayer.js packages/Main/src/Layer/TiledGeometryLayer.js packages/Main/src/Layer/PointCloudLayer.ts packages/Main/src/Layer/OGC3DTilesLayer.js packages/Main/src/Controls/StreetControls.js packages/Main/src/Controls/GlobeControls.js packages/Debug/src/TileDebug.js packages/Main/test/unit/globecontrol.js
npm run build && npm run typecheck
git add packages/Main/src/Layer/GeometryLayer.js packages/Main/src/Layer/TiledGeometryLayer.js packages/Main/src/Layer/PointCloudLayer.ts packages/Main/src/Layer/OGC3DTilesLayer.js packages/Main/src/Controls/StreetControls.js packages/Main/src/Controls/GlobeControls.js packages/Debug/src/TileDebug.js packages/Main/test/unit/globecontrol.js
git commit --no-verify -m "feat(controls): refine the globe target with the GPU depth, await layer picking

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5 : exemples, démo et tests fonctionnels

**Files:**
- Modify: `examples/source_stream_wfs_3d.html:276`, `examples/source_stream_wfs_25d.html:349`, `examples/entwine_simple_loader.html:83`, `examples/potree_25d_map.html:133`, `examples/potree2_25d_map.html:98`, `examples/widgets_3dtiles_style.html:134`, `examples/vector_tile_3d_mesh_mapbox.html:159`, `examples/jsm/OGC3DTilesHelper.js:27`, `examples/jsm/plugins/FeatureToolTip.js:43`, `examples/demo/src/Services/FeaturePickerService.ts:66`, `examples/misc_custom_label.html:124`
- Modify: `test/functional/view_3d_map.js:19`, `test/functional/view_multiglobe.js:39`, `test/functional/misc_clamp_ground.js:40-44,72`, `test/functional/view_25d_map.js:50`
- Modify: `test/functional/view_3d_map.js` (nouveau cas CPU/GPU)

**Interfaces:**
- Consumes : l'API async des Tasks 3-4 et `getPickingPositionFromRaycast` (Task 1).
- Produces : aucun appel non attendu à l'API async dans `examples/` (hors `examples/demo/dist`, artefact de build) ni dans `test/functional/`.

- [ ] **Step 1 : porter les exemples**

- Appels `pickObjectsAt` et `pickFeaturesAt` : rendre le gestionnaire englobant `async` et préfixer l'appel par `await`. Exemple, `source_stream_wfs_3d.html` :

```js
                    var intersects = await view.pickObjectsAt(event, 3, 'WFS Building');
```

  et la fonction qui le contient devient `async function …`. Même schéma pour `OGC3DTilesHelper.js` : la fonction exportée devient `async`. Mettre à jour sa JSDoc et ses appelants dans `examples/`, qui doivent l'attendre.
- `FeatureToolTip.js` : `const features = await view.pickFeaturesAt.apply(view, [event, 3].concat(layersId));` dans un gestionnaire `async`. Le tooltip ne doit s'afficher que pour la position souris en cours : capturer un compteur avant l'`await` et ignorer le résultat si un mouvement plus récent est arrivé.
- `FeaturePickerService.ts` : `await` dans une méthode `async`. Ajuster le type de retour (`Promise<…>`) et les appelants dans `examples/demo/src`.
- `misc_custom_label.html:124` : position de terrain synchrone, `view.getPickingPositionFromRaycast(view.eventToViewCoords(event))`.

Vérification : `grep -rn "pickObjectsAt\|pickFeaturesAt\|getPickingPositionFromDepth\|readDepthBuffer" examples --include=*.html --include=*.js --include=*.ts | grep -v demo/dist` ne doit lister que des appels précédés de `await`.

- [ ] **Step 2 : porter les tests fonctionnels existants**

`page.evaluate` attend les promesses renvoyées :
- `view_3d_map.js:19` : `page.evaluate(async () => (await view.pickObjectsAt(…))…)`, en gardant l'expression complète du test ;
- `view_multiglobe.js:39` : `const pick = (await view.pickObjectsAt({ x: 200, y: 150 }))[0];` dans un callback `async` ;
- `misc_clamp_ground.js:40,44` : `await view.readDepthBuffer(...)` dans un callback `async`, et l. 72 : `(await view.getPickingPositionFromDepth()).distanceTo(...)` ;
- `view_25d_map.js:50` : `(await view.getPickingPositionFromDepth()).distanceTo(...)`.

- [ ] **Step 3 : écrire le test de cohérence CPU/GPU**

Ajouter à la fin du `describe` de `test/functional/view_3d_map.js` :

```js
    it('should pick the same terrain point on the CPU and the GPU', async () => {
        const res = await page.evaluate(async () => {
            const cpu = view.getPickingPositionFromRaycast();
            const gpu = await view.getPickingPositionFromDepth();
            return {
                gap: cpu && gpu ? cpu.distanceTo(gpu) : -1,
                distance: view.camera3D.position.distanceTo(cpu),
            };
        });
        assert.ok(res.gap >= 0, 'both pickings hit the terrain');
        assert.ok(res.gap < res.distance * 0.01, `CPU/GPU gap ${res.gap} m at ${res.distance} m`);
    });
```

Ajouter le même cas, avec le même code, dans `test/functional/view_25d_map.js` (vue plane avec élévation).

- [ ] **Step 4 : lancer les tests fonctionnels de picking sur les deux backends**

Run :

```bash
npm run build
F="test/functional/view_3d_map.js test/functional/view_25d_map.js test/functional/view_multiglobe.js test/functional/misc_clamp_ground.js test/functional/GlobeControls.js test/functional/CameraUtils.js test/functional/misc_colorlayer_visibility.js test/functional/render_view_to_buffer.js test/functional/tile_material.js"
npx mocha -t 200000 --require test/hooks_functional.js $F
WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js $F
```

Expected : PASS sur les deux backends. Un échec dont la cause est hors S4 (un exemple qui dépend d'un composant prévu pour S5–S7 : points, 3D Tiles, atmosphère, post-processing) est noté dans le rapport avec son message exact, sans correction. Un écart CPU/GPU supérieur à 1 % est un défaut de la Task 3 (décodage) ou de la Task 1 (raycast) : le diagnostiquer et corriger le code fautif.

- [ ] **Step 5 : lint, commit**

```bash
npx eslint examples/jsm/OGC3DTilesHelper.js examples/jsm/plugins/FeatureToolTip.js examples/demo/src/Services/FeaturePickerService.ts test/functional/view_3d_map.js test/functional/view_multiglobe.js test/functional/misc_clamp_ground.js test/functional/view_25d_map.js
git add examples/source_stream_wfs_3d.html examples/source_stream_wfs_25d.html examples/entwine_simple_loader.html examples/potree_25d_map.html examples/potree2_25d_map.html examples/widgets_3dtiles_style.html examples/vector_tile_3d_mesh_mapbox.html examples/jsm/OGC3DTilesHelper.js examples/jsm/plugins/FeatureToolTip.js examples/demo/src/Services/FeaturePickerService.ts examples/misc_custom_label.html test/functional/view_3d_map.js test/functional/view_multiglobe.js test/functional/misc_clamp_ground.js test/functional/view_25d_map.js
git commit --no-verify -m "refactor(examples): await the asynchronous picking API

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

Ajouter au `git add` tout autre fichier d'`examples/demo/src` modifié à cause des appelants.

---

### Task 6 : vérification de bout en bout (contrôleur)

**Files:** aucun (vérification). Un défaut trouvé ici repart dans une boucle de correction.

- [ ] **Step 1 : suites complètes**

Run : `npm run lint && cd packages/Main && npm run test-unit && cd ../.. && npm run build && npm run typecheck`
Expected : tout vert.

- [ ] **Step 2 : tests fonctionnels de picking sur les deux backends**

Relancer la commande de la Task 5 Step 4. Expected : PASS sur les deux backends.

- [ ] **Step 3 : contrôle visuel et coût du raycast**

1. Lancer `SCREENSHOT_FOLDER=/tmp/s4shots npx mocha -t 200000 --require test/hooks_functional.js test/functional/view_3d_map.js test/functional/view_25d_map.js`, une fois sans préfixe et une fois avec `WEBGPU=1`. Vérifier sur les captures que le globe et la vue 2.5D sont texturés, sans moiré.
2. Mesurer le coût du raycast dans `view_25d_map` : dans un test temporaire non commité, un `page.evaluate` mesure 100 appels de `view.getPickingPositionFromRaycast({ x, y })` répartis sur l'écran avec `performance.now()`. Noter la moyenne et le maximum. Au-delà de 5 ms en moyenne, consigner une Ruling (accepter, ou lancer une optimisation par `tileHint` de `DEMUtils`).
