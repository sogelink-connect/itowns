# WebGPU S6 — Post-process des nuages de points (EDL, HQ Splats) en TSL — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** l'Eye-Dome Lighting et les High-Quality Splats des nuages de points fonctionnent avec `WebGPURenderer` sur les deux backends, avec le même rendu qu'en GLSL et les mêmes réglages dans le GUI de debug (`PointCloudDebug`), sans la dépendance `postprocessing` (pmndrs) dans `PointCloudRenderer` et ses passes.

**Architecture :**
- Les shaders plein écran deviennent des nœuds TSL purs dans `Renderer/Nodes/postprocessing/{edl,hqSplats}.ts`. Chaque nœud est appliqué par un `QuadMesh` de `three/webgpu` (le mécanisme interne de `PostProcessing`) dont le `NodeMaterial` reçoit `fragmentNode` et `depthNode`.
- `PointCloudRenderer` enchaîne lui-même les rendus de scène dans des `RenderTarget`, comme le faisaient les `LambdaPass` pmndrs :
  1. les couches non-nuage sont rendues dans une cible scène (couleur + `DepthTexture`) ;
  2. on bascule la visibilité, puis les nuages sont rendus dans la cible de l'EDL, ou dans les deux sous-passes HQ par échange de matériaux ;
  3. un composite plein écran écrit le résultat dans la cible de sortie (`null` = canvas).
- `PassNode`/`pass()` ne servent pas : ils rendent toute la scène d'un bloc, sans point d'insertion pour basculer la visibilité ou échanger les matériaux entre deux rendus.
- `c3DEngine` crée toujours le `PointCloudRenderer` et ne l'utilise que si l'EDL ou les HQ Splats sont activés ; sinon le rendu direct de S5 est inchangé. `c3DEngine.composer` reste `null` jusqu'à S7.
- `PointsMaterial` gagne une variante `hqPass` (`'none' | 'depth' | 'weighted'`) qui remplace les defines GLSL `HQ_DEPTH_PASS`/`HQ_WEIGHTED` et la propriété inerte `defines`.

**Tech Stack :** three r182 (`three/webgpu` : `QuadMesh`, `NodeMaterial`, `RenderTarget`, `DepthTexture` ; `three/tsl` : `texture`, `screenUV`, `perspectiveDepthToViewZ`, `viewZToOrthographicDepth`, `select`, `Fn`), TypeScript, mocha + babel (unit), puppeteer (functional).

**Spec :** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (§4.1, §4.3-6, §5 — S6 —, §6 formats float, §7).

## Global Constraints

- Branche `feat/webgpu` (worktree `.worktrees/webgpu`). Ne pas pousser ni merger dans `master` avant la fin de S8.
- three `^0.182.0`. Classes du cœur depuis `'three'`, NodeMaterials/`QuadMesh`/`RenderTarget` depuis `'three/webgpu'`, fonctions TSL depuis `'three/tsl'`.
- Spec §4.3-6 : « EDL et HQ Splats sont réécrits avec `PostProcessing` + `pass(scene, camera)` + nœuds TSL. La détection des formats float passe par les features du backend, avec repli half-float. »
- Spec §4.1 : nœuds dans `Renderer/Nodes/postprocessing/edl.ts` et `Renderer/Nodes/postprocessing/hqSplats.ts`, fonctions TSL pures, testables isolément.
- Spec §6 : « Formats float non supportés (EDL/HQ Splats) : repli half-float, sinon la passe est désactivée avec un `console.warn`, comme aujourd'hui. »
- Parité avec le GLSL actuel (`EDLShader.ts`, `HQSplatsShader.ts`, `PointsVS/FS.glsl` blocs `HQ_*`) :
  - EDL : `exp(-mean(max(0, logD - logD(voisin))) * 300 * edlStrength)` ;
  - noyau de 8 directions sur le cercle ;
  - `edlStrength` 0,7 et `kernelRadius` 1,5 par défaut ;
  - `logD = log2(max(linéaire, 1e-7))`, linéaire via `perspectiveDepthToViewZ`/`viewZToOrthographicDepth` en perspective, profondeur brute en orthographique ;
  - poids HQ `pow(max(0, 1 - 2·|uv - 0,5|), 1,5)` ;
  - pré-passe de profondeur gonflée de `2·rayon` (rayon monde = `taille·spacing·1,7 / 2^lod · 0,5`, en ADAPTIVE perspective seulement, sinon 0) ;
  - normalisation `rgb / a` ;
  - discard des points d'alpha ≤ 0 dans les deux sous-passes HQ.
