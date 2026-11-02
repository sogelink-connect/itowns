# WebGPU S0 — Conclusions des spikes

- Date : 2026-11-02
- Machine : Apple M1 Pro (Metal), macOS 27.2 (build 26B123), 800×600, écran 60 Hz (rAF plafonné à 60 fps)
- Navigateur : Chrome for Testing 149.0.7827.22 (fourni par puppeteer 25.1.0), lancé en mode fenêtré sauf mention `--headless`
- Versions : three 0.182.0, 3d-tiles-renderer 0.5.3, @takram/three-atmosphere 0.19.1 (+ three-geospatial 0.9.1), webpack 5.105.4, Node 26.13.0
- Commit itowns : `c098bc63` (branche `feat/webgpu-tsl-design`)
- Code de sonde jetable (`spikes/`, exclu via `.git/info/exclude`), non commité. Une seule exécution par configuration : les écarts de quelques fps relèvent du bruit.
- Le `[page:error] 404` présent dans chaque exécution correspond à `favicon.ico` (serveur `python3 -m http.server`). Il est ignoré.

## Synthèse

| Spike | Question | Verdict (OK / OK avec réserve / KO) | Impact sur le design |
|---|---|---|---|
| A | Lecture async pour les contrôles | **KO** sur WebGL2 (p95 = 2 frames, 28 ms) ; OK sur WebGPU (0 frame, 4,3 ms) | Le raycast CPU devient le chemin principal des contrôles. La lecture GPU sert d'affinage (§4.3-8, §8, §10-2) |
| B | 3d-tiles-renderer | **OK avec réserve** : maillages (lyon, lille), plugins GLTF, `ImplicitTilingPlugin`, `DebugTilesPlugin` et `TextureReadUtility` OK sur les deux backends. `.pnts` (sete) **KO sur WebGPU** : attribut couleur `Uint8×3` (stride 3) rejeté | Garder 0.5.3. Sur WebGPU, normaliser les attributs de sommets non alignés sur 4 octets (RGB `Uint8` → RGBA), pour les tuiles `.pnts` (S7) comme pour les parseurs de points d'iTowns (S5) |
| C | Perf des points sur WebGL2 | **KO** : `sizeNode` est ignoré sur `THREE.Points`, qui rend des points de 1 px. Avec des `Sprite` instanciés (3 px), on obtient 66 % de `classic` sur WebGL2 à 5 M de points, sous le seuil de 70 % | S5 : `THREE.Points` (1 px, à parité avec `classic`) quand la taille vaut ≤ 1, `Sprite` instancié sinon. Prévoir un budget de points plus bas en mode sprite et des attributs RGBA |
| D | Atmosphère takram + PostProcessing | **OK avec réserve** : OK sur WebGPU (`skyBackground` et `aerialPerspective` + `PostProcessing`). **KO sur WebGL2 sans correctif** (erreur GLSL de struct imbriquée dans `GLSLNodeBuilder` r182). OK sur WebGL2 avec un correctif local de `GLSLNodeBuilder` | S6 : `PostProcessing` + `pass()` validé. S7 : takram `/webgpu` utilisable, à condition d'embarquer un correctif de `GLSLNodeBuilder` (tri des structs + structs dans le vertex shader) ou d'obtenir un correctif upstream |
| E | WebGPU en CI | **OK avec réserve** : flags CI actuels → `webgl2`. En ajoutant `--enable-unsafe-webgpu`, on obtient `webgpu` (adaptateur `google`, SwiftShader) avec un rendu non noir. Mesuré sur macOS uniquement, pas sur un runner Linux | §7 : ajouter `--enable-unsafe-webgpu` dans `test/hooks_functional.js`. À confirmer sur le runner Linux de la CI au début de S1 |

## Écarts par rapport au plan (sondes)

