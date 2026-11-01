# WebGPU S0 — Spikes de faisabilité — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lever, mesures à l'appui, les cinq inconnues techniques de la migration WebGPU avant d'écrire du code produit.

**Architecture:** Des pages de sonde jetables (`spikes/*.probe.js`) sont bundlées par une config webpack dédiée, servies en statique et pilotées par un script puppeteer. Chaque sonde publie un résultat JSON dans `window.__result`. Seul le rapport de conclusions est commité ; le code des sondes reste **jetable**.

**Tech Stack:** three r182 (`three/webgpu`, `three/tsl`), `3d-tiles-renderer@0.5.3`, `@takram/three-atmosphere@0.19.1` (`/webgpu`), webpack 5, puppeteer, Chrome.

**Spec:** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (sections 4.3, 5 — S0 —, 8)

## Global Constraints

- three : `^0.182.0`, sans montée de version.
- Renderer cible : `WebGPURenderer` (`three/webgpu`). La compatibilité WebGL correspond au backend WebGL2 de ce renderer (`forceWebGL: true` ou `navigator.gpu` absent).
- Code des sondes : jetable, dans `spikes/`, exclu de git via `.git/info/exclude`. Aucun fichier sous `packages/` n'est modifié.
- Seul livrable commité : `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md` (plus la spec si une décision change).
- Chaque sonde tourne sur **les deux backends** (`auto` = WebGPU si disponible, `--webgl` = WebGL2 forcé), sauf mention contraire.
- Machine de mesure : poste avec GPU, Chrome stable ≥ 121. Noter le GPU, l'OS et la version de Chrome dans le rapport.
- Aucune valeur inventée dans le rapport : uniquement des mesures brutes.

## File Structure

| Fichier | Rôle | Commité ? |
|---|---|---|
| `spikes/webpack.spike.mjs` | Config webpack, une entrée par `*.probe.js` | non |
| `spikes/index.html` | Page hôte, charge `dist/<probe>.js` selon `?probe=` | non |
| `spikes/common.js` | Renderer, nom de backend, publication du résultat, percentiles | non |
| `spikes/run.mjs` | Pilote puppeteer : ouvre, attend `__result`, capture | non |
| `spikes/ci.probe.js` | Spike E + test du harnais | non |
| `spikes/readback.probe.js` | Spike A | non |
| `spikes/tiles.probe.js` | Spike B | non |
| `spikes/points.probe.js` | Spike C | non |
| `spikes/atmosphere.probe.js` | Spike D | non |
| `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md` | Rapport | **oui** |

---

### Task 1: Harnais de sondes

**Files:**
- Create: `spikes/webpack.spike.mjs`, `spikes/index.html`, `spikes/common.js`, `spikes/run.mjs`, `spikes/ci.probe.js`
- Modify: `.git/info/exclude`

**Interfaces:**
- Produces (utilisé par les tâches 2 à 6) :
  - `createRenderer(options?: object): Promise<WebGPURenderer>` : canvas `#c` 800×600, `forceWebGL` lu depuis le paramètre d'URL `forceWebGL`, `await renderer.init()` déjà fait.
  - `backendName(renderer): 'webgpu' | 'webgl2'`
  - `report(result: object): void` : écrit `window.__result`.
  - `percentile(values: number[], p: number): number`
  - `nextFrame(): Promise<number>`
  - `params: URLSearchParams`
  - CLI : `node spikes/run.mjs <probe> [--webgl] [--headless] [--swiftshader] [--q=<query>] [--tag=<name>]`. Écrit le JSON sur stdout et dans `spikes/out/<tag>.json`, la capture dans `spikes/out/<tag>.png`. Le `tag` par défaut vaut `<probe>-<auto|webgl2>`.

- [ ] **Step 1: Exclure `spikes/` de git**

```bash
cd /Users/kevinetourneau/Git/itowns
echo "spikes/" >> .git/info/exclude
mkdir -p spikes/out
git status --short | grep spikes || echo "spikes ignored"
```

Expected : `spikes ignored`.

- [ ] **Step 2: Écrire la config webpack**

`spikes/webpack.spike.mjs` :