- API publique conservée pour le GUI de debug :
  - `gfxEngine.pointCloudRenderer.edlPass.{enabled, strength, kernelRadius}` ;
  - `gfxEngine.pointCloudRenderer.hqSplatsPass.enabled`.
  - EDL et HQ sont désactivés par défaut, et HQ intègre l'EDL quand les deux sont actifs.
- Hors périmètre :
  - S7 : `RealisticSky`/`SkyController` (qui testent `Boolean(composer)`, d'où `composer = null`), et donc le retrait de la dépendance `postprocessing` de `package.json`.
  - S8 : suppression des `.glsl`.
  - Pré-existant, non corrigé : `examples/pointcloud_loader_globe.html` importe `./jsm/postprocessing/EDLPass.js`, qui n'existe pas non plus sur `master`.
- Tests unitaires verts après **chaque** commit : `cd packages/Main && npm run test-unit`. Un fichier : `cd packages/Main && npm run base-test-unit -- test/unit/<f>.js`.
- Tests fonctionnels :
  - Construire avec `NODE_ENV=production npx webpack` (racine) : `npm run build` échoue sur des erreurs pré-existantes de `examples/demo`.
  - Lancer `npx mocha -t 200000 --require test/hooks_functional.js test/functional/<f>.js`, puis la même commande préfixée par `WEBGPU=1`.
  - Le navigateur par défaut ne dessine pas : `enableGLForTest()` est obligatoire.
- `npx eslint <fichiers>` propre. `npx tsc --noEmit -p packages/Main` sans nouvelle erreur. `npm run doclint` propre : jsdoc ne lit pas `{import('x').Y}` ni `{(A|B)[]}`.
- Pas de commentaire superflu. Commits conventionnels, `git commit --no-verify`, `git add` de chemins explicites, pied `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

1. **Exception au milieu d'une passe** (shader qui ne compile pas, cible perdue) : les couches ne doivent rester ni cachées ni avec un matériau HQ. → Task 3 et Task 4, tests `restaure la visibilité si le rendu lève` et `restaure les matériaux si le rendu lève` (`try/finally`).
2. **Redimensionnement et pixel ratio** : les cibles suivent la taille du *drawing buffer* (CSS × `getPixelRatio()`), sinon l'EDL est flou et décalé sur un écran HiDPI. → Task 3, test `setSize suit le pixel ratio`.
3. **Inversion verticale entre backends** : un composite qui échantillonne la cible à l'envers passe sur un backend et casse l'autre. → Task 3, cas fonctionnel `occlusion` avec un plan qui ne couvre que la moitié haute.
4. **Caméra orthographique** (vues planes `potree_25d_map`) et perspective : la profondeur linéaire diffère. → Task 1, test `linearDepth choisit selon perspective`, et Task 3, cas `flat` en orthographique et en perspective.
5. **Double conversion d'espace couleur** : avec une force EDL de 0, la sortie doit être identique au rendu sans EDL. → Task 3, cas `strength0`, et Task 4, cas `single`.

---

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Renderer/Nodes/postprocessing/edl.ts` | Create | `generateKernel`, `linearDepth`, `edlShade`, `edlComposite` |
| `packages/Main/src/Renderer/Nodes/postprocessing/hqSplats.ts` | Create | `hqNormalize` |
| `packages/Main/test/unit/nodes_postprocessing.js` | Create | Tests de structure des nœuds |
| `packages/Main/src/Renderer/Nodes/points/size.ts` | Modify | `pointRadiusNode` |
| `packages/Main/src/Renderer/Nodes/points/shape.ts` | Modify | `splatWeight` |
| `packages/Main/src/Renderer/PointsMaterial.js` | Modify | Variante `hqPass`, suppression de `defines` |
| `packages/Main/src/Renderer/Postprocessing/HQSplatsMaterials.ts` | Modify | `hqPass` à la place de `defines` |
| `packages/Main/src/Renderer/Postprocessing/EDLPass.ts` | Rewrite | Passe EDL sans pmndrs |
| `packages/Main/src/Renderer/Postprocessing/HQSplatsPass.ts` | Rewrite | Passe HQ sans pmndrs, détection float |
| `packages/Main/src/Renderer/Postprocessing/EDLShader.ts`, `HQSplatsShader.ts` | Delete | Remplacés par les nœuds |
| `packages/Main/src/Renderer/PointCloudRenderer.ts` | Rewrite | Enchaînement des rendus |
| `packages/Main/src/Renderer/c3DEngine.js` | Modify | Création, `renderView`, resize, dispose, chaînage de la `renderObjectFunction` |
| `packages/Main/src/Renderer/PointSprites.ts` | Modify | Chaînage + chemin chaud sans allocation |
| `packages/Main/test/unit/{pointcloudrenderer,c3dengine,pointsmaterial,pointsprites}.js` | Create/Modify | Tests |
| `test/functional/pages/points_postprocessing.html`, `test/functional/points_postprocessing.js` | Create | Contrôle au pixel sur les deux backends |

---

### Task 1 : nœuds TSL de l'EDL et de la normalisation HQ

**Files:**
- Create: `packages/Main/src/Renderer/Nodes/postprocessing/edl.ts`, `packages/Main/src/Renderer/Nodes/postprocessing/hqSplats.ts`
- Create: `packages/Main/test/unit/nodes_postprocessing.js`

Style : celui de `Renderer/Nodes/points/*.ts` (fonctions qui renvoient des nœuds, types `Node` de `three/webgpu`).

**Interfaces:**
- Produces (`edl.ts`) :
  - `generateKernel(kernelSize: number): Float32Array` — copie exacte de celle d'`EDLShader.ts` (paires `cos`, `sin` de `2πi/n`).
  - `interface EDLRefs { depth: Node /* texture de profondeur des points */; resolution: Node /* vec2, pixels */; cameraNear: Node; cameraFar: Node; perspective: Node /* float, 1 ou 0 */; kernelRadius: Node; strength: Node }`.
  - `linearDepth(depth: Node /* texture */, uv: Node, refs: EDLRefs): Node` — `select(perspective, viewZToOrthographicDepth(perspectiveDepthToViewZ(d, near, far), near, far), d)`.
  - `edlShade(uv: Node, kernel: Float32Array, refs: EDLRefs): Node` (`float`). La boucle sur le noyau est déroulée en JS ; le voisin est `clamp(uv + kernelRadius / resolution · k, 0, 1)`.
  - `edlComposite(refs: EDLRefs & { color: Node; sceneColor: Node; sceneDepth: Node; reversedDepth: Node /* float */ }, kernel: Float32Array): { colorNode: Node; depthNode: Node }`
    - Fond quand `d == valeur de clear` (1, ou 0 si `reversedDepth`) ou quand le point est occulté (`d >= sceneDepth`, `<=` si inversé) : `sceneColor` avec `sceneDepth`.
    - Sinon : `vec4(color.rgb · edlShade, color.a)` avec `d`.
    - Toutes les textures sont échantillonnées en `screenUV`.
- Produces (`hqSplats.ts`) :
  - `hqNormalize(refs: EDLRefs & { weighted: Node; sceneColor: Node; edlEnabled: Node /* float */; reversedDepth: Node }, kernel: Float32Array): { colorNode: Node; depthNode: Node }`
    - Fond si `d == clear` ou `weighted.a <= 0` : `sceneColor`, avec la profondeur `d`.
    - Sinon : `rgb = weighted.rgb / weighted.a`, multiplié par `edlShade` quand `edlEnabled` vaut 1 ; sortie `vec4(rgb, 1)` avec la profondeur `d`.

- [ ] **Step 1 : écrire les tests** (`test/unit/nodes_postprocessing.js`)
  - `generateKernel(8)` : longueur 16 ; `[0]` vaut 1 et `[1]` vaut 0 ; `[4]`≈0 et `[5]`≈1 (à 1e-6).
  - `linearDepth choisit selon perspective` : le nœud renvoyé est un `select` (ou un `ConditionalNode`) dont les deux branches existent. On le vérifie par `node.isNode` et en inspectant la structure, comme dans `nodes_points.js`.
  - `edlShade` lit la profondeur `kernelSize + 1` fois. Compter les `TextureNode` atteints en parcourant le graphe (`node.getChildren()` / `traverse`).
  - `edlComposite` et `hqNormalize` renvoient `colorNode` et `depthNode`, tous deux des `Node`.
- [ ] **Step 2 : vérifier l'échec** — `cd packages/Main && npm run base-test-unit -- test/unit/nodes_postprocessing.js` → FAIL (module introuvable).
- [ ] **Step 3 : implémenter `edl.ts` et `hqSplats.ts`.**
- [ ] **Step 4 : vérifier** — même commande → PASS ; `npx eslint` sur les fichiers.
- [ ] **Step 5 : commit** — `feat(points): add TSL nodes for eye-dome lighting and splat normalization`.

---

### Task 2 : variante `hqPass` de `PointsMaterial`

**Files:**
- Modify: `packages/Main/src/Renderer/Nodes/points/size.ts`, `packages/Main/src/Renderer/Nodes/points/shape.ts`
- Modify: `packages/Main/src/Renderer/PointsMaterial.js` (`variantKey`, `buildGraph`, `setupVertexSprite`, `copy`, suppression de `defines = {}` et de sa copie)
- Modify: `packages/Main/src/Renderer/Postprocessing/HQSplatsMaterials.ts`
- Test: `packages/Main/test/unit/pointsmaterial.js`, `packages/Main/test/unit/nodes_points.js`

**Interfaces:**
- Consumes : `PointRefs`, `adaptiveLOD` (S5).
- Produces :
  - `pointRadiusNode(sizeMode: number, refs: PointRefs): Node` (`float`) — rayon monde du GLSL (`vRadius`) ; vaut `float(0)` hors ADAPTIVE et en orthographique.
  - `splatWeight(): Node` (`float`), à évaluer au fragment.
  - `PointsMaterial.hqPass: 'none' | 'depth' | 'weighted'` (`'none'` par défaut, copié par `copy()`), inclus dans `variantKey()`.
  - `createHQSplatMaterials()` règle `hqPass` à `'depth'` et `'weighted'` au lieu des `defines`.

Comportement :
- `'depth'` : le sommet est poussé à `mvPosition · (w + 2r)/w`, avec `w = -mvPosition.z` et `r = pointRadiusNode`, avant la projection et avant le décalage du sprite (`setupVertexSprite`). Discard si l'alpha de la couleur est ≤ 0.
- `'weighted'` : discard si alpha ≤ 0, sortie `vec4(rgb · w, w)` avec `w = splatWeight()`.
- `picking` reste prioritaire sur `hqPass`.

- [ ] **Step 1 : écrire les tests**
  - `pointsmaterial.js` :
    - `hqPass vaut none par défaut et change variantKey` ;
    - `customProgramCacheKey distingue depth et weighted` ;
    - `copy copie hqPass` ;
    - `createHQSplatMaterials règle hqPass, colorWrite et le blending` : depth `colorWrite === false`, `depthWrite === true` ; weighted `blending === CustomBlending`, `blendSrc === SrcAlphaFactor`, `blendDst === OneFactor`, `depthWrite === false`.
  - `nodes_points.js` : `pointRadiusNode` renvoie un nœud constant hors ADAPTIVE, non constant en ADAPTIVE.
- [ ] **Step 2 : vérifier l'échec** — `npm run base-test-unit -- test/unit/pointsmaterial.js test/unit/nodes_points.js` → FAIL.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier** — même commande, puis `npm run test-unit` → PASS. Puis `npx tsc --noEmit -p packages/Main` : pas de nouvelle erreur (les `@ts-expect-error` de `HQSplatsMaterials.ts` sur `defines` tombent).
- [ ] **Step 5 : commit** — `feat(points): add depth and weighted splat variants to PointsMaterial`.

---

### Task 3 : `PointCloudRenderer` et passe EDL sans pmndrs

**Files:**
- Rewrite: `packages/Main/src/Renderer/Postprocessing/EDLPass.ts`, `packages/Main/src/Renderer/PointCloudRenderer.ts`
- Delete: `packages/Main/src/Renderer/Postprocessing/EDLShader.ts`
- Modify: `packages/Main/src/Renderer/c3DEngine.js`, `packages/Main/src/Renderer/Postprocessing/HQSplatsPass.ts` (temporaire : stub sans pmndrs qui n'implémente que `enabled`, `setSize`, `dispose`, `render` qui ne fait rien ; la Task 4 le réécrit)
- Create: `packages/Main/test/unit/pointcloudrenderer.js`, `test/functional/pages/points_postprocessing.html`, `test/functional/points_postprocessing.js`
- Modify: `packages/Main/test/unit/c3dengine.js`

**Interfaces:**
- Consumes : `edlComposite`, `generateKernel` (Task 1).
- Produces :
  - `type PointCloudLayerLike = { object3d: THREE.Object3D; group: THREE.Group; material: PointsMaterial }`.
  - `class EDLPass` :
    - `enabled = false`, `strength = 0.7`, `kernelRadius = 1.5` (accesseurs vers des `uniform`) ;
    - `constructor(width = 256, height = 256, kernelSize = 8)` ;
    - `setSize(width: number, height: number)`, en pixels physiques ;
    - `render(renderer, scene, camera, sceneTarget: RenderTarget, output: RenderTarget | null)` ;
    - `dispose()`.
  - `class PointCloudRenderer` :
    - `constructor(renderer, width, height)`, avec la taille CSS ;
    - `get edlPass(): EDLPass`, `get hqSplatsPass(): HQSplatsPass` ;
    - `get enabled(): boolean`, vrai si `edlPass.enabled || hqSplatsPass.enabled` ;
    - `setSize(width, height)`, en taille CSS, multipliée en interne par `renderer.getPixelRatio()` ;
    - `render(scene, camera, view, output: RenderTarget | null = null)`, qui collecte les couches comme avant (`isGeometryLayer && visible`, séparées par `isPointCloudLayer`) ;
    - `renderLayers(scene, camera, pointClouds: PointCloudLayerLike[], others: THREE.Object3D[], output: RenderTarget | null)` ;
    - `dispose()`.

Comportement de `renderLayers` :
1. Montrer `others` et cacher les `pointClouds[i].object3d`. Rendre la scène dans la cible scène (`HalfFloatType`, `DepthTexture`) après un `clear()` complet.
2. Si `hqSplatsPass.enabled` : déléguer à `hqSplatsPass` (Task 4).
3. Sinon : cacher `others`, montrer les nuages, puis `edlPass.render(...)`, qui :
   - rend la scène dans sa cible (couleur + `DepthTexture`) après un clear en `(0, 0, 0, 0)`, avec la couleur de clear sauvegardée puis restaurée ;
   - met à jour `cameraNear`/`cameraFar`/`perspective`/`reversedDepth` depuis la caméra ;
   - rend son `QuadMesh` (`depthTest: false`, `depthWrite: true`) dans `output`.
4. Dans un `finally`, rendre visibles `others` et les nuages.

Dans `c3DEngine` :
- `pointCloudRenderer = new PointCloudRenderer(renderer, width, height)`, et `composer` reste `null` ;
- `onWindowResize` appelle `pointCloudRenderer.setSize` ;
- `dispose()` appelle `pointCloudRenderer.dispose()` ;
- `renderView` : si `!view._camXR && pointCloudRenderer.enabled`, faire `renderer.clear()` puis `pointCloudRenderer.render(view.scene, view.camera3D, view)`. Sinon, le chemin actuel ne change pas.
- Remplacer le commentaire `TODO(webgpu)` correspondant.

- [ ] **Step 1 : écrire les tests unitaires**
  - `pointcloudrenderer.js` : utiliser le renderer de `test/unit/bootstrap`, en le complétant si besoin (`getPixelRatio`, `setRenderTarget`, `getClearColor`, `getClearAlpha`, `setClearColor`, `clear`, `render`).
    - `est désactivé par défaut` ;
    - `setSize suit le pixel ratio` : `getPixelRatio()` vaut 2, `setSize(100, 50)` → la cible scène fait 200×100 et `edlPass` aussi ;
    - `restaure la visibilité si le rendu lève` : `render` lève à l'appel n° 2 → `others` et les nuages sont visibles après le `throw`, qui doit se propager ;
    - `cache les nuages pendant le rendu de la scène et les autres pendant celui des nuages` : enregistrer la visibilité à chaque appel de `render`.
  - `c3dengine.js` :
    - remplacer `assert.equal(engine.pointCloudRenderer, null)` par `assert.ok(engine.pointCloudRenderer instanceof PointCloudRenderer)` ;
    - `renderView n'utilise PointCloudRenderer que si EDL ou HQ est actif` : espionner `pointCloudRenderer.render`.
- [ ] **Step 2 : vérifier l'échec** — `npm run base-test-unit -- test/unit/pointcloudrenderer.js test/unit/c3dengine.js` → FAIL.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier l'unitaire** — même commande puis `npm run test-unit` → PASS.
- [ ] **Step 5 : écrire le test fonctionnel**
  - La page `points_postprocessing.html` reprend le gabarit de `points_material.html` : même importmap, cible 64×64, helper `row()` selon le backend, et `result()` qui renvoie `{ backend, cases, warnings }`.
  - Les rendus passent par `view.mainLoop.gfxEngine.pointCloudRenderer.renderLayers(scene, camera, [layerLike], [mesh], target)` puis `readRenderTargetPixelsAsync`.
  - Données :
    - patch A : points rouges `size` 1, `sizeMode` VALUE, `shape` SQUARE, une grille de 1 point par pixel sur x∈[8,56)×y∈[8,56), à z = 0 ;
    - patch B : même grille sur x∈[32,56)×y∈[8,56), à z = 5, plus proche de la caméra orthographique (z = 10, regard −z) ;
    - mesh bleu `MeshBasicNodeMaterial` couvrant x∈[0,64)×y∈[48,64), à z = 8.
  - Cas EDL (`edlPass.enabled = true`) :
    - `flat` : pixel (16, 24), à l'intérieur de A et loin de B → rouge à ±2 près ;
    - `edge` : pixel (30, 24), dans A à moins de 2 px de B → `r < 0,9 · 255` ;
    - `strength0` : même pixel avec `strength = 0` → rouge à ±2 près ;
    - `occlusion` : pixel (16, 56) → bleu à ±2 près, et pixel (16, 12) → pas bleu ;
    - `background` : pixel (2, 2) → `(0, 0, 0, 0)` ;
    - `perspective` : le cas `flat` avec une `PerspectiveCamera` cadrée sur A, comme dans `points_material.html`, → rouge à ±2 près.
  - `points_postprocessing.js` reprend la structure de `points_material.js` : `before` appelle `enableGLForTest()`, `after` appelle `disableGLForTest()`, il y a un `it` par backend avec `skip` sans adaptateur, et `warnings === 0`.
- [ ] **Step 6 : vérifier le fonctionnel**
  - `NODE_ENV=production npx webpack`, puis `npx mocha -t 200000 --require test/hooks_functional.js test/functional/points_postprocessing.js test/functional/points_material.js test/functional/potree_3d_map.js` → PASS.
  - La même commande avec `WEBGPU=1` → PASS.
- [ ] **Step 7 : commit** (eslint sur tous les fichiers touchés) — `feat(points): port eye-dome lighting to a TSL post-process`.

---

### Task 4 : passe HQ Splats sans pmndrs

**Files:**
- Rewrite: `packages/Main/src/Renderer/Postprocessing/HQSplatsPass.ts`
- Delete: `packages/Main/src/Renderer/Postprocessing/HQSplatsShader.ts`
- Modify: `packages/Main/src/Renderer/PointCloudRenderer.ts` (branche HQ)
- Test: `packages/Main/test/unit/pointcloudrenderer.js`, `test/functional/pages/points_postprocessing.html`, `test/functional/points_postprocessing.js`

**Interfaces:**
- Consumes : `hqNormalize`, `generateKernel` (Task 1) ; `createHQSplatMaterials`, `syncHQSplatMaterial`, `setPointCloudLayerMaterial`, `hqPass` (Task 2) ; `EDLPass`, `PointCloudLayerLike` (Task 3).
- Produces :
  - `supportsFloatBlending(renderer): boolean` (exporté de `HQSplatsPass.ts`) :
    - WebGPU : `renderer.hasFeature('float32-blendable')` ;
    - WebGL : `renderer.backend.extensions.has('EXT_color_buffer_float') && renderer.backend.extensions.has('EXT_float_blend')`.
  - `class HQSplatsPass` :
    - `enabled = false` ;
    - `constructor(edlPass: EDLPass, width = 256, height = 256, kernelSize = 8)` ;
    - `get attributeType(): TextureDataType`, qui vaut `FloatType` ou `HalfFloatType` ;
    - `setSize(width, height)` ;
    - `render(renderer, scene, camera, layers: PointCloudLayerLike[], sceneTarget: RenderTarget, output: RenderTarget | null)` ;
    - `dispose()`.

Comportement de `render` :
1. Au premier appel, choisir `FloatType` si `supportsFloatBlending`, sinon `HalfFloatType`. La cible unique (`NearestFilter`, `DepthTexture`) est recréée si le type change.
2. Pré-passe de profondeur :
   - affecter les matériaux `depth` synchronisés aux couches ;
   - cible HQ, clear complet en `(0, 0, 0, 0)` ;
   - copier la profondeur de `sceneTarget` avec un `QuadMesh` (`colorWrite: false`, `depthWrite: true`, `depthTest: false`, `depthNode = texture(sceneTarget.depthTexture, screenUV)`) ;
   - rendre la scène.
3. Passe pondérée : affecter les matériaux `weighted`, rendre dans la même cible sans clear (la couleur est restée à 0 car la pré-passe n'écrit pas de couleur).
4. Dans un `finally`, remettre `layer.material` à chaque couche et la couleur de clear d'origine.
5. Normalisation : `QuadMesh` `hqNormalize` vers `output`, avec `edlEnabled`/`strength`/`kernelRadius` lus sur l'`EDLPass`.

`PointCloudRenderer.renderLayers` en mode HQ cache `others` et montre les nuages avant d'appeler `hqSplatsPass.render`.

- [ ] **Step 1 : écrire les tests unitaires** (`pointcloudrenderer.js`)
  - `supportsFloatBlending` : faux backend WebGPU avec et sans `float32-blendable`, faux backend WebGL avec les deux extensions, avec une seule ;
  - `HQ restaure les matériaux si le rendu lève` ;
  - `HQ utilise HalfFloatType sans float blending`.
- [ ] **Step 2 : vérifier l'échec** — `npm run base-test-unit -- test/unit/pointcloudrenderer.js` → FAIL.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier l'unitaire** — `npm run test-unit` → PASS.
- [ ] **Step 5 : étendre le test fonctionnel** avec des splats rouges et verts (`size` 8, `sizeMode` VALUE, `shape` CIRCLE) et `hqSplatsPass.enabled = true`. Cas :
  - `single` : un splat rouge centré en (20, 20) → pixel (20, 20) rouge à ±3 près, alpha 255 ;
  - `blend` : splats rouge en (40, 30) et vert en (43, 30), à la même profondeur → pixel (41, 30) avec `r > 40` et `g > 40` ;
  - `occlusion` : splat rouge en (20, 56) sous le mesh bleu → pixel bleu ;
  - `edl0` : HQ et EDL actifs avec `strength = 0` → égal à `single` ;
  - `restored` : après le rendu, `points.material === original` ;
  - `attributeType` : renvoyé tel quel (`FloatType` ou `HalfFloatType`), assert d'appartenance à ces deux valeurs.
- [ ] **Step 6 : vérifier le fonctionnel** — mêmes commandes que la Task 3, sur les deux backends → PASS.
- [ ] **Step 7 : commit** — `feat(points): port high-quality splats to a TSL post-process`.

---

### Task 5 : chaînage de la `renderObjectFunction` et chemin chaud sans allocation

**Files:**
- Modify: `packages/Main/src/Renderer/PointSprites.ts`, `packages/Main/src/Renderer/PointsMaterial.js` (`syncVariant`), `packages/Main/src/Renderer/c3DEngine.js`
- Test: `packages/Main/test/unit/pointsprites.js`, `packages/Main/test/unit/pointsmaterial.js`

**Interfaces:**
- Produces : `createPointsRenderObjectFunction(renderer, next?: RenderObjectFunction)`.
  - Les objets qui ne sont pas des sprites iTowns passent par `next`, dont la valeur par défaut est `renderer.renderObject` lié au renderer.
  - `c3DEngine` passe `renderer.getRenderObjectFunction()` quand il n'est pas `null`. C'est le cas d'un renderer fourni par l'utilisateur avec sa propre fonction.

Comportement :
- `getSpriteProxy` ne construit plus de chaîne : le mandataire mémorise `[nom, attribut, version]` et compare champ à champ. Le résultat reste le même.
- `syncVariant` compare `mode`, `shape`, `sizeMode`, `picking`, `hqPass` aux valeurs mémorisées, et ne construit la clé qu'en cas de changement.

- [ ] **Step 1 : écrire les tests**
  - `pointsprites.js` :
    - `relaie les objets ordinaires vers la fonction précédente` (espion `next`) ;
    - `les sprites ne passent pas par next` ;
    - `reconstruit le mandataire quand la version d'un attribut change` (vérifier qu'il existe déjà, sinon l'ajouter).
  - `pointsmaterial.js` : `syncVariant ne reconstruit rien sans changement`. Espionner `buildGraph` et vérifier que `needsUpdate` n'est pas réarmé.
  - Écrire tous les noms de tests de `pointsprites.js` en anglais (point reporté de S5).
- [ ] **Step 2 : vérifier l'échec** — `npm run base-test-unit -- test/unit/pointsprites.js test/unit/pointsmaterial.js` → FAIL sur le chaînage.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier** — `npm run test-unit` → PASS. Puis `WEBGPU=1` et sans : `points_material.js`, `points_postprocessing.js` → PASS.
- [ ] **Step 5 : commit** — `perf(points): chain the render object function and avoid per-draw allocations`.

---

### Task 6 : vérification d'ensemble (contrôleur)

- [ ] **Step 1** — Statique, à la racine du worktree :
  - `npx eslint packages/Main/src packages/Main/test test/functional` ;
  - `npx tsc --noEmit -p packages/Main` ;
  - `npm run doclint` ;
  - `cd packages/Main && npm run test-unit`.
- [ ] **Step 2** — Fonctionnel : `NODE_ENV=production npx webpack`, puis `points_material.js`, `points_postprocessing.js`, `potree_3d_map.js`, `potree_25d_map.js` et `potree2_25d_map.js`, avec et sans `WEBGPU=1` → PASS.
- [ ] **Step 3** — Parité visuelle :
  - `potree_3d_map` et `potree_25d_map`, avec l'EDL activée, puis avec HQ seul, puis avec HQ + EDL, sur le WebGL de `master` (worktree `.worktrees/master-cmp`, `dist` à reconstruire si besoin), le WebGL 2 de la branche et le WebGPU de la branche ;
  - même méthode que la vérification S5 : script hors du dépôt, GUI masqué, 800×600, différence moyenne par pixel et planche côte à côte ;
  - écart attendu ≤ l'écart S5 sans post-process, dû au cadrage déjà connu.
- [ ] **Step 4** — Perf : temps de frame de `potree_3d_map` avec et sans EDL, sur les deux backends sous SwiftShader. À noter dans le ledger, sans critère bloquant.