1. **B** : l'événement `load-tile-set` n'existe pas dans 3d-tiles-renderer 0.5.3. Les événements réels sont `load-root-tileset` et `load-tileset`. La sonde écoute `load-root-tileset`, ainsi que `load-error` (ajouté pour tracer les échecs de chargement). Sans cette correction, la caméra ne se place jamais et `modelsLoaded` vaut 0. Les chemins d'import `3d-tiles-renderer/plugins` et `3d-tiles-renderer/core/plugins` se résolvent sans modification.
2. **B** : ajout d'un mode `?texread`, qui appelle directement `TextureReadUtility` (import `3d-tiles-renderer/src/three/plugins/gltf/metadata/utilities/TextureReadUtility.js`) sur la `map` d'une tuile chargée. Ce mode instancie le `WebGLRenderer` interne à côté du contexte WebGPU. Les tilesets testés ne déclenchent pas cet utilitaire d'eux-mêmes.
3. **C** : ajout de `?rgba`, qui passe les couleurs en `Uint8×4` (nécessaire sur WebGPU), et de `mode=sprite`. Ce mode instancie un `THREE.Sprite` avec `count = n`, et `positionNode` / `colorNode` = `instancedBufferAttribute(new InstancedBufferAttribute(...))`. Un `BufferAttribute` simple n'est pas instancié (rendu faux). La taille des points est mesurée sur des captures à n = 3000, d'après la longueur des segments horizontaux de pixels allumés.
4. **D** : la sphère « sol » de la sonde (r = 6 371 000 m) englobait la caméra, puisque |Lyon ECEF| ≈ 6 360 km. Elle prend maintenant r = |lyon|, et la `DirectionalLight` est orientée selon `sunDirectionECEF`. La bande noire à l'horizon sur les captures vient de l'écart entre cette sphère et l'ellipsoïde WGS84 de takram (artefact de la sonde). Ajout de `?patchStructs` (correctif `GLSLNodeBuilder`, décrit plus bas). Les signatures takram (`AtmosphereContext`, `aerialPerspective(color, depth, normal?, shadowLength?)`, `skyBackground()`, `renderer.contextNode`) correspondent au plan.
5. **E** : ajout dans `run.mjs` de `--ciflags`, qui reprend exactement les flags de `test/hooks_functional.js` (`--no-sandbox --use-angle=swiftshader`, headless), et de `--addargs=`. Chaque JSON enregistre `chromeArgs`.
6. Le `headless: true` du plan fonctionne avec puppeteer 25.1.0, qui lance le nouveau headless.

## Spike A — Lecture asynchrone

Critère : `framesLate.p95 ≤ 1` et `ms.p95 ≤ 16` pour la lecture 1×1, **sur les deux backends**.

```json
{"tag":"readback-auto","query":"probe=readback","backend":"webgpu","px1":{"ms":{"p50":3.899999998509884,"p95":4.300000004470348,"max":33.100000001490116},"framesLate":{"p50":0,"p95":0,"max":2}},"px5":{"ms":{"p50":3.7999999970197678,"p95":4.100000001490116,"max":4.200000002980232},"framesLate":{"p50":0,"p95":0,"max":0}},"full":{"ms":{"p50":4.199999995529652,"p95":4.699999995529652,"max":4.9000000059604645},"framesLate":{"p50":0,"p95":0,"max":0}}}
{"tag":"readback-webgl2","query":"probe=readback&forceWebGL","backend":"webgl2","px1":{"ms":{"p50":11.600000001490116,"p95":28.200000002980232,"max":29},"framesLate":{"p50":1,"p95":2,"max":2}},"px5":{"ms":{"p50":11.5,"p95":28.100000001490116,"max":28.799999997019768},"framesLate":{"p50":1,"p95":2,"max":2}},"full":{"ms":{"p50":12.100000001490116,"p95":28.5,"max":318.29999999701977},"framesLate":{"p50":1,"p95":2,"max":2}}}
```

| Backend | 1×1 ms p50/p95 | 1×1 framesLate p50/p95 | 800×600 ms p95 | Critère |
|---|---|---|---|---|
| webgpu | 3,9 / 4,3 | 0 / 0 | 4,7 | OK |
| webgl2 | 11,6 / 28,2 | 1 / 2 | 28,5 | **KO** |