```js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const entry = Object.fromEntries(
    fs.readdirSync(__dirname)
        .filter(f => f.endsWith('.probe.js'))
        .map(f => [f.replace('.probe.js', ''), `./${f}`]),
);

export default {
    mode: 'development',
    devtool: false,
    context: __dirname,
    entry,
    output: { path: path.resolve(__dirname, 'dist'), filename: '[name].js' },
    resolve: { extensions: ['.js'] },
    performance: { hints: false },
};
```

- [ ] **Step 3: Écrire la page hôte**

`spikes/index.html` :

```html
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>spike</title>
<style>html,body{margin:0;background:#000}canvas{display:block}</style></head>
<body>
<canvas id="c" width="800" height="600"></canvas>
<script>
    const probe = new URLSearchParams(location.search).get('probe');
    const s = document.createElement('script');
    s.src = `dist/${probe}.js`;
    document.body.appendChild(s);
</script>
</body>
</html>
```

- [ ] **Step 4: Écrire les utilitaires communs**

`spikes/common.js` :

```js
import { WebGPURenderer } from 'three/webgpu';

export const params = new URLSearchParams(location.search);

export async function createRenderer(options = {}) {
    const canvas = document.getElementById('c');
    const renderer = new WebGPURenderer({
        canvas,
        antialias: true,
        forceWebGL: params.has('forceWebGL'),
        ...options,
    });
    renderer.setSize(800, 600, false);
    await renderer.init();
    return renderer;
}

export function backendName(renderer) {
    return renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
}

export function report(result) {
    window.__result = result;
}

export function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

export function nextFrame() {
    return new Promise(resolve => requestAnimationFrame(resolve));
}
```

- [ ] **Step 5: Écrire le pilote puppeteer**

`spikes/run.mjs` :

```js
import fs from 'node:fs';
import puppeteer from 'puppeteer';

const [probe, ...flags] = process.argv.slice(2);
const opt = name => flags.find(f => f.startsWith(`--${name}=`))?.slice(name.length + 3);
const forceWebGL = flags.includes('--webgl');
const headless = flags.includes('--headless');
const swiftshader = flags.includes('--swiftshader');
const extraQuery = opt('q');
const tag = opt('tag') || `${probe}-${forceWebGL ? 'webgl2' : 'auto'}`;

const args = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'];
if (swiftshader) { args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader'); }

const browser = await puppeteer.launch({
    headless: headless ? true : false,
    defaultViewport: { width: 800, height: 600 },
    args,
});
const page = await browser.newPage();
page.on('console', m => process.stderr.write(`[page:${m.type()}] ${m.text()}\n`));
page.on('pageerror', e => process.stderr.write(`[pageerror] ${e.message}\n`));

const query = [`probe=${probe}`, forceWebGL && 'forceWebGL', extraQuery].filter(Boolean).join('&');
await page.goto(`http://localhost:8765/spikes/index.html?${query}`);
await page.waitForFunction(() => window.__result !== undefined, { timeout: 300000 });
const result = await page.evaluate(() => window.__result);
await page.screenshot({ path: `spikes/out/${tag}.png` });
const json = JSON.stringify({ tag, query, ...result }, null, 2);
fs.writeFileSync(`spikes/out/${tag}.json`, json);
console.log(json);
await browser.close();
```

- [ ] **Step 6: Écrire la sonde E (backend obtenu), qui teste aussi le harnais**

`spikes/ci.probe.js` :

```js
import { createRenderer, backendName, report } from './common.js';

async function main() {
    const hasGpu = typeof navigator.gpu !== 'undefined';
    let adapter = null;
    if (hasGpu) {
        adapter = await navigator.gpu.requestAdapter();
    }
    const renderer = await createRenderer();
    report({
        userAgent: navigator.userAgent,
        navigatorGpu: hasGpu,
        adapter: adapter ? (adapter.info?.description || adapter.info?.vendor || 'unknown') : null,
        backend: backendName(renderer),
    });
}
main().catch(e => report({ error: String(e && e.stack || e) }));
```

- [ ] **Step 7: Construire et servir**

```bash
cd /Users/kevinetourneau/Git/itowns
npx webpack --config spikes/webpack.spike.mjs
python3 -m http.server 8765   # dans un terminal séparé, à la racine du dépôt
```

Expected : `compiled successfully`, et le fichier `spikes/dist/ci.js` existe.

- [ ] **Step 8: Vérifier le harnais sur les deux backends (poste avec GPU)**

```bash
node spikes/run.mjs ci
node spikes/run.mjs ci --webgl
```

Expected : `"backend": "webgpu"` puis `"backend": "webgl2"`, aucun `[pageerror]`. Si le premier appel renvoie `webgl2`, vérifier `chrome://gpu` avant de continuer : sans WebGPU sur le poste, les spikes ne mesurent qu'un seul backend.

