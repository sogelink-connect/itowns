# Migration WebGPU / TSL — Design

- **Date** : 2026-11-01
- **Statut** : hypothèses validées le 2026-11-01
- **Classification** : architectural (renderer, matériaux et API publique)

## 1. Objectif

Faire tourner iTowns sur WebGPU tout en restant utilisable sur les navigateurs
qui n'ont que WebGL2. Pour cela, réécrire tous les shaders GLSL en
**TSL** (Three Shading Language), qui génère du WGSL ou du GLSL selon le backend.

### Contrainte technique structurante

Avec three r182, **les `NodeMaterial`/TSL ne fonctionnent qu'avec
`WebGPURenderer`** (`three/webgpu`). `WebGLRenderer` ne les compile plus.
« Compatible WebGL » veut donc dire : `WebGPURenderer` avec son **backend
WebGL2** (repli automatique quand `navigator.gpu` est absent, ou
`forceWebGL: true`). Ce n'est **pas** le `WebGLRenderer` classique.

Conséquences :
- `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `THREE.ShaderChunk`,
  `#include`, `#define` et `#pragma unroll_loop` disparaissent.
- Tout accès direct au contexte (`renderer.getContext()`, `gl.*`, `renderer.extensions`)
  disparaît.
- `renderer.init()` est asynchrone, et les lectures GPU→CPU aussi
  (`readRenderTargetPixelsAsync`).

## 2. Hypothèses retenues (validées)