Le coût ne dépend pas de la taille lue (1×1 ≈ 5×5 ≈ plein écran) : c'est une latence de synchronisation (fence/polling côté WebGL2), et non un coût de bande passante. **Verdict : KO**, car le critère porte sur les deux backends. **Recommandation S4** : le raycast CPU sur le terrain devient le chemin principal des contrôles. `readRenderTargetPixelsAsync` sert à affiner le point (quand la lecture revient) et reste le moyen de `pickObjectsAt`. Sur WebGPU, le cache de profondeur décalé d'une frame suffirait, mais on ne fait pas dépendre le comportement des contrôles du backend.

## Spike B — 3d-tiles-renderer

Critère : sur les deux backends et pour chaque tileset, `modelsLoaded > 0`, tuiles visibles et aucun `[pageerror]`.

```json
{"tag":"tiles-lyon-auto","query":"probe=tiles&set=lyon","backend":"webgpu","set":"lyon","debug":false,"modelsLoaded":128,"errors":[]}
{"tag":"tiles-lyon-webgl2","query":"probe=tiles&forceWebGL&set=lyon","backend":"webgl2","set":"lyon","debug":false,"modelsLoaded":128,"errors":[]}
{"tag":"tiles-sete-auto","query":"probe=tiles&set=sete","backend":"webgpu","set":"sete","debug":false,"modelsLoaded":5,"errors":["THREE.Vertex buffer arrayStride (3) is not a multiple of 4.\n - While validating buffers[0].\n - While validating vertex state.\n - While calling [Device].CreateRenderPipeline([RenderPipelineDescriptor \"\"renderPipeline_PointsMaterial_20\"\"]).\n"]}
{"tag":"tiles-sete-webgl2","query":"probe=tiles&forceWebGL&set=sete","backend":"webgl2","set":"sete","debug":false,"modelsLoaded":5,"errors":[]}
{"tag":"tiles-lille-auto","query":"probe=tiles&set=lille","backend":"webgpu","set":"lille","debug":false,"modelsLoaded":1,"errors":[]}
{"tag":"tiles-lille-webgl2","query":"probe=tiles&forceWebGL&set=lille","backend":"webgl2","set":"lille","debug":false,"modelsLoaded":1,"errors":[]}
{"tag":"tiles-lyon-debug-auto","query":"probe=tiles&set=lyon&debug","backend":"webgpu","set":"lyon","debug":true,"modelsLoaded":128,"errors":[]}
{"tag":"tiles-lyon-texread-auto","query":"probe=tiles&set=lyon&texread","backend":"webgpu","set":"lyon","debug":false,"modelsLoaded":128,"texread":{"pixel":[28,30,16,255],"texSize":[385,385]},"errors":[]}
{"tag":"tiles-lyon-texread-webgl2","query":"probe=tiles&forceWebGL&set=lyon&texread","backend":"webgl2","set":"lyon","debug":false,"modelsLoaded":128,"texread":{"pixel":[28,30,16,255],"texSize":[385,385]},"errors":[]}
```

| Tileset | webgpu | webgl2 |
|---|---|---|
| lyon (b3dm, textures) | 128 modèles, visibles, 0 erreur | 128 modèles, visibles, 0 erreur |
| sete (`.pnts`) | 5 modèles, **capture noire** (0 px non noir). Erreur WebGPU `Vertex buffer arrayStride (3) is not a multiple of 4` → pipeline `PointsMaterial` invalide | 5 modèles, visibles (points de 1 px), 0 erreur |
| lille (maillage) | 1 modèle (racine à cette distance), visible, 0 erreur | 1 modèle, visible, 0 erreur |
| lyon + `DebugTilesPlugin` | 128 modèles, boîtes affichées, 0 erreur | non exécuté (le plan ne le demande que sur auto) |
| lyon + `TextureReadUtility` | lecture `[28,30,16,255]`, rendu WebGPU inchangé, 0 erreur | même pixel, 0 erreur |

`[pageerror]` : aucun sur toutes les exécutions. Seul `console.error` relevé : l'erreur de stride ci-dessus (sete/webgpu). Avertissement `KTX2Loader.detectSupportAsync()` déprécié (r182 recommande `detectSupport()` après `await renderer.init()`).

