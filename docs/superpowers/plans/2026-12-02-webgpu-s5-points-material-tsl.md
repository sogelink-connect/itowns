# WebGPU S5 — `PointsMaterial` en TSL — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** les nuages de points (Potree 1/2, COPC/LAS/LAZ, pnts) s'affichent avec `WebGPURenderer` sur les deux backends, avec la même apparence qu'en GLSL : modes de couleur, tailles, formes, picking.

**Architecture :**
- `PointsMaterial` devient un `PointsNodeMaterial`. Le graphe TSL vit dans `Renderer/Nodes/points/*.ts`. `mode`, `shape`, `sizeMode` et `picking` sont des **variantes** choisies au build du shader ; elles changent rarement (`needsUpdate`). Les autres réglages sont des nœuds `uniform` dont la valeur reste accessible par `material.uniforms.<nom>.value`.
- WebGPU ne dessine que des points de 1 px. Au-delà, chaque point devient un sprite instancié (un quad par point). Pour ne rien changer au graphe de scène, c3DEngine installe une `renderObjectFunction`. Elle remplace au rendu un `THREE.Points` dont le matériau a `usesSprites` vrai par un `THREE.Mesh` mandataire mis en cache. Sa géométrie est une `InstancedBufferGeometry` (quad + attributs du nuage en `InstancedBufferAttribute`, mêmes tableaux). Picking, debug et providers continuent de voir des `THREE.Points`.
- Les attributs de points sont alignés sur 4 octets et dans un format accepté par WebGPU par `alignPointAttributes`, appelé au chargement.

**Tech Stack :** three r182 (`three/webgpu`, `three/tsl`, `PointsNodeMaterial`, `Renderer.setRenderObjectFunction`), TypeScript pour les nœuds, mocha + babel (unit), puppeteer (functional).

**Spec :** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (§4.3-5, §5 — S5 —). Mesures du spike : `docs/superpowers/spikes/2026-11-01-webgpu-s0-findings.md` (Spike C).

## Global Constraints