Pas de commit.

---

### Task 2: Spike A — Latence de la lecture GPU→CPU asynchrone

**Question :** `readRenderTargetPixelsAsync` est-il assez rapide pour qu'un cache de profondeur décalé d'une frame suffise aux contrôles (décision H4) ?

**Critère de décision :** le cache est validé si, **sur les deux backends**, la lecture 1×1 a `framesLate.p95 ≤ 1` et `ms.p95 ≤ 16`. Sinon, le raycast CPU devient le chemin principal des contrôles et la lecture GPU sert d'affinage.

**Files:**
- Create: `spikes/readback.probe.js`

**Interfaces:**
- Consumes: `createRenderer`, `backendName`, `report`, `percentile`, `nextFrame` (Task 1).

- [ ] **Step 1: Écrire la sonde**

`spikes/readback.probe.js` :

```js
import * as THREE from 'three/webgpu';
import { createRenderer, backendName, report, percentile, nextFrame } from './common.js';

async function main() {
    const renderer = await createRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 1, 5000);
    camera.position.set(0, 0, 1500);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 2));
    const geometry = new THREE.BoxGeometry(20, 20, 20);
    const material = new THREE.MeshLambertNodeMaterial({ color: 0x88aaff });
    for (let i = 0; i < 2000; i++) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set((Math.random() - 0.5) * 1500, (Math.random() - 0.5) * 1000, (Math.random() - 0.5) * 1000);
        scene.add(mesh);
    }

    const rt = new THREE.RenderTarget(800, 600, { type: THREE.UnsignedByteType });

    // Boucle de rendu indépendante : sert d'horloge pour compter les frames de retard
    let frame = 0;
    let running = true;
    (async function loop() {
        while (running) {
            camera.position.x = Math.sin(frame / 60) * 200;
            renderer.render(scene, camera);
            frame++;
            await nextFrame();
        }
    }());

    async function measure(width, height, samples) {
        const ms = [];
        const late = [];
        for (let i = 0; i < samples; i++) {
            renderer.setRenderTarget(rt);
            renderer.render(scene, camera);
            renderer.setRenderTarget(null);
            const x = Math.floor(Math.random() * (800 - width));
            const y = Math.floor(Math.random() * (600 - height));
            const f0 = frame;
            const t0 = performance.now();
            await renderer.readRenderTargetPixelsAsync(rt, x, y, width, height);
            ms.push(performance.now() - t0);
            late.push(frame - f0);
            await nextFrame();
        }
        return {
            ms: { p50: percentile(ms, 0.5), p95: percentile(ms, 0.95), max: Math.max(...ms) },
            framesLate: { p50: percentile(late, 0.5), p95: percentile(late, 0.95), max: Math.max(...late) },
        };
    }

    for (let i = 0; i < 30; i++) { await nextFrame(); }
    const px1 = await measure(1, 1, 200);
    const px5 = await measure(5, 5, 200);
    const full = await measure(800, 600, 30);
    running = false;
    report({ backend: backendName(renderer), px1, px5, full });
}
main().catch(e => report({ error: String(e && e.stack || e) }));
```

- [ ] **Step 2: Construire et exécuter sur les deux backends**

```bash
npx webpack --config spikes/webpack.spike.mjs
node spikes/run.mjs readback
node spikes/run.mjs readback --webgl
```

Expected : `spikes/out/readback-auto.json` et `spikes/out/readback-webgl2.json` contiennent `px1`, `px5` et `full`, sans `error`.

- [ ] **Step 3: Noter résultats et décision**

Dans `spikes/out/findings-draft.md`, section « Spike A » : coller les deux JSON, appliquer le critère et écrire une phrase de recommandation pour S4.

---

### Task 3: Spike B — `3d-tiles-renderer` sous `WebGPURenderer`