**Verdict : OK avec réserve.** Aucun plugin incompatible : `GLTFExtensionsPlugin` (draco/ktx2), `GLTFStructuralMetadataExtension`, `GLTFMeshFeaturesExtension`, `GLTFCesiumRTCExtension`, `ImplicitTilingPlugin` et `DebugTilesPlugin` fonctionnent. Le `WebGLRenderer` interne de `TextureReadUtility` cohabite sans erreur avec WebGPU. Le seul blocage est la contrainte WebGPU d'alignement des attributs sur 4 octets, qui touche les couleurs RGB `Uint8` des `.pnts`. **Action S7** : garder 0.5.3. Comme iTowns remplace le matériau des points (S5), convertir/padder en RGBA les attributs `color` `Uint8×3` (et plus généralement tout attribut de stride non multiple de 4) à l'ajout du modèle (`load-model`).

## Spike C — Points

Critère : à 5 M de points, FPS `node` WebGL2 ≥ 70 % du FPS `classic`.

Exécution du plan, couleurs `Uint8×3` (RGB) :

```json
{"tag":"points-1000000-classic","query":"probe=points&n=1000000&mode=classic","mode":"classic","backend":"webgl-classic","n":1000000,"fps":59.99828576326391,"frameMs":{"p50":16.69999999552965,"p95":21.30000000447035}}
{"tag":"points-1000000-node-auto","query":"probe=points&n=1000000&mode=node","mode":"node","backend":"webgpu","n":1000000,"fps":59.971556347622126,"frameMs":{"p50":16.69999999552965,"p95":19.5}}
{"tag":"points-1000000-node-webgl2","query":"probe=points&forceWebGL&n=1000000&mode=node","mode":"node","backend":"webgl2","n":1000000,"fps":59.98286203941731,"frameMs":{"p50":16.69999999552965,"p95":20}}
{"tag":"points-5000000-classic","query":"probe=points&n=5000000&mode=classic","mode":"classic","backend":"webgl-classic","n":5000000,"fps":50.218089990806526,"frameMs":{"p50":19.899999998509884,"p95":22.100000001490116}}
{"tag":"points-5000000-node-auto","query":"probe=points&n=5000000&mode=node","mode":"node","backend":"webgpu","n":5000000,"fps":60.019892307179994,"frameMs":{"p50":16.700000002980232,"p95":20}}
{"tag":"points-5000000-node-webgl2","query":"probe=points&forceWebGL&n=5000000&mode=node","mode":"node","backend":"webgl2","n":5000000,"fps":53.7386764931675,"frameMs":{"p50":18.599999994039536,"p95":21}}
```

`node-auto` (WebGPU) avec RGB `Uint8×3` : erreur `Vertex buffer arrayStride (3) is not a multiple of 4`, capture noire (0 px non noir). Ses FPS mesurent une frame vide et **ne sont pas valides**.

Taille réelle des points (n = 3000, couleurs RGBA). Longueurs de segments les plus fréquentes : `classic` 4/3 px (3 px + AA), `node` (THREE.Points) **1/2 px** sur les deux backends, `sprite` 4/3 px sur les deux backends. `sizeNode` est donc ignoré sur `THREE.Points` en r182, comme le documente `PointsNodeMaterial` (« WebGPU only supports point primitives with a pixel size of 1 », aussi en WebGL2 via ce renderer).

```json
{"tag":"points-3000-classic","query":"probe=points&n=3000&mode=classic&rgba","mode":"classic","backend":"webgl-classic","n":3000,"fps":59.99931429348963,"frameMs":{"p50":16.69999999552965,"p95":18.799999997019768}}
{"tag":"points-3000-node-auto","query":"probe=points&n=3000&mode=node&rgba","mode":"node","backend":"webgpu","n":3000,"fps":59.93048064243946,"frameMs":{"p50":16.69999999552965,"p95":18.899999998509884}}
{"tag":"points-3000-node-webgl2","query":"probe=points&forceWebGL&n=3000&mode=node&rgba","mode":"node","backend":"webgl2","n":3000,"fps":59.99828576326391,"frameMs":{"p50":16.69999999552965,"p95":18.5}}
{"tag":"points-3000-sprite-auto","query":"probe=points&n=3000&mode=sprite&rgba","mode":"sprite","backend":"webgpu","n":3000,"fps":60.00240009598851,"frameMs":{"p50":16.69999999552965,"p95":16.900000005960464}}
{"tag":"points-3000-sprite-webgl2","query":"probe=points&forceWebGL&n=3000&mode=sprite&rgba","mode":"sprite","backend":"webgl2","n":3000,"fps":59.99931429356625,"frameMs":{"p50":16.69999999552965,"p95":16.80000000447035}}
```