- Branche `feat/webgpu` (worktree `.worktrees/webgpu`). Ne pas pousser ni merger dans `master` avant la fin de S8.
- three `^0.182.0`. Classes du cœur depuis `'three'`, NodeMaterials depuis `'three/webgpu'`, fonctions TSL depuis `'three/tsl'`.
- Spec §4.3-5 : « `PointsMaterial extends PointsNodeMaterial`. `sizeNode` porte les modes de taille, `colorNode` les modes de couleur (classification par texture LUT). `THREE.Points` si la taille effective est ≤ 1, sinon sprite instancié (`count = n`, `InstancedBufferAttribute`). Budget de points dépendant du mode. Attributs alignés sur 4 octets (RGBA `Uint8×4`). »
- Spike C : en mode sprite, budget ≈ ×0,6 → constante `SPRITE_POINT_BUDGET_RATIO = 0.6`.
- Règle GLSL→TSL de la spec : un réglage qui change rarement devient une propriété JS + `needsUpdate` (variante) ; un réglage qui change souvent devient un `uniform` (avec `select`/`If` si besoin).
- Parité avec le GLSL actuel (`PointsVS.glsl`, `PointsFS.glsl`) : couleur `pow(rgb, 2.2)`, `max(rgb, ambientBoost)`, alpha 0 pour une classe masquée (pas de `discard`), `transparent: true` par défaut, taille en **pixels physiques** (comme `gl_PointSize` : sans `screenDPR`, sans l'atténuation propre de three).
- Hors périmètre (S6) : `PointCloudRenderer`, EDL, HQ Splats et les defines `HQ_DEPTH_PASS`/`HQ_WEIGHTED`. `PointsMaterial` garde une propriété `defines = {}` inerte pour que `HQSplatsMaterials.ts` compile et s'exécute sans erreur. Hors périmètre (S7) : `OGC3DTilesLayer`/`referPointsMaterialProperties`. Hors périmètre (S8) : suppression de `PointsVS.glsl`/`PointsFS.glsl` (plus importés après la Task 3, supprimés en S8 avec les autres `.glsl`).
- `PointsMaterial.js` reste en JavaScript (les `@ts-expect-error` de `PointCloudLayer.ts`, `HQSplatsMaterials.ts`, `PotreeLayer.ts`, `Potree2Layer.ts` deviendraient inutiles et casseraient `typecheck`).
- Les deux backends doivent passer les tests fonctionnels (`WEBGPU=1` et sans).
- Tests unitaires verts après **chaque** commit : `cd packages/Main && npm run test-unit`. Un seul fichier : `cd packages/Main && npm run base-test-unit -- test/unit/<f>.js`.
- Tests fonctionnels : `npm run build` puis `npx mocha -t 200000 --require test/hooks_functional.js test/functional/<f>.js` (WebGL 2), et la même commande préfixée par `WEBGPU=1` (WebGPU).
- Pas de commentaire superflu. ESLint (`npx eslint <fichiers>`) et `npm run typecheck` (racine, après `npm run build`) propres.
- Commits conventionnels, pied `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`, `git commit --no-verify`, `git add` de chemins explicites.

## Review Focus

1. **Variante changée sans `needsUpdate`** : `ReferencingLayerProperties` (3D Tiles pnts) remplace `uniforms.mode.value`, `uniforms.shape.value`, `uniforms.sizeMode.value` par des getters liés à la couche. Un changement de `layer.pntsMode` doit changer le rendu à l'image suivante. → Task 3, test `syncVariant détecte un getter externe`, et Task 4, la `renderObjectFunction` appelle `syncVariant()` avant chaque rendu.
2. **Matériau partagé entre `Points` (1 px) et sprites** : un même matériau sert à des objets des deux chemins et deux variantes ne doivent pas partager le même shader en cache. → Task 3, test `customProgramCacheKey distingue les variantes`, et Task 5, cas `switch` (1 px puis 9 px puis 1 px sur le même matériau).
3. **Uniformes par nœud en mode ADAPTIVE** : `PointCloudLayer` écrit `nodeStartOffset`, `nodeDepth`… dans `pts.onBeforeRender`. Le mandataire doit relayer cet appel, et chaque nœud doit garder ses propres valeurs. → Task 4, test `relaie onBeforeRender`, et Task 5, cas `adaptive` à deux profondeurs.
4. **Géométries sans certains attributs** (pnts sans `classification`, Potree sans `color`, nuage sans `unique_id`) : aucun avertissement `AttributeNode`, et la valeur de repli du GLSL (0, ou couleur blanche en mode COLOR). → Task 2, `optionalAttribute`, et Task 5, cas `noColor`.
5. **Géométrie modifiée ou détruite** : un nuage dont la géométrie est `dispose()` ou reçoit un nouvel attribut ne doit ni fuir de mandataire ni dessiner un mandataire périmé. → Task 4, tests `dispose` et `reconstruit`.

---

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Utils/PointAttributes.ts` | Create | `alignPointAttributes(geometry)` : formats d'attributs valides en WebGPU |
| `packages/Main/test/unit/pointattributes.js` | Create | Tests de `alignPointAttributes` |
| `packages/Main/src/Provider/PointCloudProvider.js`, `packages/Main/src/Provider/3dTilesProvider.js` | Modify | Appel de `alignPointAttributes` avant création des `Points` |
| `packages/Main/src/Renderer/Nodes/points/attributes.ts` | Create | `optionalAttribute`, `pointPosition` |
| `packages/Main/src/Renderer/Nodes/points/color.ts` | Create | `pointColorNode(variant, refs)` : modes de couleur, LUT, visibilité |
| `packages/Main/src/Renderer/Nodes/points/size.ts` | Create | `adaptiveLOD`, `pointSizeNode(sizeMode, refs)` en pixels physiques |
| `packages/Main/src/Renderer/Nodes/points/shape.ts` | Create | `circleDiscard()` |
| `packages/Main/test/unit/nodes_points.js` | Create | Tests de structure des nœuds |
| `packages/Main/src/Renderer/PointsMaterial.js` | Modify (réécriture) | `PointsNodeMaterial` iTowns, variantes, `usesSprites`, `effectivePointBudget` |
| `packages/Main/test/unit/pointsmaterial.js` | Modify (réécriture) | Tests de l'API du matériau |
| `packages/Main/src/Renderer/PointSprites.ts` | Create | Mandataire sprite et `createPointsRenderObjectFunction(renderer)` |
| `packages/Main/test/unit/pointsprites.js` | Create | Tests du mandataire |
| `packages/Main/src/Renderer/c3DEngine.js` | Modify | Installation de la `renderObjectFunction` |
| `packages/Main/src/Layer/PointCloudLayer.ts` | Modify | Budget via `material.effectivePointBudget` |
| `test/functional/pages/points_material.html`, `test/functional/points_material.js` | Create | Contrôle au pixel sur les deux backends |
| `test/functional/potree_3d_map.js`, `potree_25d_map.js`, `potree2_25d_map.js` | Modify | Au moins un point visible à l'écran |

---

### Task 1 : alignement des attributs de points

**Files:**
- Create: `packages/Main/src/Utils/PointAttributes.ts`
- Create: `packages/Main/test/unit/pointattributes.js`
- Modify: `packages/Main/src/Provider/PointCloudProvider.js` (sur la géométrie parsée, avant l'ajout de `unique_id`), `packages/Main/src/Provider/3dTilesProvider.js` (sur `result.point.geometry`, avant `new THREE.Points`)

**Interfaces:**
- Produces : `alignPointAttributes(geometry: THREE.BufferGeometry): THREE.BufferGeometry` (même objet, modifié en place, renvoyé pour le chaînage).

Règles (un attribut entrelacé ou déjà conforme n'est pas touché) :
- `Uint8Array`, `itemSize` 3, `normalized` → `Uint8Array` `itemSize` 4, alpha 255 (cas pnts `color`).
- `Uint8Array`/`Uint16Array`/`Int8Array`/`Int16Array`, `normalized`, `itemSize` 1 ou 3 → `Float32Array`, même `itemSize`, valeur normalisée (`v/255`, `v/65535`, `max(v/127, -1)`, `max(v/32767, -1)`), `normalized` faux. (Potree 1 `intensity` et `classification` ; WebGPU n'a pas de format `unorm8`/`unorm16` simple ni ×3.)
- Les autres attributs (non normalisés ×1 : three les convertit lui-même en 32 bits ; ×2 et ×4) restent tels quels.
- Le nouvel attribut remplace l'ancien sous le même nom (`geometry.setAttribute`), `usage` conservé.

- [ ] **Step 1 : écrire les tests**

`test/unit/pointattributes.js`, `describe('alignPointAttributes')` :
- `it('expands normalized Uint8 RGB to RGBA')` : `color` `Uint8Array([10, 20, 30, 40, 50, 60])` ×3 normalisé → `array` `Uint8Array([10, 20, 30, 255, 40, 50, 60, 255])`, `itemSize` 4, `normalized` vrai.
- `it('converts normalized single-channel integers to float')` : `intensity` `Uint16Array([0, 65535])` ×1 normalisé → `Float32Array([0, 1])`, `normalized` faux ; `classification` `Uint8Array([255])` → `Float32Array([1])`.
- `it('keeps attributes WebGPU already accepts')` : `position` `Float32Array` ×3, `classification` `Uint16Array` ×1 non normalisé, `unique_id` `Uint8Array` ×4 normalisé : `geometry.getAttribute(name)` est le **même objet** avant et après.
- `it('returns the geometry')`.

- [ ] **Step 2 : vérifier l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pointattributes.js` — Expected : FAIL (module introuvable).

- [ ] **Step 3 : implémenter `alignPointAttributes` et l'appeler dans les deux providers**

- [ ] **Step 4 : vérifier**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pointattributes.js test/unit/pnts_parser.js test/unit/potree.js test/unit/potree2.js test/unit/pointcloudlayer.js` — Expected : PASS.

- [ ] **Step 5 : commit**

```bash
npx eslint packages/Main/src/Utils/PointAttributes.ts packages/Main/src/Provider/PointCloudProvider.js packages/Main/src/Provider/3dTilesProvider.js packages/Main/test/unit/pointattributes.js
git add packages/Main/src/Utils/PointAttributes.ts packages/Main/src/Provider/PointCloudProvider.js packages/Main/src/Provider/3dTilesProvider.js packages/Main/test/unit/pointattributes.js
git commit --no-verify -m "feat(points): align point attributes on WebGPU vertex formats

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2 : nœuds TSL des points

**Files:**
- Create: `packages/Main/src/Renderer/Nodes/points/attributes.ts`, `color.ts`, `size.ts`, `shape.ts`
- Create: `packages/Main/test/unit/nodes_points.js`

Style : celui de `Renderer/Nodes/tile/*.ts` (fonctions qui renvoient des nœuds, `Fn` de `three/tsl`, types `Node` de `three/webgpu`).

**Interfaces:**
- Consumes : `PNTS_MODE`, `PNTS_SHAPE`, `PNTS_SIZE_MODE` (valeurs numériques inchangées, importées de `Renderer/PointsMaterial`).
- Produces :
  - `optionalAttribute(name: string, type: 'float' | 'vec3' | 'vec4', fallback: Node): Node` — un `Fn` qui, au build, renvoie `attribute(name, type)` converti en `type` (les attributs entiers deviennent `float`) si `builder.geometry.hasAttribute(name)`, sinon `fallback`. Aucun avertissement pour un attribut absent.
  - `pointPosition: Node` (`vec3`) — `attribute('instancePosition', 'vec3')` si la géométrie construite a `instancePosition` (mandataire sprite), sinon `positionGeometry`.
  - `interface PointRefs` : `{ classificationTexture, discreteTexture, visibilityTexture, gradientTexture, visibleNodes: Node /* texture() */; intensityRange, elevationRange, angleRange: Node /* vec2 */; scale, minAttenuatedSize, maxAttenuatedSize, octreeSpacing, nodeDepth, nodeStartOffset: Node /* float */; octreeSize, nodeBBoxMin: Node /* vec3 */; size: Node /* float, materialPointSize */ }`.
  - `pointColorNode(mode: number, picking: boolean, refs: PointRefs): Node` (`vec4`, évalué au vertex avec `varying`).
  - `adaptiveLOD(refs: PointRefs): Node` (`float`).
  - `pointSizeNode(sizeMode: number, refs: PointRefs): Node` (`float`, pixels physiques).
  - `circleDiscard(): void` — à appeler dans un `Fn` de fragment.

Logique (transcription de `PointsVS.glsl` ; l'index `classification` sert à la fois à la LUT de classification et à la visibilité) :
- Lecture des LUT 256×1 (classification, discrete, visibility) par `textureLoad(lut, ivec2(clamp(int(v), 0, 255), 0))` (texel exact ; même texel que `uv = v/255` sur une texture 256 de large).
- `picking` → `optionalAttribute('unique_id', 'vec4', vec4(0))`, sans `pow` ni visibilité.
- Sinon, selon `mode` (choisi en JS, une seule branche dans le graphe) :
  - COLOR : `optionalAttribute('color', 'vec4', vec4(1))` ; un `color` ×3 donne `vec4(rgb, 1)`.
  - CLASSIFICATION : LUT classification à `classification`.
  - NORMAL : `vec4(abs(normal), 1)`.
  - RETURN_NUMBER : LUT discrete à `returnNumber`. RETURN_COUNT : LUT discrete à `numberOfReturns`. POINT_SOURCE_ID : LUT discrete à `mod(pointSourceID, 8)`.
  - RETURN_TYPE : `returnNumber > numberOfReturns` → 4 ; `returnNumber == 1` → (`numberOfReturns == 1` ? 0 : 1) ; sinon (`returnNumber == numberOfReturns` ? 3 : 2) ; puis LUT discrete. Utiliser `select`.
  - SCAN_ANGLE / INTENSITY / ELEVATION : `i = (v - range.x) / (range.y - range.x)`, puis `texture(gradientTexture, vec2(i, 1 - i))`. ELEVATION utilise `pointPosition.z`.
  - puis `rgb = pow(rgb, 2.2)`.
- Visibilité (hors picking) : `alpha = 0` si `textureLoad(visibility, classification).r == 0`.
- `adaptiveLOD` : `Loop` de 0 à 30 inclus avec `Break`, transcription exacte de `getLOD()`. `numberOfOnes(mask, index - 1)` vaut `countOneBits(mask & ((1 << index) - 1))` ; avec `index = 0`, le masque est 0. Lecture `textureLoad(visibleNodes, ivec2(iOffset, 0))`, canaux ×255 arrondis.
- `pointSizeNode` : `perspective = cameraProjectionMatrix.element(2).element(3).equal(-1)`, `z = positionView.z.negate()` :
  - VALUE : `size` ;
  - ATTENUATED : `select(perspective, clamp(size * scale / z, minAttenuatedSize, maxAttenuatedSize), size)` ;
  - ADAPTIVE : `select(perspective, size * octreeSpacing * 1.7 / exp2(adaptiveLOD) * scale / z, size)`.
- `circleDiscard` : `Discard()` si `length(uv() - 0.5) > 0.5`.

- [ ] **Step 1 : écrire les tests de structure**

`test/unit/nodes_points.js`. Les shaders ne se compilent pas en unitaire : on vérifie le graphe et le comportement au build avec un faux builder minimal `{ geometry, object, shaderStage: 'vertex' }` passé à `node.setup`/`Fn`, comme le fait déjà le fichier `nodes_common.js` avec `node.update`. Si un `Fn` ne peut pas être évalué hors `NodeBuilder`, ces cas passent dans le test fonctionnel de la Task 5 (cas `noColor`, `classification`) et le test unitaire se limite aux types renvoyés.
- `it('optionalAttribute falls back when the geometry lacks the attribute')` : géométrie sans `classification` → le nœud construit est le `fallback`.
- `it('optionalAttribute reads the attribute when present')` : nœud construit `isAttributeNode`, `getAttributeName()` = `'classification'`.
- `it('pointPosition uses instancePosition on sprite geometries')`.
- `it('pointColorNode returns a vec4 node for every mode')` : boucle sur `Object.values(PNTS_MODE)` × `picking` faux/vrai, `node.isNode` vrai.
- `it('pointSizeNode returns a float node for every size mode')`.

- [ ] **Step 2 : vérifier l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/nodes_points.js` — Expected : FAIL (modules introuvables).

- [ ] **Step 3 : implémenter les quatre modules**

- [ ] **Step 4 : vérifier**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/nodes_points.js` — Expected : PASS.

- [ ] **Step 5 : commit**

```bash
npx eslint packages/Main/src/Renderer/Nodes/points packages/Main/test/unit/nodes_points.js
git add packages/Main/src/Renderer/Nodes/points packages/Main/test/unit/nodes_points.js
git commit --no-verify -m "feat(points): add TSL nodes for point colors, sizes and shapes

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3 : `PointsMaterial` devient un `PointsNodeMaterial`

**Files:**
- Modify: `packages/Main/src/Renderer/PointsMaterial.js` (réécriture ; `ClassificationScheme`, `DiscreteScheme`, `generateGradientTexture`, `gradients`, les enums et les méthodes `recompute*` sont conservés)
- Modify: `packages/Main/test/unit/pointsmaterial.js` (réécriture)

**Interfaces:**
- Consumes : Task 2 (`pointColorNode`, `pointSizeNode`, `circleDiscard`, `pointPosition`).
- Produces (en plus de l'API publique actuelle : constructeur et options inchangés, `copy`, `sizeAttenuation` ↔ `sizeMode`, `gradient`, `recomputeClassification`, `recomputeDiscreteTexture`, `recomputeVisibilityTexture` avec l'évènement `material_property_changed`, `enablePicking(picking)`) :
  - `isItownsPointsMaterial = true`.
  - `uniforms` : `scale`, `minAttenuatedSize`, `maxAttenuatedSize`, `intensityRange`, `elevationRange`, `angleRange`, `gamma`, `ambientBoost`, `octreeSpacing`, `octreeSize`, `nodeDepth`, `nodeStartOffset`, `nodeBBoxMin` sont des `uniform()` TSL (groupe objet par défaut ; ne **pas** appeler `setGroup(renderGroup)`, car les valeurs par nœud écrites dans `onBeforeRender` doivent rester propres à chaque objet). `mode`, `shape`, `sizeMode`, `picking` sont de simples `{ value }`. Les propriétés de même nom du matériau lisent et écrivent `uniforms.<nom>.value`. `opacity` n'est **pas** dans `uniforms` : c'est la propriété native, lue par `materialOpacity`, ce qui fait passer `ReferencingLayerProperties` par sa branche `material.opacity`.
  - Textures : `classificationTexture`, `discreteTexture`, `visibilityTexture`, `gradientTexture`, `visibleNodes`, propriétés du matériau lues par des nœuds `texture()` qu'un nœud de mise à jour par objet resynchronise (même mécanisme que `arrayTextureNode` en S3), pour que l'affectation par `HQSplatsMaterials.syncHQSplatMaterial` reste effective.
  - `variantKey(): string` = `` `${mode}/${shape}/${sizeMode}/${picking}` ``.
  - `syncVariant(): void` : si `variantKey()` diffère de la clé du dernier graphe construit, reconstruit le graphe (`colorNode`, `sizeNode`, `fragmentNode`) et met `needsUpdate = true`.
  - `customProgramCacheKey(): string` = `super.customProgramCacheKey() + variantKey()`.
  - `get usesSprites(): boolean` : faux uniquement si `map` et `alphaMap` sont nuls, `size ≤ 1` et (`sizeMode === VALUE` ou (`sizeMode === ATTENUATED` et `maxAttenuatedSize ≤ 1`)). ADAPTIVE → vrai.
  - `effectivePointBudget(budget: number): number` = `usesSprites ? Math.round(budget * SPRITE_POINT_BUDGET_RATIO) : budget`.
  - export nommé `SPRITE_POINT_BUDGET_RATIO = 0.6`.
  - `defines = {}` (compatibilité HQSplats, inerte jusqu'à S6).

Construction du graphe (dans `syncVariant`) :
- `positionNode = pointPosition`.
- Mode normal : `colorNode` renvoie `vec4(max(materialColor.rgb * c.rgb, ambientBoost), materialColor.a * c.a)` avec `c = pointColorNode(...)`. `opacity` reste appliquée par three. `fog` vrai. `fragmentNode = null`.
- `picking` : `fragmentNode` = `Fn` qui applique `circleDiscard()` si la forme est CIRCLE et l'objet un sprite, puis renvoie `pointColorNode(mode, true, refs)` sans conversion de sortie (même principe que le mode ID de `LayeredMaterial.applyMode`). `enablePicking(true)` met `blending = NoBlending` et `fog = false` ; `enablePicking(false)` restaure les valeurs d'avant.
- `sizeNode = pointSizeNode(sizeMode, refs)`.
- Forme : `colorNode` (et le `fragmentNode` de picking) est un `Fn((builder) => …)` qui appelle d'abord `circleDiscard()` si `shape === CIRCLE` et `builder.geometry.hasAttribute('instancePosition')`, puis renvoie la couleur. Les points de 1 px ignorent la forme, comme en GLSL.
- Override de `setupVertexSprite(builder)` : même calcul que celui de `PointsNodeMaterial` r182, avec deux différences : la taille vient de `this.sizeNode` sans `mul(screenDPR)`, et sans l'atténuation propre de three (la propriété `sizeAttenuation` de ce matériau est un accesseur de `sizeMode`). La projection de départ s'obtient par `SpriteNodeMaterial.prototype.setupVertex.call(this, builder)`. La partie offset s'écrit avec les mêmes nœuds que three r182 (`positionGeometry.xy`, `viewportSize`, `mvp.w`).
- `setDefaultValues` de three appelle `this.sizeAttenuation = true` : il ne doit pas écraser le `sizeMode` passé en option (affecter `sizeMode` **après** `super()` ; même ordre que le constructeur actuel).

- [ ] **Step 1 : réécrire les tests**

`test/unit/pointsmaterial.js` :
- `it('should default like a THREE.PointsMaterial')` et `#copy()` : conserver les deux tests actuels (comparaison de `color`, `map`, `alphaMap`, `size`, `sizeAttenuation`, `fog`).
- `#sizeAttenuation` : conserver le test actuel (synchronisation avec `sizeMode`).
- `#recomputeClassification` : conserver les deux tests actuels.
- Supprimer les tests `uvTransform`/`alphaMapTransform`, qui portaient sur le ShaderMaterial.
- `it('is a PointsNodeMaterial')` : `instanceof PointsNodeMaterial`, `isItownsPointsMaterial`.
- `it('keeps uniform values reachable through uniforms.<name>.value')` : `material.scale = 3` → `material.uniforms.scale.value === 3` ; `material.uniforms.octreeSize.value.isVector3`.
- `it('customProgramCacheKey distingue les variantes')` : clés différentes pour `mode` COLOR et CLASSIFICATION, pour `shape` CIRCLE et SQUARE, et pour `picking` faux et vrai.
- `it('syncVariant détecte un getter externe')` : `Object.defineProperty(material.uniforms.mode, 'value', { get: () => current })`, on change `current`, on appelle `syncVariant()` → `material.version` augmente et `variantKey()` reflète la nouvelle valeur ; un second `syncVariant()` sans changement laisse `version` inchangé.
- `it('usesSprites')` : défaut (ATTENUATED, max 10) → vrai ; `size = 1`, VALUE → faux ; `size = 1`, ATTENUATED, `maxAttenuatedSize = 1` → faux ; ADAPTIVE → vrai ; `size = 1`, VALUE, `map` non nul → vrai.
- `it('effectivePointBudget')` : sprites → `effectivePointBudget(1000) === 600` ; 1 px → `1000`.
- `it('enablePicking toggles NoBlending and restores blending')`.

- [ ] **Step 2 : vérifier l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pointsmaterial.js` — Expected : FAIL sur les nouveaux cas.

- [ ] **Step 3 : réécrire `PointsMaterial.js`**

Ne plus importer `PointsVS.glsl`/`PointsFS.glsl` ni `CommonMaterial` (si plus rien ne s'en sert).

- [ ] **Step 4 : vérifier**

Run : `cd packages/Main && npm run test-unit` — Expected : PASS. Ajuster aux nouvelles valeurs les tests qui lisent `material.uniforms.<x>.value` (`potree*.js`, `pointcloudlayer.js`, `3dtiles*.js`), sans changer ce qu'ils vérifient.

- [ ] **Step 5 : commit**

```bash
npx eslint packages/Main/src/Renderer/PointsMaterial.js packages/Main/test/unit/pointsmaterial.js
git add packages/Main/src/Renderer/PointsMaterial.js packages/Main/test/unit/pointsmaterial.js
git commit --no-verify -m "feat(points): port PointsMaterial to a TSL PointsNodeMaterial

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

Ajouter au `git add` les autres tests ajustés à l'étape 4.

---

### Task 4 : sprites instanciés et budget dépendant du mode

**Files:**
- Create: `packages/Main/src/Renderer/PointSprites.ts`
- Create: `packages/Main/test/unit/pointsprites.js`
- Modify: `packages/Main/src/Renderer/c3DEngine.js` (juste après la création du renderer, aussi quand un renderer est fourni)
- Modify: `packages/Main/src/Layer/PointCloudLayer.ts` (boucle de budget, ~l. 446)

**Interfaces:**
- Consumes : `material.isItownsPointsMaterial`, `material.usesSprites`, `material.syncVariant()`, `material.effectivePointBudget(n)` (Task 3).
- Produces :
  - `getSpriteProxy(points: THREE.Points): THREE.Mesh` — mandataire en cache dans une `WeakMap` indexée par `points` :
    - géométrie `InstancedBufferGeometry` : `position` = quad (`(-0.5,-0.5,0)`, `(0.5,-0.5,0)`, `(0.5,0.5,0)`, `(-0.5,0.5,0)`), `uv` = `(0,1)`, `(1,1)`, `(1,0)`, `(0,0)` (même origine que `gl_PointCoord`), index `[0, 1, 2, 0, 2, 3]` ;
    - chaque attribut du nuage devient une `InstancedBufferAttribute` qui partage le **même** `array` (même `itemSize`, `normalized`) ; `position` du nuage est renommé `instancePosition` ;
    - `instanceCount` = nombre de points du nuage (`drawRange.count` si fini, sinon `position.count`) ;
    - `proxy.matrixWorld = points.matrixWorld` (même référence), `matrixAutoUpdate = false`, `matrixWorldAutoUpdate = false` ;
    - `proxy.onBeforeRender = (r, s, c, _g, m, grp) => points.onBeforeRender(r, s, c, points.geometry, m, grp)` ;
    - `proxy.layers`, `renderOrder` et `userData` recopiés depuis `points` ;
    - reconstruit si la liste des noms d'attributs du nuage, leur `version` ou leurs `array` changent ;
    - sur `points.geometry` `'dispose'` : la géométrie du mandataire est `dispose()` et l'entrée retirée.
  - `createPointsRenderObjectFunction(renderer): (object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId) => void` :
    - si `object.isPoints && material.isItownsPointsMaterial` : `material.syncVariant()`, puis, si `material.usesSprites`, `renderer.renderObject(proxy, scene, camera, proxy.geometry, material, group, lightsNode, clippingContext, passId)` ;
    - sinon : `renderer.renderObject(object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId)`.
  - c3DEngine : `this.renderer.setRenderObjectFunction(createPointsRenderObjectFunction(this.renderer))`.
  - PointCloudLayer : la condition de budget devient `numVisiblePoints < this.material.effectivePointBudget(this.pointBudget)`. Mettre à jour la JSDoc de `pointBudget` : en mode sprite (taille effective > 1 px), le budget appliqué vaut `pointBudget × 0,6`.

- [ ] **Step 1 : écrire les tests**

`test/unit/pointsprites.js` :
- `it('builds an instanced quad sharing the point arrays')` : nuage `position` ×3 (3 points) + `color` ×4 → `proxy.geometry.isInstancedBufferGeometry`, `instanceCount === 3`, `getAttribute('instancePosition').array === points.geometry.getAttribute('position').array`, `getAttribute('color').isInstancedBufferAttribute`, `getAttribute('position').count === 4`, `index.count === 6`.
- `it('shares the world matrix')` : `proxy.matrixWorld === points.matrixWorld`.
- `it('relaie onBeforeRender')` : un espion sur `points.onBeforeRender` reçoit `points.geometry` et le matériau passés au mandataire.
- `it('is cached')` : deux appels → même mandataire.
- `it('reconstruit when an attribute is added')` : `points.geometry.setAttribute('intensity', …)` → le mandataire a un attribut `intensity`.
- `it('dispose')` : `points.geometry.dispose()` → l'évènement `dispose` de la géométrie du mandataire est émis, et un nouvel appel renvoie un autre mandataire.
- `it('routes sprite materials to the proxy')` : renderer factice `{ renderObject: spy }` ; un `PointsMaterial` par défaut → `spy` reçoit le mandataire ; `size = 1`, VALUE → `spy` reçoit le nuage ; un `THREE.MeshBasicMaterial` sur un `Mesh` → objet inchangé.

- [ ] **Step 2 : vérifier l'échec**

Run : `cd packages/Main && npm run base-test-unit -- test/unit/pointsprites.js` — Expected : FAIL.

- [ ] **Step 3 : implémenter `PointSprites.ts`, l'installer dans c3DEngine, adapter PointCloudLayer**

- [ ] **Step 4 : vérifier**

Run : `cd packages/Main && npm run test-unit` — Expected : PASS (dont `c3dengine.js` et `pointcloudlayer.js` ; ajouter `setRenderObjectFunction` au mock du renderer dans `test/unit/bootstrap.js` si besoin).

- [ ] **Step 5 : commit**

```bash
npx eslint packages/Main/src/Renderer/PointSprites.ts packages/Main/src/Renderer/c3DEngine.js packages/Main/src/Layer/PointCloudLayer.ts packages/Main/test/unit/pointsprites.js
git add packages/Main/src/Renderer/PointSprites.ts packages/Main/src/Renderer/c3DEngine.js packages/Main/src/Layer/PointCloudLayer.ts packages/Main/test/unit/pointsprites.js
git commit --no-verify -m "feat(points): render large points as instanced sprites

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5 : test fonctionnel du matériau des points sur les deux backends

**Files:**
- Create: `test/functional/pages/points_material.html`, `test/functional/points_material.js`
- Modify: `test/functional/potree_3d_map.js`, `test/functional/potree_25d_map.js`, `test/functional/potree2_25d_map.js`

**Interfaces:**
- Consumes : tout ce qui précède, via `dist/itowns.js` (`itowns.PointsMaterial`, `itowns.PNTS_MODE`, `PNTS_SHAPE`, `PNTS_SIZE_MODE`, `ClassificationScheme`).
- Produces : `window.pointsMaterialResult = { backend, cases }` ou `window.pointsMaterialError`.

Page : même squelette que `pages/tile_material.html` (`importmap`, `new itowns.View('EPSG:4978', viewerDiv)`, rendu dans une `RenderTarget` 64×64 effacée à `(0,0,0,0)`, lecture par `readRenderTargetPixelsAsync`). Le rendu passe par `view.renderer.render(scene, camera)` : la `renderObjectFunction` de c3DEngine est donc active. Les géométries de la page sont construites directement dans des formats acceptés par WebGPU (`alignPointAttributes` n'est pas exporté et reste interne). Caméra orthographique 64×64 (1 unité = 1 px, points au centre d'un pixel, `(32.5, 32.5)`) ou perspective (cas `attenuated`, `adaptive`). `lit(row)` = nombre de pixels d'alpha > 0 sur la ligne du point.

Cas (`cases.<nom>`, valeurs RGBA lues) :
- `color` : 1 point `color` `(255,0,0,255)` ×4, `size = 9`, VALUE, SQUARE → pixel central `[255,0,0,255]`, `lit` = 9.
- `onePixel` : même point, `size = 1`, VALUE → pixel central rouge, `lit` = 1 (chemin `THREE.Points`).
- `switch` : même matériau rendu à 1, puis à 9, puis à 1 → `lit` = 1, 9, 1.
- `circle` : `size = 9`, CIRCLE → `(+4, 0)` allumé, `(+4, +4)` vide.
- `noColor` : géométrie sans `color`, mode COLOR → blanc `[255,255,255,255]`, sans avertissement console (la page capture `console.warn` pendant le rendu ; `cases.warnings` = 0).
- `classification` : `classification` `Uint8` = 2, schéma où la classe 2 est verte (`color: new THREE.Color(0, 1, 0)`, `visible: true`, `opacity: 1`) puis `recomputeClassification()` → `[0,255,0,255]`.
- `hidden` : la classe 2 devient `visible: false`, puis `recomputeVisibilityTexture()` → pixel `[0,0,0,0]`.
- `gradient` : mode INTENSITY, `intensity` `Float32` = 5, `intensityRange = (0, 10)`, `gradient = { 0: 'rgb(0,255,0)', 1: 'rgb(0,255,0)' }` → `[0,255,0,255]` ±2.
- `ambientBoost` : couleur noire, `ambientBoost = 0.5` → `[128,128,128,255]` ±3 (cible linéaire, comme le cas `opacity` de `tile_material`).
- `attenuated` : perspective, point à `z = -10` ; `minAttenuatedSize = 3`, `maxAttenuatedSize = 7`, `scale` choisi pour `size * scale / 10 = 100` → `lit` = 7 ; puis `= 0.01` → `lit` = 3.
- `adaptive` : perspective, ADAPTIVE, `size = 1`, `octreeSize = (1,1,1)`, `nodeBBoxMin` tel que le point soit à `0.25 × octreeSize`, `octreeSpacing` et `scale` tels qu'au niveau 0 la taille vaille 18 px. Texture `visibleNodes` : texel 0 à 0 → `lit` = 18 ±1. Texel 0 = `(1, 0, 1, 0)` (enfant 0 présent, décalage 1) et texel 1 = 0 → niveau 1, `lit` = 9 ±1. Les uniformes sont écrits dans `points.onBeforeRender`, comme dans `PointCloudLayer`.
- `picking` : `unique_id` `Uint8` ×4 normalisé `(1,2,3,4)`, `enablePicking(true)`, rendu, `enablePicking(false)` → pixel `[1,2,3,4]` exact, puis un rendu normal redonne la couleur du cas `color`.

- [ ] **Step 1 : écrire la page et `test/functional/points_material.js`**

Structure de `tile_material.js` : `result()`, `check(res, backend)`, un `it` WebGL 2 qui charge la page avec `forceWebGL` et un `it` WebGPU qui fait `this.skip()` sans adaptateur. Chaque cas ci-dessus devient une assertion de `check`.

- [ ] **Step 2 : renforcer les tests potree**

Dans `potree_3d_map.js`, `potree_25d_map.js` et `potree2_25d_map.js`, ajouter : `it('should display points', …)` → après `waitUntilItownsIsIdle`, `await view.pickObjectsAt({ x: <centre>, y: <centre> }, 20, '<id de la couche>')` renvoie au moins un résultat (`length > 0`). Si le centre de l'exemple ne contient pas de points, choisir une position qui en contient, vérifiée par capture d'écran.

- [ ] **Step 3 : lancer sur les deux backends**

Run :

```bash
npm run build
F="test/functional/points_material.js test/functional/potree_3d_map.js test/functional/potree_25d_map.js test/functional/potree2_25d_map.js test/functional/widgets_3dtiles_style.js test/functional/tile_material.js"
npx mocha -t 200000 --require test/hooks_functional.js $F
WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js $F
```

Expected : PASS sur les deux backends. Un écart sur un cas désigne la Task 2 ou 3 : corriger le code, pas l'attente. Seule exception : un écart d'arrondi de couleur au-delà des tolérances. Il est alors consigné avec les valeurs lues, et la tolérance n'est élargie que si les deux backends donnent le même écart.

- [ ] **Step 4 : lint, commit**

```bash
npx eslint test/functional/points_material.js test/functional/potree_3d_map.js test/functional/potree_25d_map.js test/functional/potree2_25d_map.js
git add test/functional/pages/points_material.html test/functional/points_material.js test/functional/potree_3d_map.js test/functional/potree_25d_map.js test/functional/potree2_25d_map.js
git commit --no-verify -m "test(points): check the TSL points material on both backends

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6 : vérification de bout en bout (contrôleur)

**Files:** aucun (vérification). Un défaut trouvé ici repart dans une boucle de correction.

- [ ] **Step 1 : suites complètes**

Run : `npm run lint && cd packages/Main && npm run test-unit && cd ../.. && npm run build && npm run typecheck && npm run doclint`
Expected : tout vert.

- [ ] **Step 2 : tests fonctionnels sur les deux backends**

Relancer la commande de la Task 5 Step 3. Expected : PASS.

- [ ] **Step 3 : parité visuelle et performance**

1. Captures (`SCREENSHOT_FOLDER=/tmp/s5shots`, avec et sans `WEBGPU=1`) de `potree_3d_map`, `potree_25d_map`, `potree2_25d_map`, ainsi que de `copc_simple_loader`, `copc_3d_loader`, `pointcloud_loader`, `pointcloud_loader_globe`, `itowns-potree` et `widgets_3dtiles_style` (pnts), chargés par un test temporaire non commité via `loadExample`. Vérifier que les points ont la taille et la couleur attendues, sans carrés pleins là où l'exemple demande des cercles. Comparer avec une capture du même exemple sur `master` (WebGL).
2. Sur `potree_3d_map`, en WebGPU, noter le nombre de points affichés et le temps de rendu moyen sur 60 images (`performance.now()` autour de `view.notifyChange` + `requestAnimationFrame`), en mode sprite et en mode 1 px (`size = 1`, VALUE). Consigner les chiffres dans le ledger. Si le mode sprite est plus de deux fois plus lent que le mode 1 px à budget égal, consigner une Ruling (accepter ou ajuster `SPRITE_POINT_BUDGET_RATIO`).