**Question :** `3d-tiles-renderer@0.5.3` et les plugins utilisés par itowns (`GLTFStructuralMetadataExtension`, `GLTFMeshFeaturesExtension`, `GLTFCesiumRTCExtension`, `ImplicitTilingPlugin`, plus `DebugTilesPlugin` du package Debug) fonctionnent-ils avec `WebGPURenderer` ?

**Critère de décision :** compatible si, sur les deux backends et pour chacun des trois tilesets, `modelsLoaded > 0`, des tuiles sont visibles sur la capture et aucun `[pageerror]` n'apparaît. Lister chaque `console.error`. `TextureReadUtility` crée son **propre** `WebGLRenderer` interne : vérifier qu'il coexiste sans erreur avec le contexte WebGPU.

**Files:**
- Create: `spikes/tiles.probe.js`

**Interfaces:**
- Consumes: `createRenderer`, `backendName`, `report`, `params`, `nextFrame` (Task 1).

- [ ] **Step 1: Écrire la sonde**

`spikes/tiles.probe.js` :

```js
import * as THREE from 'three/webgpu';
import { TilesRenderer } from '3d-tiles-renderer';
import {
    GLTFExtensionsPlugin,
    GLTFStructuralMetadataExtension,
    GLTFMeshFeaturesExtension,
    GLTFCesiumRTCExtension,
    DebugTilesPlugin,
} from '3d-tiles-renderer/plugins';
import { ImplicitTilingPlugin } from '3d-tiles-renderer/core/plugins';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createRenderer, backendName, report, params, nextFrame } from './common.js';

const TILESETS = {
    lyon: 'https://raw.githubusercontent.com/iTowns/iTowns2-sample-data/refs/heads/master/3DTiles/lyon1-4978/tileset.json',
    sete: 'https://raw.githubusercontent.com/iTowns/iTowns2-sample-data/master/pointclouds/pnts-sete-2021-0756_6256/tileset.json',
    lille: 'https://webimaging.lillemetropole.fr/externe/maillage/2020_mel_5cm/tileset.json',
};

async function main() {
    const errors = [];
    const origError = console.error;
    console.error = (...a) => { errors.push(a.map(String).join(' ')); origError(...a); };

    const set = params.get('set') || 'lyon';
    const renderer = await createRenderer({ logarithmicDepthBuffer: true });
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 3));
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 1, 1e7);

    const tiles = new TilesRenderer(TILESETS[set]);
    const dracoLoader = new DRACOLoader().setDecoderPath('https://unpkg.com/three@0.182.0/examples/jsm/libs/draco/');
    const ktxLoader = new KTX2Loader().setTranscoderPath('https://unpkg.com/three@0.182.0/examples/jsm/libs/basis/');
    await ktxLoader.detectSupportAsync(renderer);
    tiles.registerPlugin(new GLTFExtensionsPlugin({
        dracoLoader,
        ktxLoader,
        plugins: [
            p => new GLTFStructuralMetadataExtension(p),
            p => new GLTFMeshFeaturesExtension(p),
            p => new GLTFCesiumRTCExtension(p),
        ],
    }));
    tiles.registerPlugin(new ImplicitTilingPlugin());
    if (params.has('debug')) { tiles.registerPlugin(new DebugTilesPlugin({ displayBoxBounds: true })); }

    let modelsLoaded = 0;
    tiles.addEventListener('load-model', () => { modelsLoaded++; });
    tiles.addEventListener('load-tile-set', () => {
        const sphere = new THREE.Sphere();
        tiles.getBoundingSphere(sphere);
        const up = sphere.center.clone().normalize();
        camera.position.copy(sphere.center).addScaledVector(up, sphere.radius * 1.5);
        camera.up.copy(up);
        camera.lookAt(sphere.center);
    });
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    scene.add(tiles.group);

    const start = performance.now();
    while (performance.now() - start < 30000) {
        camera.updateMatrixWorld();
        tiles.update();
        renderer.render(scene, camera);
        await nextFrame();
    }
    report({ backend: backendName(renderer), set, debug: params.has('debug'), modelsLoaded, errors });
}
main().catch(e => report({ error: String(e && e.stack || e) }));
```

Si webpack ne résout pas `3d-tiles-renderer/plugins`, utiliser `3d-tiles-renderer/three/plugins` (les deux chemins sont déclarés dans `exports`).

- [ ] **Step 2: Exécuter les 6 combinaisons puis le plugin debug**