Mesure complète avec couleurs RGBA `Uint8×4` (même entrée pour tous) :

```json
{"tag":"points-1000000-rgba-classic","query":"probe=points&n=1000000&mode=classic&rgba","mode":"classic","backend":"webgl-classic","n":1000000,"fps":59.99931429348963,"frameMs":{"p50":16.69999999552965,"p95":16.80000000447035}}
{"tag":"points-1000000-rgba-node-auto","query":"probe=points&n=1000000&mode=node&rgba","mode":"node","backend":"webgpu","n":1000000,"fps":59.99931429348963,"frameMs":{"p50":16.69999999552965,"p95":17}}
{"tag":"points-1000000-rgba-node-webgl2","query":"probe=points&forceWebGL&n=1000000&mode=node&rgba","mode":"node","backend":"webgl2","n":1000000,"fps":59.99828576326391,"frameMs":{"p50":16.69999999552965,"p95":21.700000002980232}}
{"tag":"points-1000000-rgba-sprite-auto","query":"probe=points&n=1000000&mode=sprite&rgba","mode":"sprite","backend":"webgpu","n":1000000,"fps":59.93869128144334,"frameMs":{"p50":16.700000002980232,"p95":22}}
{"tag":"points-1000000-rgba-sprite-webgl2","query":"probe=points&forceWebGL&n=1000000&mode=sprite&rgba","mode":"sprite","backend":"webgl2","n":1000000,"fps":60.0168047053635,"frameMs":{"p50":17.200000002980232,"p95":19.80000000447035}}
{"tag":"points-5000000-rgba-classic","query":"probe=points&n=5000000&mode=classic&rgba","mode":"classic","backend":"webgl-classic","n":5000000,"fps":40.47131739919054,"frameMs":{"p50":24.5,"p95":28.80000000447035}}
{"tag":"points-5000000-rgba-node-auto","query":"probe=points&n=5000000&mode=node&rgba","mode":"node","backend":"webgpu","n":5000000,"fps":40.28081482333985,"frameMs":{"p50":24.600000001490116,"p95":29.799999997019768}}
{"tag":"points-5000000-rgba-node-webgl2","query":"probe=points&forceWebGL&n=5000000&mode=node&rgba","mode":"node","backend":"webgl2","n":5000000,"fps":43.475020495398994,"frameMs":{"p50":23.19999999552965,"p95":26.799999997019768}}
{"tag":"points-5000000-rgba-sprite-auto","query":"probe=points&n=5000000&mode=sprite&rgba","mode":"sprite","backend":"webgpu","n":5000000,"fps":25.181305398879978,"frameMs":{"p50":39.5,"p95":45.899999998509884}}
{"tag":"points-5000000-rgba-sprite-webgl2","query":"probe=points&forceWebGL&n=5000000&mode=sprite&rgba","mode":"sprite","backend":"webgl2","n":5000000,"fps":26.677032599336865,"frameMs":{"p50":37.100000001490116,"p95":39.100000001490116}}
{"tag":"points-10000000-rgba-classic","query":"probe=points&n=10000000&mode=classic&rgba","mode":"classic","backend":"webgl-classic","n":10000000,"fps":17.576281059803474,"frameMs":{"p50":56.5,"p95":63.20000000298023}}
{"tag":"points-10000000-rgba-node-auto","query":"probe=points&n=10000000&mode=node&rgba","mode":"node","backend":"webgpu","n":10000000,"fps":19.324525030778027,"frameMs":{"p50":51.5,"p95":56}}
{"tag":"points-10000000-rgba-node-webgl2","query":"probe=points&forceWebGL&n=10000000&mode=node&rgba","mode":"node","backend":"webgl2","n":10000000,"fps":19.357764675949426,"frameMs":{"p50":51,"p95":58.100000001490116}}
{"tag":"points-10000000-rgba-sprite-auto","query":"probe=points&n=10000000&mode=sprite&rgba","mode":"sprite","backend":"webgpu","n":10000000,"fps":9.061347914336256,"frameMs":{"p50":111.89999999850988,"p95":119.20000000298023}}
{"tag":"points-10000000-rgba-sprite-webgl2","query":"probe=points&forceWebGL&n=10000000&mode=sprite&rgba","mode":"sprite","backend":"webgl2","n":10000000,"fps":9.747348721149061,"frameMs":{"p50":102.60000000149012,"p95":105.89999999850988}}
```