| # | Hypothèse | Alternative écartée |
|---|-----------|---------------------|
| H1 | Migration **incrémentale vers `WebGPURenderer` seul** sur une branche longue `feat/webgpu`, publiée comme **version majeure breaking** | Double chemin WebGL/GLSL + WebGPU/TSL : double maintenance d'environ 750 lignes de shaders et de chaque fonctionnalité |
| H2 | Backend choisi par `WebGPURenderer` (WebGPU s'il est dispo, sinon WebGL2). Option `View` `renderer: { forceWebGL }` exposée | Choix manuel obligatoire |
| H3 | **Parité visuelle** avec le rendu GLSL actuel, sans nouvelle fonctionnalité de rendu | Profiter de la migration pour refondre l'éclairage/les effets |
| H4 | Le picking par profondeur/ID devient **asynchrone** dans l'API publique, les contrôles s'appuient sur un raycast CPU (ajusté par S0-A) | Garder une API synchrone (impossible en WebGPU sans bloquer) |
| H5 | `ShaderChunk` / `custom_body_colorLayer` sont remplacés par des **hooks TSL** (fonctions `Fn`) | Garder l'injection de chaînes GLSL (incompatible WGSL) |

## 3. Inventaire de l'existant

| Sous-système | Fichiers (`packages/Main/src/`) | Couplage WebGL |
|---|---|---|
| Moteur | `Renderer/c3DEngine.js`, `Core/MainLoop.ts`, `Core/View.js`, `Renderer/WebXR.js` | `new WebGLRenderer`, `setAnimationLoop`, init synchrone |
| Capacités GPU | `Core/System/Capabilities.js`, `Shader/SampleTest*.glsl` | `gl.getParameter`, compilation/link GLSL manuels |
| Composition raster | `Renderer/WebGLComposer.ts`, `RasterTile.js`, `RenderTargetCache.ts` | `WebGLArrayRenderTarget`, `gl.viewport`, `ShaderMaterial` de copie |
| Tuiles | `Renderer/LayeredMaterial.ts`, `TileVS/FS.glsl`, 13 chunks, `ShaderUtils.unrollLoops`, `Core/TileMesh.ts` | `ShaderMaterial` + lights/fog three + defines + déroulage de boucles |
| Nuages de points | `Renderer/PointsMaterial.js`, `PointsVS/FS.glsl` (≈290 l.), `PointCloudRenderer.ts` | `ShaderMaterial`, `gl_PointSize` (**pas supporté en WebGPU**) |
| Post-process | `Renderer/Postprocessing/EDL*`, `HQSplats*` | `ShaderMaterial`, `renderer.extensions` (`EXT_color_buffer_float`, `EXT_float_blend`) |
| Divers | `OrientedImageMaterial.js` + `ProjectiveTexture*.glsl`, `Core/Prefab/Globe/HorizonGradient.ts`, `Layer/SunLightLayer.ts` | `ShaderMaterial`, type `WebGLRenderer` |
| Composition post-process | `c3DEngine.composer`, `PointCloudRenderer.ts`, `EDLPass.ts`, `HQSplatsPass.ts`, `RealisticSky.ts` | dépendance pair `postprocessing@6.38.2` (pmndrs), **WebGL uniquement** |
| Ciel / atmosphère | `Core/Prefab/Globe/{RealisticSky,SkyController,SimpleSky}.ts`, `Layer/SunLightLayer.ts` | `@takram/three-atmosphere@^0.19.1` (version WebGL) ; un export `./webgpu` (nœuds TSL) existe |
| Build / exemples | `webpack.config.mjs` (externals), 71 `examples/*.html` (importmap) | seul `three` est externalisé et mappé ; `three/webgpu` et `three/tsl` absents |
| 3D Tiles | `Layer/OGC3DTilesLayer.js`, dépendance `3d-tiles-renderer@^0.5.3` | réutilise `PointsMaterial` ; compatibilité WebGPU de la lib et de ses plugins **à vérifier** |
| Picking | `Core/Picking.js`, `c3DEngine.renderViewToBuffer`, `View.readDepthBuffer`, `Controls/{Globe,Planar,Street}Controls.js`, `Utils/CameraUtils.js` | `readRenderTargetPixels` **synchrone** |
| Tests | `test/unit/{layeredmaterial,pointsmaterial,shaderchunk,skymanager_shaders,...}.js` | mocks du renderer WebGL |

## 4. Architecture cible

```
View ──► c3DEngine ──► WebGPURenderer (three/webgpu)
                          ├─ backend WebGPU (WGSL)
                          └─ backend WebGL2 (GLSL ES 3.0, repli)
Matériaux : NodeMaterial (MeshBasic/MeshLambert/PointsNodeMaterial/NodeMaterial)
            dont la logique est écrite en TSL dans Renderer/Nodes/*.ts
Post-process : three/webgpu PostProcessing + nœuds TSL (pass(), EDL, splats)
Lecture GPU : API asynchrone ; contrôles sur raycast CPU (affinage GPU)
```

### 4.1 Organisation des nœuds TSL

`packages/Main/src/Renderer/Nodes/` remplace `Renderer/Shader/` :

- `common/pitUV.ts`, `common/borderDistance.ts`, `common/depthPacking.ts`
- `tile/elevation.ts` (déplacement de sommets + géoïde), `tile/colorLayers.ts`,
  `tile/overlay.ts`, `tile/renderMode.ts` (FINAL / DEPTH / ID)
- `points/*.ts` (modes couleur, classification, taille adaptative)
- `projective/*.ts`, `horizon/*.ts`
- `postprocessing/edl.ts`, `postprocessing/hqSplats.ts`

Chaque module exporte des `Fn` TSL pures, testables isolément. Les matériaux
se contentent de les assembler.

### 4.2 Règles de traduction GLSL → TSL

| GLSL actuel | TSL |
|---|---|
| `#define` / `#if MODE == …` | propriété JS + `material.needsUpdate` (variante de shader) ou `If()`/`select()` sur un `uniform` si le changement est fréquent |
| `#pragma unroll_loop` + `ShaderUtils.unrollLoops` | boucle JS au moment de construire le graphe (déroulage natif), ou `Loop()` TSL |
| `uniform Layer colorLayers[N]` (struct) | `uniformArray` par champ, ou une `DataTexture` de paramètres (portable WebGPU + WebGL2) |
| `sampler2DArray` | `texture(arrayTex, uv).depth(layer)` |
| Lights/fog three (`#include <lights_*>`) | hériter de `MeshLambertNodeMaterial` et surcharger `colorNode`/`positionNode`. Fog et lumières sont alors gérés par three |
| `logdepthbuf_*` | `WebGPURenderer({ logarithmicDepthBuffer })`, natif |
| `gl_PointSize` | `PointsNodeMaterial` + `sizeNode` (rendu instancié en quads, supporté par les deux backends) |
| `gl_FragColor` / `sRGBTransferEOTF` | sortie `colorNode` ; conversion d'espace couleur gérée par le renderer |

### 4.3 Remplacements par sous-système

1. **Moteur** : `c3DEngine` instancie `WebGPURenderer`. `View` attend
   `renderer.init()` avant le premier rendu ; le point d'attente public reste
   `VIEW_EVENTS.INITIALIZED` (événement unique déjà existant). `renderer.render()`
   lève une exception avant `init()` : `MainLoop` garde `requestAnimationFrame`
   mais n'ordonnance aucune frame tant que `c3DEngine.ready` n'est pas résolu.
   `webpack.config.mjs` externalise aussi `three/webgpu` et `three/tsl`, et les
   importmaps des exemples les déclarent.
2. **Capacités** : `Capabilities` lit les limites via `renderer.backend`
   (`device.limits` en WebGPU, paramètres GL encapsulés côté backend WebGL).
   Les tests de link GLSL (`SampleTest*.glsl`) sont supprimés. Le nombre max de
   couches couleur dépend du nombre de couches de texture array et plus du
   nombre d'unités de texture.
3. **Composition raster** : `WebGLComposer` devient `TextureArrayComposer`. Il
   utilise `RenderTarget` avec `depth` + `renderer.setRenderTarget(rt, layer)`,
   ou `copyTextureToTexture` par couche (supporté par les deux backends).
   Plus aucun appel à `gl.viewport`.
4. **Tuiles** : `LayeredMaterial extends MeshLambertNodeMaterial` avec
   - `positionNode` = élévation + géoïde (texture array d'élévation),
   - `colorNode` = mélange des couches couleur (boucle déroulée côté JS sur
     `NUM_FS_TEXTURES`), effets, contour debug, overlay,
   - `RenderMode` DEPTH/ID implémenté par des variantes de `outputNode`.
5. **Points** : `PointsMaterial extends PointsNodeMaterial`. `sizeNode` porte les
   modes de taille (atténuation, adaptative) et `colorNode` les modes couleur
   (RGB, intensité, classification via texture LUT, élévation, retour…).
   En r182, `sizeNode` est ignoré sur `THREE.Points` (1 px). On rend donc
   avec `THREE.Points` quand la taille effective vaut ≤ 1, sinon avec un
   `Sprite` instancié (`count = n`, `InstancedBufferAttribute`). Comme le mode
   sprite coûte environ 35 % de FPS sur WebGL2 à 5 M de points (spike S0-C),
   le budget de points dépend du mode. Les attributs de sommets sont alignés
   sur 4 octets (couleurs RGBA `Uint8×4`), ce que WebGPU impose.
6. **Post-process** : EDL et HQ Splats sont réécrits avec
   `PostProcessing` + `pass(scene, camera)` + nœuds TSL. La détection des
   formats float passe par les features du backend, avec repli half-float.
   La dépendance pair `postprocessing` (pmndrs) est supprimée : `c3DEngine.composer`
   devient une instance `PostProcessing` de `three/webgpu`.
7. **Divers** : `OrientedImageMaterial` (projective texturing multi-caméras)
   et `HorizonGradient` sont réécrits en `NodeMaterial`. `RealisticSky`,
   `SkyController` et `SunLightLayer` passent sur `@takram/three-atmosphere/webgpu`.
   Sur le backend WebGL2, `GLSLNodeBuilder` (three r182) émet les structs
   imbriquées dans le désordre et les omet du vertex shader. iTowns embarque
   donc un correctif isolé (tri topologique des structs + structs dans le
   vertex), appliqué à l'init du renderer et retiré dès qu'une version de three
   corrigée sera adoptée. Un correctif est proposé upstream (spike S0-D).
8. **Picking** : `renderViewToBuffer` devient `async` et s'appuie sur
   `readRenderTargetPixelsAsync`. Les contrôles utilisent comme **chemin
   principal un raycast CPU** sur le terrain. La lecture GPU asynchrone ne sert
   qu'à affiner le point quand elle revient. Ce choix vient du spike S0-A : sur
   WebGL2, la lecture 1×1 a une latence p95 de 2 frames et 28 ms, alors qu'elle
   n'est que de 0 frame et 4 ms sur WebGPU. Un cache de profondeur décalé d'une
   frame ne suffit donc pas sur les deux backends.
9. **3D Tiles** : `3d-tiles-renderer` 0.5.3 est conservé (spike S0-B : plugins
   GLTF, `ImplicitTilingPlugin`, `DebugTilesPlugin` et `TextureReadUtility` OK
   sur les deux backends). Sur WebGPU, les attributs de stride non multiple de
   4 octets (couleurs `Uint8×3` des `.pnts`) invalident le pipeline : iTowns les
   convertit en RGBA au chargement du modèle.

### 4.4 API publique : changements breaking

- `View` : `options.renderer` accepte un `WebGPURenderer` (plus de
  `WebGLRenderer`). Ajout de `options.renderer.forceWebGL`.
- Initialisation asynchrone : documenter `VIEW_EVENTS.INITIALIZED` comme le
  point d'attente avant d'utiliser le renderer.
- `ShaderChunk` est retiré. Il est remplacé par
  `LayeredMaterial.setCustomColorLayerNode(fn: (color, layer) => Node)` pour
  les effets personnalisés (aujourd'hui `effect_type == 3` +
  `custom_body_colorLayer`).
- `View.readDepthBuffer`, les fonctions de `Picking` basées sur la profondeur ou
  l'ID et `c3DEngine.renderViewToBuffer` deviennent `async`.
- Dépendance pair `postprocessing` supprimée ; `view.mainLoop.gfxEngine.composer`
  devient un `PostProcessing` three.
- Import de `three/webgpu` (et `three/tsl`) au lieu de `three`. À documenter pour
  les utilisateurs qui partagent leur instance de three.
- Guide de migration dans `docs/` + entrée CHANGELOG.

## 5. Découpage en sous-projets

Chaque sous-projet a sa propre spec de détail, son plan et ses PR vers `feat/webgpu`.
L'ordre suit les dépendances.

| # | Sous-projet | Dépend de | Livrable vérifiable |
|---|---|---|---|
| S0 | Spikes : picking asynchrone, `3d-tiles-renderer` sous WebGPU, perf `PointsNodeMaterial` sur WebGL2, atmosphère takram + `PostProcessing` three | — | Recommandation écrite pour chaque risque |
| S1 | Socle renderer : `c3DEngine`, `MainLoop`, `Capabilities`, init async, `forceWebGL`, externals webpack + importmaps ; composer et `PointCloudRenderer` désactivés temporairement | S0 | Une vue vide (fond + `HorizonGradient` en TSL) s'affiche sur les deux backends |
| S2 | Composition raster `TextureArrayComposer` | S1 | Test unitaire + une tuile rendue avec plusieurs couches |
| S3 | `LayeredMaterial` en TSL (couleur, élévation, géoïde, overlay, lumières, fog, debug, modes DEPTH/ID) | S1, S2 | Exemples `view_3d_map`, `view_2d_map`, géoïde : parité visuelle |
| S4 | Picking asynchrone + contrôles sur raycast CPU (lecture GPU en affinage) | S3 | Navigation Globe/Planar/Street + `pickObjectsAt` fonctionnels |
| S5 | `PointsMaterial` en TSL (`Points` 1 px / `Sprite` instancié, attributs RGBA) + `PointCloudRenderer` | S1 | Exemples potree/copc/las : parité visuelle |
| S6 | Post-process : `PostProcessing` three à la place de pmndrs, EDL + HQ Splats | S5 | Exemples point cloud avec EDL/HQ Splats |
| S7 | `OrientedImageMaterial`, `RealisticSky`/`SunLightLayer` (takram webgpu + correctif `GLSLNodeBuilder`), 3D Tiles (0.5.3, attributs RGBA), WebXR | S1, S3, S6 | Exemples oriented images, 3D tiles, WebXR |
| S8 | Nettoyage : suppression des `.glsl`, de `ShaderChunk`, du loader glsl du build ; docs et guide de migration | S1–S7 | Plus aucun fichier `.glsl` ; build + tests verts |

Entre S1 et S7, les fonctionnalités pas encore migrées sont cassées **sur la
branche `feat/webgpu` uniquement** (terrain avant S3, contrôles avant S4, points
avant S5…). La branche n'est fusionnée dans `master` qu'après S8. Chaque
sous-projet rétablit ses tests fonctionnels.

## 6. Gestion des erreurs

- Si WebGPU n'est pas disponible, `WebGPURenderer` bascule automatiquement sur WebGL2. On
  logue le backend actif.
- Si aucun des deux n'est disponible, `View` lève une erreur explicite (même
  comportement qu'aujourd'hui sans WebGL).
- Formats float non supportés (EDL/HQ Splats) : repli half-float, sinon la passe est
  désactivée avec un `console.warn`, comme aujourd'hui.
- Perte de device WebGPU (`device.lost`) : on émet un événement `View`, sans
  restauration automatique dans cette version.

## 7. Stratégie de tests

- **Unitaires (mocha, Node)** : les tests qui mockent `WebGLRenderer` sont
  adaptés. Les modules `Renderer/Nodes/*` sont testés en construisant le graphe
  TSL et en vérifiant sa structure (pas d'exécution GPU en Node).
  `shaderchunk.js` et `skymanager_shaders.js` sont supprimés ou réécrits.
- **Fonctionnels (puppeteer, `test/functional`)** : chaque exemple concerné
  passe deux fois, une fois avec WebGPU (Chrome avec WebGPU activé) et une fois
  avec `forceWebGL`. En CI, on ajoute `--enable-unsafe-webgpu` aux flags
  actuels (`--no-sandbox --use-angle=swiftshader`) pour obtenir WebGPU via
  SwiftShader (spike S0-E, vérifié sur macOS, à confirmer sur le runner Linux
  en S1). Les tests attendent la fin des lectures asynchrones (≈ 200 ms en
  SwiftShader) au lieu de compter des frames. On compare à des captures de référence prises sur `master`
  avant migration (tolérance par pixel), ce qui fournit le critère de parité de H3.
- **Performance** : FPS et temps de frame sur `view_3d_map` et un gros nuage de
  points, avant/après, pour chaque backend.

## 8. Risques

| Risque | Impact | Mitigation |
|---|---|---|
| Lecture asynchrone de la profondeur : contrôles moins réactifs | Fort | S0-A : 2 frames / 28 ms p95 sur WebGL2 → raycast CPU en chemin principal, lecture GPU en affinage (S4) |
| `PointsNodeMaterial` (quads instanciés) moins performant que `gl_PointSize` sur WebGL2 | Moyen | S0-C : sprites à 66 % de `classic` à 5 M → `Points` 1 px quand taille ≤ 1, budget dépendant du mode (S5) |
| Limites d'uniform arrays / de structs en WGSL et WebGL2 | Moyen | Paramètres de couches dans une `DataTexture` ; correctif `GLSLNodeBuilder` pour les structs imbriquées (S0-D) |
| Compatibilité `3d-tiles-renderer` avec WebGPU | Faible | S0-B : OK ; conversion RGBA des attributs non alignés (`.pnts`) |
| Atmosphère takram `webgpu` incomplète par rapport à la version WebGL | Moyen | S0-D : OK sur WebGPU ; WebGL2 dépend du correctif `GLSLNodeBuilder` |
| Temps de compilation des shaders TSL (beaucoup de variantes) | Moyen | Limiter les variantes, `renderer.compileAsync` |
| Utilisateurs dépendants de `ShaderChunk` / `WebGLRenderer` / picking synchrone | Fort (breaking) | Version majeure + guide de migration + hook TSL de remplacement |

## 9. Hors périmètre

- Nouvelles fonctionnalités de rendu (ombres, PBR, compute shaders), sauf si
  elles sont nécessaires à la parité.
- Maintien d'un chemin `WebGLRenderer` + GLSL après la release.
- Restauration automatique après perte de device.

## 10. Décisions

1. H1 validée : `WebGPURenderer` seul, version majeure breaking.
2. H4 validée et ajustée par S0-A : API de picking asynchrone ; contrôles sur raycast CPU, la lecture GPU sert d'affinage.
3. H5 validée : hook TSL `setCustomColorLayerNode` en remplacement de `ShaderChunk`.
4. Ordre S0→S8 conservé.