```bash
npx webpack --config spikes/webpack.spike.mjs
for set in lyon sete lille; do
  node spikes/run.mjs tiles         --q=set=$set --tag=tiles-$set-auto
  node spikes/run.mjs tiles --webgl --q=set=$set --tag=tiles-$set-webgl2
done
node spikes/run.mjs tiles --q='set=lyon&debug' --tag=tiles-lyon-debug-auto
```

Expected : 7 JSON dans `spikes/out/tiles-*.json`, sans `error`, avec `modelsLoaded > 0`.

- [ ] **Step 3: Vérifier les captures et noter les conclusions**

Ouvrir `spikes/out/tiles-*.png`. Pour chaque tileset et chaque backend, noter : tuiles visibles (oui/non), `modelsLoaded`, `errors`. Sur `sete` (`.pnts`), le `PointsMaterial` de three est converti en `PointsNodeMaterial`, avec des points de 1 px. Ce n'est pas bloquant, puisque iTowns le remplace par son propre matériau (S5). Dans le brouillon, section « Spike B » : verdict, plugins incompatibles et action proposée pour S7 (garder 0.5.3, monter de version ou remplacer un plugin).

---

### Task 4: Spike C — Performance des points

**Question :** sur WebGL2, combien coûtent les points dimensionnés via `PointsNodeMaterial.sizeNode` (quads instanciés) par rapport au `gl_PointSize` actuel (`WebGLRenderer` + `PointsMaterial`) ?

**Critère de décision :** acceptable si, à 5 M de points, le FPS de `node` sur WebGL2 atteint au moins 70 % du FPS de `classic`. En dessous, S5 doit prévoir une optimisation, par exemple des points de 1 px sans `sizeNode` quand la taille vaut ≤ 1.

**Files:**
- Create: `spikes/points.probe.js`

**Interfaces:**
- Consumes: `createRenderer`, `backendName`, `report`, `params`, `percentile`, `nextFrame` (Task 1).

- [ ] **Step 1: Écrire la sonde**

`spikes/points.probe.js` :

```js
import * as THREE from 'three/webgpu';
import { WebGLRenderer, PointsMaterial } from 'three';
import { float } from 'three/tsl';
import { createRenderer, backendName, report, params, percentile, nextFrame } from './common.js';

function makeGeometry(n) {
    const pos = new Float32Array(n * 3);
    const col = new Uint8Array(n * 3);
    for (let i = 0; i < n * 3; i++) {
        pos[i] = (Math.random() - 0.5) * 1000;
        col[i] = Math.random() * 255;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    return g;
}

async function main() {
    const n = Number(params.get('n') || 5e6);
    const mode = params.get('mode') || 'node';
    let renderer;
    let material;
    if (mode === 'classic') {
        renderer = new WebGLRenderer({ canvas: document.getElementById('c'), antialias: true });
        renderer.setSize(800, 600, false);
        material = new PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true });
    } else {
        renderer = await createRenderer();
        material = new THREE.PointsNodeMaterial({ vertexColors: true, sizeAttenuation: false });
        material.sizeNode = float(3);
    }
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 1, 5000);
    scene.add(new THREE.Points(makeGeometry(n), material));

    const frameMs = [];
    let last = performance.now();
    for (let i = 0; i < 400; i++) {
        camera.position.set(Math.sin(i / 100) * 1200, 300, Math.cos(i / 100) * 1200);
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
        await nextFrame();
        const now = performance.now();
        if (i >= 50) { frameMs.push(now - last); }
        last = now;
    }
    const avg = frameMs.reduce((a, b) => a + b, 0) / frameMs.length;
    report({
        mode,
        backend: mode === 'classic' ? 'webgl-classic' : backendName(renderer),
        n,
        fps: 1000 / avg,
        frameMs: { p50: percentile(frameMs, 0.5), p95: percentile(frameMs, 0.95) },
    });
}
main().catch(e => report({ error: String(e && e.stack || e) }));
```

- [ ] **Step 2: Exécuter les trois configurations à 1 M et 5 M points**