| FPS (RGBA) | classic (3 px) | node-auto (1 px) | node-webgl2 (1 px) | sprite-auto (3 px) | sprite-webgl2 (3 px) |
|---|---|---|---|---|---|
| 1 M | 60,0 | 60,0 | 60,0 | 59,9 | 60,0 |
| 5 M | 40,5 | 40,3 (100 %) | 43,5 (107 %) | 25,2 (62 %) | 26,7 (**66 %**) |
| 10 M | 17,6 | 19,3 (110 %) | 19,4 (110 %) | 9,1 (52 %) | 9,8 (55 %) |

À 1 M, toutes les configurations plafonnent au vsync (60 Hz) et ne permettent pas de les départager. Bruit : `classic` 5 M vaut 50,2 fps en RGB et 40,5 fps en RGBA (une exécution chacun).

**Verdict : KO.** Le chemin qui respecte la taille (`Sprite` instancié) atteint 66 % de `classic` sur WebGL2 à 5 M, sous le seuil de 70 %. Le chemin `THREE.Points` est à parité, voire plus rapide, mais limité à 1 px. **Recommandation S5** :
1. `PointsMaterial` sur `THREE.Points` (1 px) quand la taille effective vaut ≤ 1, `Sprite` instancié (`count = n`, attributs `InstancedBufferAttribute`) sinon.
2. Réduire le budget de points par défaut (`pointBudget`) en mode sprite, ou le rendre dépendant du mode (×0,6 environ pour un temps de frame équivalent).
3. Des attributs de couleur RGBA `Uint8×4`, ou alignés sur 4 octets, dans tous les parseurs (obligatoire sur WebGPU).
4. Mesurer de nouveau sur `PointCloudRenderer` réel en S5 (EDL inclus).

## Spike D — Atmosphère et post-traitement

Critère : les deux scènes s'affichent sur les deux backends sans `[pageerror]`, ciel non noir.

```json
{"tag":"atmo-sky-auto","query":"probe=atmosphere&scene=sky","backend":"webgpu","scene":"skyBackground"}
{"tag":"atmo-post-auto","query":"probe=atmosphere&scene=post","backend":"webgpu","scene":"aerialPerspective+PostProcessing"}
{"tag":"atmo-sky-webgl2","query":"probe=atmosphere&forceWebGL&scene=sky","backend":"webgl2","scene":"skyBackground"}
{"tag":"atmo-post-webgl2","query":"probe=atmosphere&forceWebGL&scene=post","backend":"webgl2","scene":"aerialPerspective+PostProcessing"}
{"tag":"atmo-sky-webgl2-patched","query":"probe=atmosphere&forceWebGL&scene=sky&patchStructs","backend":"webgl2","scene":"skyBackground","patchStructs":true}
{"tag":"atmo-post-webgl2-patched","query":"probe=atmosphere&forceWebGL&scene=post&patchStructs","backend":"webgl2","scene":"aerialPerspective+PostProcessing","patchStructs":true}
```

| Scène | webgpu | webgl2 (sans correctif) | webgl2 + `patchStructs` |
|---|---|---|---|
| `skyBackground` | ciel bleu, sol éclairé, 0 erreur | **ciel noir**, `ERROR: 0:48: 'DensityProfile' : syntax error` (fragment) | identique à WebGPU (468 416 contre 468 414 px non noirs), 0 erreur |
| `aerialPerspective` + `PostProcessing` + `pass()` | ciel et brume atmosphérique sur le sol, 0 erreur | **capture entièrement noire**, même erreur | identique à WebGPU (468 196 px), 0 erreur |

Cause sur WebGL2 : `GLSLNodeBuilder` (r182) émet les structs dans leur ordre d'enregistrement. Or `AtmosphereParameters` contient des `DensityProfile`, qui contiennent des `DensityProfileLayer`. GLSL exige la déclaration avant l'usage, ce qui n'est pas le cas en WGSL. Une fois l'ordre corrigé, le vertex shader échoue à son tour (`'AtmosphereParameters' : undeclared identifier`), parce que le template vertex r182 n'inclut pas `${shaderData.structs}`. Le correctif de la sonde (environ 25 lignes, appliqué sur le prototype obtenu via `renderer.backend.createNodeBuilder`) fait deux choses : (1) tri topologique de `this.structs[stage]` dans `getStructs`, (2) injection des définitions de structs dans `_getGLSLVertexCode`. Dans three r187, le template vertex inclut désormais les structs, mais `getStructs` ne trie toujours pas (vérifié sur `r187/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js`).

Avertissements non bloquants (post, deux backends) : `THREE.TSL: Declaration name 'f_cameraFar' … already in use. Renamed`.