```bash
npx webpack --config spikes/webpack.spike.mjs
for n in 1000000 5000000; do
  node spikes/run.mjs points         --q="n=$n&mode=classic" --tag=points-$n-classic
  node spikes/run.mjs points         --q="n=$n&mode=node"    --tag=points-$n-node-auto
  node spikes/run.mjs points --webgl --q="n=$n&mode=node"    --tag=points-$n-node-webgl2
done
```

Expected : 6 JSON sans `error`. Vérifier sur les captures que les points `node` font bien 3 px. S'ils font 1 px, `sizeNode` est ignoré sur `THREE.Points` en r182 : S5 devra alors passer à `THREE.Sprite` instancié (`count = n`). Refaire la mesure dans ce mode et noter les deux résultats.

- [ ] **Step 3: Noter résultats et décision**

Dans le brouillon, section « Spike C » : tableau des FPS (classic / node-auto / node-webgl2 × 1 M / 5 M), ratio par rapport à classic, verdict, et recommandation pour S5.

---

### Task 5: Spike D — Atmosphère takram `/webgpu` et `PostProcessing`

**Question 1 :** `@takram/three-atmosphere@0.19.1/webgpu` (`AtmosphereContext`, `skyBackground`, `aerialPerspective`) tourne-t-il sur les deux backends avec three r182 ?
**Question 2 :** `PostProcessing` + `pass()` (`three/webgpu`, `three/tsl`) peut-il remplacer `EffectComposer` (pmndrs) pour chaîner le rendu de la scène et un effet plein écran ?

**Critère de décision :** viable si les deux scènes s'affichent sur les deux backends sans `[pageerror]`, avec un ciel non noir sur la capture.

**Files:**
- Create: `spikes/atmosphere.probe.js`

**Interfaces:**
- Consumes: `createRenderer`, `backendName`, `report`, `params`, `nextFrame` (Task 1).

- [ ] **Step 1: Écrire la sonde**

`spikes/atmosphere.probe.js` :

```js
import * as THREE from 'three/webgpu';
import { context, pass } from 'three/tsl';
import { getECIToECEFRotationMatrix, getSunDirectionECI } from '@takram/three-atmosphere';
import { AtmosphereContext, aerialPerspective, skyBackground } from '@takram/three-atmosphere/webgpu';
import { createRenderer, backendName, report, params, nextFrame } from './common.js';

async function main() {
    const renderer = await createRenderer({ logarithmicDepthBuffer: true });
    const scene = new THREE.Scene();
    // Caméra ECEF à 2 km au-dessus de Lyon
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 10, 1e7);
    const lyon = new THREE.Vector3(4468000, 378000, 4511000);
    const up = lyon.clone().normalize();
    camera.position.copy(lyon).addScaledVector(up, 2000);
    camera.up.copy(up);
    camera.lookAt(lyon.clone().add(new THREE.Vector3(0, 100000, 0)));

    const atmosphereContext = new AtmosphereContext();
    atmosphereContext.camera = camera;
    renderer.contextNode = context({ ...renderer.contextNode.value, getAtmosphere: () => atmosphereContext });
    const date = new Date('2026-06-21T08:00:00Z');
    const m = getECIToECEFRotationMatrix(date, atmosphereContext.matrixECIToECEF.value);
    getSunDirectionECI(date, atmosphereContext.sunDirectionECEF.value).applyMatrix4(m);

    const ground = new THREE.Mesh(
        new THREE.SphereGeometry(6371000, 256, 128),
        new THREE.MeshLambertNodeMaterial({ color: 0x556b2f }),
    );
    scene.add(ground, new THREE.DirectionalLight(0xffffff, 3));

    const usePost = params.get('scene') === 'post';
    let post = null;
    if (usePost) {
        post = new THREE.PostProcessing(renderer);
        const scenePass = pass(scene, camera, { samples: 0 });
        post.outputNode = aerialPerspective(scenePass.getTextureNode('output'), scenePass.getTextureNode('depth'));
    } else {
        scene.backgroundNode = skyBackground();
    }

    for (let i = 0; i < 120; i++) {
        if (post) { post.render(); } else { renderer.render(scene, camera); }
        await nextFrame();
    }
    report({ backend: backendName(renderer), scene: usePost ? 'aerialPerspective+PostProcessing' : 'skyBackground' });
}
main().catch(e => report({ error: String(e && e.stack || e) }));
```

La sonde suit l'API documentée par takram 0.19.1. Si une signature diffère (par exemple les arguments de `aerialPerspective`), lire `node_modules/@takram/three-atmosphere/types/webgpu/*.d.ts`, corriger la sonde, puis noter l'écart dans le brouillon.

- [ ] **Step 2: Exécuter les 4 combinaisons**

```bash
npx webpack --config spikes/webpack.spike.mjs
for s in sky post; do
  node spikes/run.mjs atmosphere         --q=scene=$s --tag=atmo-$s-auto
  node spikes/run.mjs atmosphere --webgl --q=scene=$s --tag=atmo-$s-webgl2
done
```

Expected : 4 JSON sans `error`, et des captures avec un ciel non noir. Si webpack ne résout pas `@takram/three-geospatial/webgpu`, c'est un résultat à noter (dépendance à ajouter en S7). Ne pas modifier `package.json` dans ce spike.

- [ ] **Step 3: Noter résultats et décision**

Dans le brouillon, section « Spike D » : verdict pour chaque question et chaque backend, écarts visuels, et recommandations pour S6 (`PostProcessing`) et S7 (`RealisticSky`).

---

### Task 6: Spike E — Backend disponible en CI

**Question :** les tests fonctionnels (puppeteer headless avec `--use-angle=swiftshader`, cf. `test/hooks_functional.js`) peuvent-ils exercer le backend WebGPU, ou seulement WebGL2 ?

**Critère de décision :** si `backend === 'webgpu'` en headless SwiftShader et que la capture du rendu n'est pas noire, la CI teste les deux backends. Sinon, la CI couvre WebGL2 et le backend WebGPU est validé manuellement à chaque sous-projet.

**Files:**
- Aucun (réutilise `spikes/ci.probe.js` et `spikes/readback.probe.js`).

- [ ] **Step 1: Exécuter en mode CI**

```bash
node spikes/run.mjs ci --headless --swiftshader --tag=ci-headless-swiftshader
node spikes/run.mjs ci --headless --tag=ci-headless
```

Expected : deux JSON. Noter `navigatorGpu`, `adapter` et `backend`.

- [ ] **Step 2: Si WebGPU est obtenu, vérifier qu'il rend réellement**

```bash
node spikes/run.mjs readback --headless --swiftshader --tag=readback-headless-swiftshader
```

Expected : JSON sans `error`, capture non noire.

- [ ] **Step 3: Noter le verdict**

Dans le brouillon, section « Spike E » : flags Chrome exacts qui donnent WebGPU (s'il y en a) et recommandation pour `test/hooks_functional.js`.

---

### Task 7: Rapport de conclusions et mise à jour de la spec

**Files:**
- Create: `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md`
- Modify (seulement si une décision change le design) : `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md`

- [ ] **Step 1: Rédiger le rapport à partir du brouillon**

Structure obligatoire :

```markdown
# WebGPU S0 — Conclusions des spikes

- Date, machine (GPU, OS), version de Chrome, commit itowns
- Code de sonde jetable, non commité

## Synthèse
| Spike | Question | Verdict (OK / OK avec réserve / KO) | Impact sur le design |
|---|---|---|---|
| A | Lecture async pour les contrôles | | |
| B | 3d-tiles-renderer | | |
| C | Perf des points sur WebGL2 | | |
| D | Atmosphère takram + PostProcessing | | |
| E | WebGPU en CI | | |

## Spike A — Lecture asynchrone
(JSON bruts, critère, verdict, recommandation)
## Spike B — 3d-tiles-renderer
## Spike C — Points
## Spike D — Atmosphère et post-traitement
## Spike E — CI

## Changements à apporter à la spec
(liste, ou « aucun »)
```

Remplir chaque cellule et chaque section avec les mesures du brouillon.

- [ ] **Step 2: Répercuter les décisions dans la spec**

Pour chaque verdict « KO » ou « OK avec réserve » qui change le design, mettre à jour la section concernée de la spec : 4.3 (picking) pour A, la ligne S7 pour B et D, S5 pour C, la section 8 (tests) pour E. Si rien ne change, ne pas toucher la spec.

- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md
git commit -m "docs: record WebGPU S0 spike findings" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

- [ ] **Step 4: Nettoyer**

Arrêter `python3 -m http.server`. Garder `spikes/` en local jusqu'à la fin de S1, puis exécuter `rm -rf spikes`.