**Verdict.**
- Q1 (takram `/webgpu`) : OK sur WebGPU, KO sur WebGL2 sans correctif, OK avec le correctif de `GLSLNodeBuilder`.
- Q2 (`PostProcessing` + `pass()` à la place d'`EffectComposer`) : OK sur les deux backends. Le chaînage scène → nœud plein écran (lecture `output` + `depth`) fonctionne.

**Recommandations.**
- S6 : adopter `PostProcessing` + `pass()`.
- S7 : adopter `@takram/three-atmosphere/webgpu` 0.19.1. Le correctif `GLSLNodeBuilder` sera livré dans iTowns (module isolé, appliqué à l'init du renderer, retiré dès qu'une version de three corrigée sera adoptée), et un correctif sera proposé upstream à three.js. La résolution de `@takram/three-geospatial/webgpu` par webpack ne pose pas de problème.

## Spike E — CI

Critère : `backend === 'webgpu'` en headless SwiftShader, avec une capture de rendu non noire.

```json
{"tag":"ci-auto","query":"probe=ci","navigatorGpu":true,"adapter":"apple","backend":"webgpu"}
{"tag":"ci-webgl2","query":"probe=ci&forceWebGL","navigatorGpu":true,"adapter":"apple","backend":"webgl2"}
{"tag":"ci-headless-swiftshader","query":"probe=ci","navigatorGpu":true,"adapter":"google","backend":"webgpu"}
{"tag":"ci-headless","query":"probe=ci","navigatorGpu":true,"adapter":"apple","backend":"webgpu"}
{"tag":"ci-headless-ciflags","query":"probe=ci","chromeArgs":["--no-sandbox","--use-angle=swiftshader"],"navigatorGpu":true,"adapter":null,"backend":"webgl2"}
{"tag":"ci-headless-ciflags-unsafewebgpu","query":"probe=ci","chromeArgs":["--no-sandbox","--use-angle=swiftshader","--enable-unsafe-webgpu"],"navigatorGpu":true,"adapter":"google","backend":"webgpu"}
{"tag":"readback-headless-swiftshader","query":"probe=readback","chromeArgs":["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--use-angle=swiftshader","--enable-unsafe-swiftshader"],"backend":"webgpu","px1":{"ms":{"p50":215.20000000298023,"p95":270.8999999985099,"max":389.59999999403954},"framesLate":{"p50":2,"p95":2,"max":2}},"px5":{"ms":{"p50":213.30000000447035,"p95":232.20000000298023,"max":276.3999999985099},"framesLate":{"p50":2,"p95":2,"max":2}},"full":{"ms":{"p50":209.29999999701977,"p95":230.80000000447035,"max":232},"framesLate":{"p50":2,"p95":2,"max":2}}}
{"tag":"readback-headless-ciflags","query":"probe=readback","chromeArgs":["--no-sandbox","--use-angle=swiftshader"],"backend":"webgl2","px1":{"ms":{"p50":213.5,"p95":264.6000000014901,"max":795.6000000014901},"framesLate":{"p50":3,"p95":3,"max":3}},"px5":{"ms":{"p50":252.60000000149012,"p95":286.20000000298023,"max":851.3999999985099},"framesLate":{"p50":4,"p95":4,"max":4}},"full":{"ms":{"p50":254,"p95":362.59999999403954,"max":382.80000000447035},"framesLate":{"p50":3,"p95":3,"max":3}}}
{"tag":"readback-headless-ciflags-unsafewebgpu","query":"probe=readback","chromeArgs":["--no-sandbox","--use-angle=swiftshader","--enable-unsafe-webgpu"],"backend":"webgpu","px1":{"ms":{"p50":216.5,"p95":479.79999999701977,"max":2068.7999999970198},"framesLate":{"p50":2,"p95":2,"max":2}},"px5":{"ms":{"p50":265.6000000014901,"p95":495.6000000014901,"max":3235.2999999970198},"framesLate":{"p50":2,"p95":3,"max":3}},"full":{"ms":{"p50":299.29999999701977,"p95":425.19999999552965,"max":719.6999999955297},"framesLate":{"p50":3,"p95":3,"max":3}}}
```

| Flags (headless) | Adaptateur | Backend | Rendu (`readback`) |
|---|---|---|---|
| CI actuels : `--no-sandbox --use-angle=swiftshader` | aucun (« No available adapters ») | webgl2 | non noir (134 518 px), lecture ≈ 214 ms, 3 frames |
| CI + `--enable-unsafe-webgpu` | `google` (SwiftShader) | **webgpu** | non noir (128 207 px), lecture ≈ 217 ms, 2 frames |
| `--enable-unsafe-webgpu --ignore-gpu-blocklist --use-angle=swiftshader --enable-unsafe-swiftshader` | `google` | webgpu | non noir (131 668 px) |
| `--enable-unsafe-webgpu --ignore-gpu-blocklist` (headless, GPU) | `apple` | webgpu | — |

La capture de `ci-headless-swiftshader` est noire, ce qui est attendu puisque la sonde `ci` ne dessine rien. Le rendu a été vérifié avec `readback`.

**Verdict : OK avec réserve.** Le seul flag Chrome à ajouter aux flags CI actuels pour obtenir WebGPU est `--enable-unsafe-webgpu` (le rendu passe alors par SwiftShader/Dawn). **Recommandation** pour `test/hooks_functional.js` : ajouter `--enable-unsafe-webgpu`, puis passer chaque exemple deux fois (auto → webgpu, puis `forceWebGL`). Ce résultat a été obtenu sur macOS. Il reste à le confirmer sur le runner Linux de la CI dès S1 (Dawn SwiftShader/Vulkan). En SwiftShader, les lectures GPU prennent environ 200 ms : les tests fonctionnels doivent attendre les lectures asynchrones, sans compter sur un nombre de frames.

## Changements à apporter à la spec

1. §4.3-5 (Points) et ligne S5 : `THREE.Points` 1 px quand la taille vaut ≤ 1, `Sprite` instancié sinon, attributs alignés sur 4 octets (RGBA). Mise à jour de la ligne de risque correspondante (§8).
2. §4.3-8 (Picking), §8 et §10-2 : le raycast CPU devient le chemin principal des contrôles, et la lecture GPU asynchrone sert d'affinage et au picking (spike A KO sur WebGL2).
3. §4.3-7 / §4.3-9, ligne S7 et §8 : takram `/webgpu` est utilisable avec un correctif `GLSLNodeBuilder` livré par iTowns. 3d-tiles-renderer est conservé en 0.5.3, avec normalisation des attributs non alignés.
4. §7 (Tests) : flag `--enable-unsafe-webgpu` en CI, à confirmer sur Linux en S1.
