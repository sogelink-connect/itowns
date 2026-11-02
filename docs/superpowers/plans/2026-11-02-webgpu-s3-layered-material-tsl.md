# WebGPU S3 — `LayeredMaterial` en TSL — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les tuiles (globe et plan) s'affichent avec `WebGPURenderer` sur les deux backends (WebGPU et WebGL2) : `LayeredMaterial` devient un `MeshLambertNodeMaterial` dont tous les shaders sont écrits en TSL, avec parité fonctionnelle avec l'ancien `TileVS/TileFS.glsl`.

**Architecture:** `LayeredMaterial extends MeshLambertNodeMaterial`. Les graphes de nœuds sont partagés entre matériaux via un cache module indexé par `${crsCount}:${colorCount}:${customVersion}` (même objets nœuds ⇒ même programme). Les valeurs par matériau vivent dans deux sacs préfixés `_` (exclus de la clé de cache three) : `_u` (uniformes publics, `getUniform/setUniform`) et `_n` (valeurs dérivées pour les nœuds, rafraîchies par `updateNodeUniforms()` appelé dans `TileMesh.onBeforeRender`). Les nœuds lisent ces valeurs par `materialReference('_u.xxx' | '_n.xxx', type)` (mise à jour OBJECT, donc par matériau). Les tableaux sont décomposés en un vec4 par slot (`_n.colorA.3`) car `materialReference` d'un tableau devient un `uniformArray` mis à jour une seule fois par rendu. Les textures array composées sont lues via `MaterialArrayTextureNode` (sous-classe de `TextureNode` qui résout `frame.material[path]` à chaque objet, avec un placeholder 1×1 array). La boucle sur les couches couleur est déroulée en JS (`colorCount` slots, défaut 15) ; chaque slot est gardé par `If(colorTextureCount > i)` (flot de contrôle uniforme) et les branches dépendant de varyings utilisent `select`. Les modes DEPTH/ID passent par `fragmentNode` (packing RGBA r182), FINAL par `colorNode` + éclairage Lambert + brouillard + `outputNode` (overlay).

**Tech Stack:** three r182 (`three/webgpu` : `MeshLambertNodeMaterial`, `TextureNode`, `NodeUpdateType`, `RenderTarget` ; `three/tsl`), TypeScript strict, mocha + babel (unit), puppeteer (functional).

**Spec:** `docs/superpowers/specs/2026-11-01-webgpu-tsl-migration-design.md` (§4.1, §4.2, §4.3-4, §4.4, §5 — S3 —).

## Global Constraints

- Branche `feat/webgpu` (worktree `.worktrees/webgpu`). Ne pas pousser ni merger dans `master` avant la fin de S8.
- three `^0.182.0`. Classes du cœur depuis `'three'`, NodeMaterials/`TextureNode`/`NodeUpdateType` depuis `'three/webgpu'`, nœuds TSL depuis `'three/tsl'`.
- `GPUShaderStageShim` reste le premier import de `Main.js`, `RendererFactory.ts` et `test/unit/bootstrap.js`.
- Nœuds dans `packages/Main/src/Renderer/Nodes/` : `common/` (réutilisables) et `tile/` (spécifiques tuiles), un module par fonction GLSL portée (spec §4.1).
- Règles de traduction (spec §4.2) : `#define`/`#if` → branches JS à la construction du graphe ; boucles `#pragma unroll_loop` → boucle JS ; `uniform` → `materialReference` sur une propriété `_`-préfixée ; `if` sur varying → `select` ; `if` sur uniforme objet → `If`.
- Hook custom : `LayeredMaterial.setCustomColorLayerNode(fn | null)` remplace `ShaderChunk.customHeaderColorLayer/customBodyColorLayer` (dépréciés : `console.warn`, toujours stockés, plus utilisés).
- Plafond de 15 slots couleur conservé (parité `getMaxColorSamplerUnitsCount`).
- Les deux backends doivent passer le test fonctionnel (`WEBGPU=1` et sans).
- Tests unitaires verts après **chaque** commit : `cd packages/Main && npm run test-unit`.
- Le picking GPU (`c3DEngine.depthBufferRGBAValueToOrthoZ`, `Picking`) reste cassé jusqu'à S4 : ne pas y toucher.
- Pas de commentaire superflu. ESLint (`npx eslint <fichiers>`) et `npm run typecheck` (racine) propres. Si les types `@types/three` exigent des annotations (`Node`, casts), les ajuster sans changer la logique.
- TSL ne s'exécute pas dans Node : les modules de nœuds ne sont testés que par construction (unit) et par le test fonctionnel GPU (Task 5).
- Commits conventionnels, pied `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`, `git commit --no-verify`, `git add` de chemins explicites.

## File Structure

| Fichier | Action | Responsabilité |
|---|---|---|
| `packages/Main/src/Renderer/Nodes/common/pitUV.ts` | Create | `pitUV(uv, pit)` |
| `packages/Main/src/Renderer/Nodes/common/borderDistance.ts` | Create | `borderDistance(uv)` |
| `packages/Main/src/Renderer/Nodes/common/depthPacking.ts` | Create | `packDepthToRGBA(v)` (TSL) + `packDepthToRGBAValues` (JS, testé) |
| `packages/Main/src/Renderer/Nodes/common/MaterialArrayTextureNode.ts` | Create | Texture array lue sur le matériau courant + placeholder |
| `packages/Main/test/unit/nodes_common.js` | Create | Tests de `MaterialArrayTextureNode` et du packing |
| `packages/Main/src/Renderer/Nodes/tile/elevation.ts` | Create | `ELEVATION_MODES`, `decode32`, `displacedPosition` |
| `packages/Main/src/Renderer/Nodes/tile/colorLayers.ts` | Create | `colorLayerEffects`, `tileUVs`, `colorLayersNode`, type du hook |
| `packages/Main/src/Renderer/Nodes/tile/overlay.ts` | Create | `overlayNode` |
| `packages/Main/src/Renderer/Nodes/tile/renderMode.ts` | Create | `depthModeNode`, `idModeNode` |
| `packages/Main/src/Renderer/LayeredMaterial.ts` | Rewrite | NodeMaterial, cache de graphes, `_u`/`_n`, `updateNodeUniforms` |
| `packages/Main/src/Core/TileMesh.ts` | Modify | Appeler `material.updateNodeUniforms()` |
| `packages/Main/test/unit/layeredmaterial.js` | Rewrite | Tests du nouveau matériau |
| `packages/Main/src/Main.js` | Modify | Exporter `LayeredMaterial` |
| `packages/Main/src/Renderer/Shader/ShaderChunk.js` | Modify | Retirer les chunks tuiles, déprécier les chunks custom |
| `packages/Main/src/Renderer/Shader/TileVS.glsl`, `TileFS.glsl`, `Chunk/{color_layers_pars_fragment,elevation_pars_vertex,elevation_vertex,geoid_vertex,mode_depth_fragment,mode_id_fragment,mode_pars_fragment,overlay_fragment,overlay_pars_fragment,pitUV}.glsl` | Delete | Portés en TSL |
| `packages/Main/src/Layer/ColorLayer.js` | Modify | JSDoc `effect_type = 3` → `setCustomColorLayerNode` |
| `examples/customColorLayerEffect.html` | Modify | Sobel en TSL |
| `test/functional/pages/tile_material.html` | Create | Page de rendu d'un `LayeredMaterial` sur un quad |
| `test/functional/tile_material.js` | Create | Test fonctionnel des deux backends |

---

### Task 1: Nœuds communs et `MaterialArrayTextureNode`

**Files:**
- Create: `packages/Main/src/Renderer/Nodes/common/pitUV.ts`
- Create: `packages/Main/src/Renderer/Nodes/common/borderDistance.ts`
- Create: `packages/Main/src/Renderer/Nodes/common/depthPacking.ts`
- Create: `packages/Main/src/Renderer/Nodes/common/MaterialArrayTextureNode.ts`
- Create: `packages/Main/test/unit/nodes_common.js`

**Interfaces:**
- Produces:
  - `pitUV(uv: Node, pit: Node): Node` — `uv * pit.zw + vec2(pit.x, 1 - pit.w - pit.y)`.
  - `borderDistance(uv: Node): Node` — `min(min(uv, 1 - uv).x, min(uv, 1 - uv).y)`.
  - `packDepthToRGBA(v: Node): Node` (TSL, formule three r182) et `packDepthToRGBAValues(v: number): [number, number, number, number]` (même formule en JS, relue par `unpack1K`).
  - `class MaterialArrayTextureNode extends TextureNode` : propriétés `path: string[]`, `placeholder: THREE.Texture` (lues sur `getBase()`), `getUpdateType()` → `NodeUpdateType.OBJECT`, `update(frame)` met `value` à la texture trouvée en suivant `path` depuis `frame.material` (ou `placeholder` si absente / pas une texture).
  - `arrayTextureNode(property: string, placeholder: THREE.Texture): MaterialArrayTextureNode` (`property` pointé, ex. `'_u.colorTextures'`).
  - `arrayTexturePlaceholder(type, format, filter): THREE.Texture` — texture d'un `RenderTarget` 1×1, `depth: 1`, `isArrayTexture = true`.

Notes de conception (à respecter) :
- `TextureNode.setup` réécrit `updateType` dans un `Fn` évalué pendant le build, donc on surcharge `getUpdateType()` au lieu d'affecter `updateType`.
- `setup` remet `value` à `placeholder` avant `super.setup` : le code généré (WGSL `textureSample` vs `textureLoad`, layout de binding) ne dépend que du placeholder, jamais de la texture du premier matériau rencontré (le graphe est partagé entre matériaux).
- Les clones (`sample()`, `depth()`) ont `referenceNode = getBase()` ; `value` délègue déjà à la base, `path`/`placeholder` sont lus via `getBase()`.

- [ ] **Step 1: Write the failing test**

`packages/Main/test/unit/nodes_common.js` :

```js
import assert from 'assert';
import * as THREE from 'three';
import { NodeUpdateType } from 'three/webgpu';
import { vec2 } from 'three/tsl';
import {
    arrayTextureNode,
    arrayTexturePlaceholder,
} from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { packDepthToRGBAValues } from 'Renderer/Nodes/common/depthPacking';
import { unpack1K } from 'Renderer/LayeredMaterial';

describe('MaterialArrayTextureNode', function () {
    const placeholder = arrayTexturePlaceholder(
        THREE.UnsignedByteType, THREE.RGBAFormat, THREE.LinearFilter,
    );

    it('builds a 1x1 array placeholder', function () {
        assert.equal(placeholder.isArrayTexture, true);
        assert.equal(placeholder.image.depth, 1);
        assert.equal(placeholder.type, THREE.UnsignedByteType);
        assert.equal(placeholder.format, THREE.RGBAFormat);
        assert.equal(placeholder.minFilter, THREE.LinearFilter);
        assert.equal(placeholder.magFilter, THREE.LinearFilter);
    });

    it('is updated per object', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        assert.equal(node.getUpdateType(), NodeUpdateType.OBJECT);
    });

    it('reads the texture of the current material', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        const texture = new THREE.Texture();
        node.update({ material: { _u: { colorTextures: texture } } });
        assert.equal(node.value, texture);
    });

    it('falls back to the placeholder', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        node.update({ material: { _u: { colorTextures: new THREE.Texture() } } });
        node.update({ material: { _u: { colorTextures: null } } });
        assert.equal(node.value, placeholder);
        node.update({ material: {} });
        assert.equal(node.value, placeholder);
    });

    it('resolves through the base node when sampled', function () {
        const node = arrayTextureNode('_u.colorTextures', placeholder);
        const sampled = node.sample(vec2(0, 0));
        const texture = new THREE.Texture();
        sampled.update({ material: { _u: { colorTextures: texture } } });
        assert.equal(node.value, texture);
        assert.equal(sampled.value, texture);
        assert.equal(sampled.getUpdateType(), NodeUpdateType.OBJECT);
    });
});

describe('packDepthToRGBAValues', function () {
    it('round-trips depths through unpack1K', function () {
        for (const v of [0.25, 0.5, 0.123456, 0.999]) {
            const [r, g, b, a] = packDepthToRGBAValues(v);
            assert.ok(Math.abs(unpack1K({ x: r, y: g, z: b, w: a }, 0) - v) < 1e-6, `${v}`);
        }
    });

    it('round-trips object ids through unpack1K', function () {
        for (const id of [0, 1, 1234, 16777215]) {
            const [r, g, b, a] = packDepthToRGBAValues(id / 16777216);
            assert.equal(Math.round(unpack1K({ x: r, y: g, z: b, w: a }, 16777216)), id);
        }
    });

    it('clamps outside ]0, 1[', function () {
        assert.deepEqual(packDepthToRGBAValues(-1), [0, 0, 0, 0]);
        assert.deepEqual(packDepthToRGBAValues(1), [1, 1, 1, 1]);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/nodes_common.js`
Expected: FAIL (`Cannot find module 'Renderer/Nodes/common/MaterialArrayTextureNode'`).

- [ ] **Step 3: Write the implementation**

`packages/Main/src/Renderer/Nodes/common/pitUV.ts` :

```ts
import { vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function pitUV(uv: Node, pit: Node): Node {
    return uv.mul(pit.zw).add(vec2(pit.x, pit.w.oneMinus().sub(pit.y)));
}
```

`packages/Main/src/Renderer/Nodes/common/borderDistance.ts` :

```ts
import { min } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function borderDistance(uv: Node): Node {
    const p2 = min(uv, uv.oneMinus());
    return min(p2.x, p2.y);
}
```

`packages/Main/src/Renderer/Nodes/common/depthPacking.ts` :

```ts
import { floor, fract, select, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

const PACK_FACTOR = 256 * 256 * 256;
const SHIFT_RIGHT_8 = 1 / 256;
const PACK_UPSCALE = 256 / 255;
const INV_255 = 1 / 255;

export function packDepthToRGBA(v: Node): Node {
    const scaled = v.mul(PACK_FACTOR);
    const af = fract(scaled);
    const v1 = floor(scaled).mul(SHIFT_RIGHT_8);
    const bf = fract(v1);
    const v2 = floor(v1).mul(SHIFT_RIGHT_8);
    const gf = fract(v2);
    const packed = vec4(floor(v2).mul(INV_255), gf.mul(PACK_UPSCALE), bf.mul(PACK_UPSCALE), af);
    return select(v.lessThanEqual(0), vec4(0),
        select(v.greaterThanEqual(1), vec4(1), packed));
}

export function packDepthToRGBAValues(v: number): [number, number, number, number] {
    if (v <= 0) { return [0, 0, 0, 0]; }
    if (v >= 1) { return [1, 1, 1, 1]; }
    const scaled = v * PACK_FACTOR;
    const af = scaled - Math.floor(scaled);
    const v1 = Math.floor(scaled) * SHIFT_RIGHT_8;
    const bf = v1 - Math.floor(v1);
    const v2 = Math.floor(v1) * SHIFT_RIGHT_8;
    const gf = v2 - Math.floor(v2);
    return [Math.floor(v2) * INV_255, gf * PACK_UPSCALE, bf * PACK_UPSCALE, af];
}
```

`packages/Main/src/Renderer/Nodes/common/MaterialArrayTextureNode.ts` :

```ts
import * as THREE from 'three';
import { NodeUpdateType, TextureNode } from 'three/webgpu';
import type { Node, NodeBuilder, NodeFrame } from 'three/webgpu';

function lookup(root: unknown, path: string[]): THREE.Texture | undefined {
    let value = root;
    for (const key of path) {
        if (value === null || value === undefined) { return undefined; }
        value = (value as Record<string, unknown>)[key];
    }
    return (value as THREE.Texture | null | undefined)?.isTexture
        ? value as THREE.Texture : undefined;
}

/**
 * Texture node whose texture is read, for every rendered object, from a
 * property of the material being rendered. This lets materials share one
 * node graph (hence one program) while binding their own texture arrays.
 */
export class MaterialArrayTextureNode extends TextureNode {
    path: string[];
    placeholder: THREE.Texture;

    static override get type() {
        return 'MaterialArrayTextureNode';
    }

    constructor(
        value: THREE.Texture,
        uvNode: Node | null = null,
        levelNode: Node | null = null,
        biasNode: Node | null = null,
    ) {
        super(value, uvNode, levelNode, biasNode);
        this.path = [];
        this.placeholder = value;
    }

    private get base(): MaterialArrayTextureNode {
        return this.getBase() as MaterialArrayTextureNode;
    }

    override getUpdateType() {
        return NodeUpdateType.OBJECT;
    }

    override setup(builder: NodeBuilder) {
        this.value = this.base.placeholder;
        return super.setup(builder);
    }

    override update(frame: NodeFrame) {
        const { path, placeholder } = this.base;
        this.value = lookup(frame.material, path) ?? placeholder;
        super.update(frame);
    }
}

export function arrayTextureNode(
    property: string,
    placeholder: THREE.Texture,
): MaterialArrayTextureNode {
    const node = new MaterialArrayTextureNode(placeholder);
    node.path = property.split('.');
    return node;
}

export function arrayTexturePlaceholder(
    type: THREE.TextureDataType,
    format: THREE.PixelFormat,
    filter: THREE.MagnificationTextureFilter,
): THREE.Texture {
    const rt = new THREE.RenderTarget(1, 1, {
        depth: 1,
        type,
        format,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: false,
    });
    rt.texture.isArrayTexture = true;
    return rt.texture;
}
```

Si `@types/three` refuse une signature (`static override get type`, `setup` retournant `unknown`, `frame.material`), ajuster l'annotation (retirer `override` sur `type`, typer le retour, caster `frame`) sans changer la logique.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/nodes_common.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Lint, typecheck, full unit suite**

Run: `npx eslint packages/Main/src/Renderer/Nodes packages/Main/test/unit/nodes_common.js && npm run typecheck && npm run test-unit`
Expected: aucun problème ESLint/TS ; suite unitaire verte.

- [ ] **Step 6: Commit**

```bash
git add packages/Main/src/Renderer/Nodes/common packages/Main/test/unit/nodes_common.js
git commit --no-verify -m "feat(renderer): add common TSL nodes and MaterialArrayTextureNode

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Modules de nœuds des tuiles

**Files:**
- Create: `packages/Main/src/Renderer/Nodes/tile/elevation.ts`
- Create: `packages/Main/src/Renderer/Nodes/tile/colorLayers.ts`
- Create: `packages/Main/src/Renderer/Nodes/tile/overlay.ts`
- Create: `packages/Main/src/Renderer/Nodes/tile/renderMode.ts`

**Interfaces:**
- Consumes (Task 1): `pitUV`, `borderDistance`, `packDepthToRGBA`, `MaterialArrayTextureNode`.
- Produces (consommé par Task 3) :
  - `elevation.ts` : `ELEVATION_MODES` (déplacé depuis `LayeredMaterial.ts`), `decode32(rgba: Node): Node`, `displacedPosition(textures: MaterialArrayTextureNode): Node`.
  - `colorLayers.ts` : `colorLayerEffects` (déplacé), `CustomColorLayerContext`, `CustomColorLayerNode`, `tileUVs(crsCount): Node[]`, `colorLayersNode(options: ColorLayersOptions): Node` (vec4 rgb + alpha 1, en espace linéaire).
  - `overlay.ts` : `overlayNode(): Node`.
  - `renderMode.ts` : `depthModeNode(): Node`, `idModeNode(): Node`.
- Toutes les valeurs par matériau sont lues par `materialReference` sur ces chemins (remplis par Task 3) :

| Chemin | Type | Contenu |
|---|---|---|
| `_u.diffuse` | color | couleur de fond |
| `_u.overlayColor` / `_u.overlayAlpha` | color / float | overlay |
| `_u.geoidHeight` | float | hauteur du géoïde |
| `_u.objectId` | float | id de la tuile (mode ID) |
| `_u.minBorderDistance` | float | seuil de bord |
| `_u.outlineWidth` / `_u.outlineColors.<k>` | float / color | contour debug |
| `_u.colorOffsetScales.<i>` | vec4 | pitch du slot couleur `i` |
| `_u.elevationOffsetScales.0` | vec4 | pitch élévation |
| `_n.colorA.<i>` | vec4 | `(textureOffset, crs, effect_type, effect_parameter)` |
| `_n.colorB.<i>` | vec4 | `(opacity, transparent ? 1 : 0, 0, 0)` |
| `_n.colorTextureCount` | float | nombre de couches de l'array couleur |
| `_n.colorTextureSize` | vec2 | taille (px) de l'array couleur |
| `_n.elevation` | vec4 | `(scale, bias, mode, elevationTextureCount)` |
| `_n.elevationRange` | vec2 | `(zmin, zmax)` bornés à ±3.4e38 |
| `_n.showOutline` | float | 0/1 |

Notes de conception :
- `textureSample` doit être en flot de contrôle uniforme (WGSL) : chaque slot couleur est sous `If(colorTextureCount > i)` (uniforme objet), tout ce qui dépend des varyings utilise `select`.
- Les nœuds `materialReference` d'un même chemin peuvent être recréés à volonté ; aucun `materialReference` ne pointe sur un tableau (il deviendrait un `uniformArray` mis à jour une seule fois par rendu).
- Pas de test unitaire dans cette tâche : TSL ne s'exécute pas dans Node. Les modules sont couverts par la construction du graphe (Task 3) et par le test fonctionnel GPU (Task 5).

- [ ] **Step 1: `elevation.ts`**

```ts
import { clamp, exp2, float, int, mod, normalLocal, positionLocal, select, step, uv, vec2, materialReference } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import type { MaterialArrayTextureNode } from 'Renderer/Nodes/common/MaterialArrayTextureNode';

export const ELEVATION_MODES = {
    RGBA: 0,
    COLOR: 1,
    DATA: 2,
} as const;

export function decode32(rgba: Node): Node {
    const sign = float(1).sub(step(128, rgba.x).mul(2));
    const exponent = mod(rgba.x, 128).mul(2).add(step(128, rgba.y)).sub(127);
    const mantissa = mod(rgba.y, 128).mul(65536)
        .add(rgba.z.mul(256)).add(rgba.w).add(0x800000);
    return sign.mul(exp2(exponent)).mul(mantissa.mul(2 ** -23));
}

export function displacedPosition(textures: MaterialArrayTextureNode): Node {
    const params = materialReference('_n.elevation', 'vec4');
    const range = materialReference('_n.elevationRange', 'vec2');
    const offsetScale = materialReference('_u.elevationOffsetScales.0', 'vec4');
    const geoidHeight = materialReference('_u.geoidHeight', 'float');

    const tileUV = uv();
    const elevationUV = vec2(tileUV.x, tileUV.y.oneMinus())
        .mul(offsetScale.zw).add(offsetScale.xy);
    const texel = (textures.sample(elevationUV) as TextureNode).depth(int(0));
    const raw = select(
        params.z.equal(ELEVATION_MODES.RGBA),
        decode32(texel.abgr.mul(255)),
        texel.r,
    );
    const elevation = clamp(raw, range.x, range.y).mul(params.x).add(params.y);
    const displacement = select(params.w.greaterThan(0), elevation, float(0))
        .add(geoidHeight);
    return positionLocal.add(normalLocal.mul(displacement));
}
```

- [ ] **Step 2: `colorLayers.ts`**

```ts
import {
    attribute, dot, floor, fract, If, int, length, materialReference, max, mix,
    pow, select, sRGBTransferEOTF, uv, varying, vec3, vec4, abs, clamp, Fn,
} from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import type { MaterialArrayTextureNode } from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { pitUV } from 'Renderer/Nodes/common/pitUV';
import { borderDistance } from 'Renderer/Nodes/common/borderDistance';

export const colorLayerEffects = {
    noEffect: 0,
    removeLightColor: 1,
    removeWhiteColor: 2,
    customEffect: 3,
} as const;

/** Inputs given to a custom color layer node (`effect_type` 3). */
export interface CustomColorLayerContext {
    /** The color texture array of the tile. */
    textures: MaterialArrayTextureNode;
    /** Index of the layer of `textures` being shaded. */
    index: number;
    /** Tile uv `(u, v, crs sub-tile)` of the layer. */
    uv: Node;
    /** uv in the texture (after pitching) used for `color`. */
    textureUV: Node;
    /** Pitch of the texture: `(offset.xy, scale.zw)`. */
    offsetScale: Node;
    /** `effect_parameter` of the color layer. */
    effectParameter: Node;
    /** Size in pixels of the texture array. */
    textureSize: Node;
    /** Samples layer `index` of `textures` at a texture uv. */
    sample(textureUV: Node): Node;
}

/**
 * Builds the color of a layer whose `effect_type` is `customEffect`.
 * `color` is the raw sample of the texture; the returned vec4 is then
 * multiplied by the layer opacity and blended like any layer.
 */
export type CustomColorLayerNode = (color: Node, context: CustomColorLayerContext) => Node;

export interface ColorLayersOptions {
    crsCount: number;
    colorCount: number;
    textures: MaterialArrayTextureNode;
    custom: CustomColorLayerNode | null;
    debug: boolean;
}

export function tileUVs(crsCount: number): Node[] {
    const tileUV = uv();
    const uvs = [vec3(tileUV, 0)];
    if (crsCount > 1) {
        const uv1 = attribute('uv_1', 'float');
        const z = varying(select(uv1.greaterThan(0), uv1, tileUV.y));
        uvs.push(vec3(tileUV.x, fract(z), floor(z)));
    }
    return uvs;
}

function layerEffect(color: Node, params: Node, flags: Node): Node {
    const unpremultiplied = select(
        flags.y.greaterThan(0.5).and(color.a.notEqual(0)),
        vec4(color.rgb.div(color.a), color.a),
        color,
    );
    const rgb = unpremultiplied.rgb;
    const lightAlpha = max(0.05, length(rgb.sub(1)).oneMinus());
    const removeLight = vec4(
        rgb.mul(rgb).mul(rgb),
        unpremultiplied.a.mul(pow(abs(lightAlpha), params.w).oneMinus()),
    );
    const removeWhite = vec4(
        rgb,
        select(dot(rgb, vec3(0.333333333)).greaterThanEqual(0.99), 0, unpremultiplied.a),
    );
    return select(
        params.z.equal(colorLayerEffects.removeLightColor),
        removeLight,
        select(params.z.equal(colorLayerEffects.removeWhiteColor), removeWhite, unpremultiplied),
    );
}

export function colorLayersNode(options: ColorLayersOptions): Node {
    const { crsCount, colorCount, textures, custom, debug } = options;
    const uvs = tileUVs(crsCount);
    const diffuse = materialReference('_u.diffuse', 'color');
    const textureCount = materialReference('_n.colorTextureCount', 'float');
    const textureSize = materialReference('_n.colorTextureSize', 'vec2');
    const minBorderDistance = materialReference('_u.minBorderDistance', 'float');

    return Fn(() => {
        const rgb = sRGBTransferEOTF(diffuse).toVar();

        for (let i = 0; i < colorCount; i++) {
            const params = materialReference(`_n.colorA.${i}`, 'vec4');
            const flags = materialReference(`_n.colorB.${i}`, 'vec4');
            const offsetScale = materialReference(`_u.colorOffsetScales.${i}`, 'vec4');

            If(textureCount.greaterThan(i), () => {
                let layerUV = uvs[0];
                for (let k = 1; k < uvs.length; k++) {
                    layerUV = select(params.y.equal(k), uvs[k], layerUV);
                }
                const visible = params.x.add(layerUV.z).equal(i)
                    .and(borderDistance(layerUV.xy).greaterThanEqual(minBorderDistance));
                const textureUV = pitUV(layerUV.xy, offsetScale);
                const sample = (at: Node) => (textures.sample(at) as TextureNode).depth(int(i));
                const sampled = sample(textureUV);

                let color = layerEffect(sampled, params, flags);
                if (custom) {
                    const customColor = vec4(custom(sampled, {
                        textures,
                        index: i,
                        uv: layerUV,
                        textureUV,
                        offsetScale,
                        effectParameter: params.w,
                        textureSize,
                        sample,
                    }));
                    color = select(params.z.equal(colorLayerEffects.customEffect), customColor, color);
                }
                const alpha = select(visible, color.a.mul(flags.x), 0);
                rgb.assign(mix(rgb, sRGBTransferEOTF(color.rgb), alpha));
            });
        }

        if (debug) {
            const showOutline = materialReference('_n.showOutline', 'float');
            const outlineWidth = materialReference('_u.outlineWidth', 'float');
            uvs.forEach((layerUV, k) => {
                const outlineColor = materialReference(`_u.outlineColors.${k}`, 'color');
                const alpha = clamp(borderDistance(layerUV.xy).div(outlineWidth), 0, 1).oneMinus();
                rgb.assign(mix(rgb, outlineColor, alpha.mul(showOutline)));
            });
        }

        return vec4(rgb, 1);
    })();
}
```

- [ ] **Step 3: `overlay.ts`**

```ts
import { materialReference, mix, output, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

export function overlayNode(): Node {
    const overlayColor = materialReference('_u.overlayColor', 'color');
    const overlayAlpha = materialReference('_u.overlayAlpha', 'float');
    return vec4(mix(output.rgb, overlayColor, overlayAlpha), output.a);
}
```

- [ ] **Step 4: `renderMode.ts`**

```ts
import type * as THREE from 'three';
import { cameraFar, cameraNear, depth, Fn, materialReference, positionView, viewZToLogarithmicDepth } from 'three/tsl';
import type { Node, NodeBuilder } from 'three/webgpu';
import { packDepthToRGBA } from 'Renderer/Nodes/common/depthPacking';

const ID_SCALE = 1 / 16777216;

/** Fragment depth (logarithmic if the renderer uses it), packed in RGBA. */
export function depthModeNode(): Node {
    return Fn((builder: NodeBuilder) => {
        const camera = (builder as NodeBuilder & { camera?: THREE.Camera }).camera;
        const logDepth = builder.renderer.logarithmicDepthBuffer
            && (camera as THREE.PerspectiveCamera | undefined)?.isPerspectiveCamera === true;
        return packDepthToRGBA(logDepth
            ? viewZToLogarithmicDepth(positionView.z, cameraNear, cameraFar)
            : depth);
    })();
}

/** `objectId / 256³`, packed in RGBA. */
export function idModeNode(): Node {
    return packDepthToRGBA(materialReference('_u.objectId', 'float').mul(ID_SCALE));
}
```

- [ ] **Step 5: Lint, typecheck**

Run: `npx eslint packages/Main/src/Renderer/Nodes && npm run typecheck`
Expected: aucun problème. Ajuster uniquement les annotations si `@types/three` l'exige (ex. `Fn` dont le paramètre n'est pas reconnu comme `NodeBuilder` : caster ; swizzle `abgr` non typé : `(texel as Node).abgr`).

- [ ] **Step 6: Commit**

```bash
git add packages/Main/src/Renderer/Nodes/tile
git commit --no-verify -m "feat(renderer): add TSL tile nodes (elevation, color layers, overlay, render modes)

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: `LayeredMaterial` devient un `MeshLambertNodeMaterial`

**Files:**
- Rewrite: `packages/Main/src/Renderer/LayeredMaterial.ts`
- Modify: `packages/Main/src/Core/TileMesh.ts` (`onBeforeRender`)
- Rewrite: `packages/Main/test/unit/layeredmaterial.js`

**Interfaces:**
- Consumes (Tasks 1-2): `arrayTextureNode`, `arrayTexturePlaceholder`, `displacedPosition`, `ELEVATION_MODES`, `colorLayersNode`, `colorLayerEffects`, `CustomColorLayerNode`, `CustomColorLayerContext`, `overlayNode`, `depthModeNode`, `idModeNode` ; chemins `_u.*`/`_n.*` du tableau de Task 2.
- Produces :
  - `class LayeredMaterial extends MeshLambertNodeMaterial`, `constructor(options: LayeredMaterialParameters = {}, crsCount = 1)`.
  - API conservée : `getUniform`, `setUniform`, `initUniforms`, `setUniforms` (mêmes noms d'uniformes sauf `opacity`, `lightingEnabled`, `lightPosition`, `fog*` supprimés : opacité = `material.opacity`, éclairage/brouillard = scène), `mode` (get/set), `updateLayersUniforms(renderer)`, `markAsRendered()`, `dispose()`, gestion des tuiles (`setColorTileIds`, `setElevationTileId`, `removeTile`, `addColorTile`, `setElevationTile`, `getColorTile`, `getElevationTile`, `getTile`, `getTiles`), champs `colorTiles`, `elevationTile`, `colorTileIds`, `elevationTileId`, `layersNeedUpdate`, `renderTargetCache`.
  - Nouveau : `updateNodeUniforms(): void` (appelé à chaque rendu par `TileMesh.onBeforeRender`) ; `static setCustomColorLayerNode(node: CustomColorLayerNode | null): void` (n'affecte que les matériaux créés ensuite).
  - Exports conservés : `unpack1K`, `getMaxColorSamplerUnitsCount`, `colorLayerEffects`, `ELEVATION_MODES` (ré-exportés depuis `Nodes/tile/*`), `LayeredMaterialParameters` ; nouveaux exports de type `CustomColorLayerNode`, `CustomColorLayerContext`.
  - `getLayerUniforms` est supprimé (aucun consommateur hors du fichier).

Notes de conception :
- Graphes partagés : `getTileGraph(crsCount, colorCount)` met en cache `{ position, color, output, depth, id }` sous la clé `${crsCount}:${colorCount}:${customVersion}`. Deux matériaux de même clé ont les mêmes objets nœuds, donc le même programme.
- three calcule une clé de cache matériau à partir des propriétés propres énumérables et des getters (`RenderObject.getMaterialCacheKey`) : nombres → `0/1`, chaînes et booléens tels quels. Pour qu'elle soit identique d'une tuile à l'autre, les états par tuile (`colorTiles`, `colorTileIds`, `elevationTile`, `elevationTileId`, `layersNeedUpdate`, `renderTargetCache`) sont rendus non énumérables et les états internes sont préfixés `_`.
- Modes : FINAL → `fragmentNode = null`, `outputNode = overlay`, `fog = true` ; DEPTH/ID → `fragmentNode = depth|id`, `outputNode = null`, `fog = false` ; puis `needsUpdate = true`.

- [ ] **Step 1: Write the failing test**

Remplacer `packages/Main/test/unit/layeredmaterial.js` par :

```js
import assert from 'assert';
import ColorLayer from 'Layer/ColorLayer';
import TMSSource from 'Source/TMSSource';
import { updateLayeredMaterialNodeImagery } from 'Process/LayeredMaterialNodeProcessing';
import GlobeView from 'Core/Prefab/GlobeView';
import { Coordinates } from '@itowns/geographic';
import TileMesh from 'Core/TileMesh';
import * as THREE from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import Tile from 'Core/Tile/Tile';
import OBB from 'Renderer/OBB';
import RenderMode from 'Renderer/RenderMode';
import { LayeredMaterial } from 'Renderer/LayeredMaterial';
import * as sinon from 'sinon';
import Fetcher from 'Provider/Fetcher';
import Renderer from './bootstrap';

describe('material state vs layer state', function () {
    const renderer = new Renderer();
    const p = { coord: new Coordinates('EPSG:4326', -75.6114, 40.03428, 0), heading: 180, range: 4000, tilt: 22 };
    const view = new GlobeView(renderer.domElement, p, { renderer, noControls: true });

    let layer;
    let material;
    let node;
    let context;
    let stubFetcherTexture;

    before(function () {
        stubFetcherTexture = sinon.stub(Fetcher, 'texture')
            .callsFake(() => Promise.resolve(null));
        const source = new TMSSource({ crs: 'EPSG:4326', url: 'http://tms.test' });
        layer = new ColorLayer('color', {
            source,
            crs: 'EPSG:4326',
        });
        view.tileLayer.colorLayersOrder = [layer.id];
        view.addLayer(layer);

        const extent = new Tile('EPSG:4326', 3, 0, 0).toExtent('EPSG:4326');
        material = new LayeredMaterial();
        const geom = new THREE.BufferGeometry();
        geom.OBB = new OBB(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
        node = new TileMesh(geom, material, view.tileLayer, extent);
        node.parent = {};

        context = { view, scheduler: view.mainLoop.scheduler };
    });

    after(function () {
        stubFetcherTexture.restore();
    });

    it('should correctly initialize opacity & visibility', () => {
        updateLayeredMaterialNodeImagery(context, layer, node, node.parent);
        const nodeLayer = material.getTile(layer.id);
        nodeLayer.textures.push(new THREE.Texture({ width: 4, height: 4 }));
        assert.equal(nodeLayer.opacity, layer.opacity);
        assert.equal(nodeLayer.visible, layer.visible);
    });

    it('should update material opacity & visibility', () => {
        layer.opacity = 0.5;
        layer.visible = false;
        const nodeLayer = material.getTile(layer.id);
        assert.equal(nodeLayer.opacity, layer.opacity);
        assert.equal(nodeLayer.visible, layer.visible);
    });

    it('should update material uniforms', () => {
        node.material.renderTargetCache = view.tileLayer.renderTargetCache;

        layer.visible = false;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        assert.equal(material.getUniform('colorLayers')[0].id, undefined);

        layer.visible = true;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        assert.equal(material.getUniform('colorLayers')[0].id, layer.id);
        assert.equal(material.getUniform('colorLayers')[0].opacity, layer.opacity);
        assert.equal(material._n.colorB[0].x, layer.opacity);
    });

    it('composes color textures into an array render target', () => {
        node.material.renderTargetCache = view.tileLayer.renderTargetCache;
        layer.visible = true;
        node.material.layersNeedUpdate = true;
        node.onBeforeRender(renderer);
        const textures = material.getUniform('colorTextures');
        assert.ok(textures);
        assert.equal(textures.isArrayTexture, true);
        assert.equal(textures.isDataArrayTexture, undefined);
        assert.equal(material._n.colorTextureCount, 1);
    });
});

describe('LayeredMaterial', function () {
    afterEach(function () {
        LayeredMaterial.setCustomColorLayerNode(null);
    });

    it('is a node material sharing its graph between tiles of the same kind', function () {
        const a = new LayeredMaterial({}, 1);
        const b = new LayeredMaterial({}, 1);
        const c = new LayeredMaterial({}, 2);
        assert.ok(a instanceof MeshLambertNodeMaterial);
        assert.ok(a.colorNode);
        assert.ok(a.positionNode);
        assert.equal(a.colorNode, b.colorNode);
        assert.equal(a.positionNode, b.positionNode);
        assert.notEqual(a.colorNode, c.colorNode);
    });

    it('switches render modes through the fragment node', function () {
        const m = new LayeredMaterial({}, 1);
        assert.equal(m.mode, RenderMode.MODES.FINAL);
        assert.equal(m.fragmentNode, null);
        assert.ok(m.outputNode);
        assert.equal(m.fog, true);

        const version = m.version;
        m.mode = RenderMode.MODES.DEPTH;
        assert.equal(m.mode, RenderMode.MODES.DEPTH);
        const depthNode = m.fragmentNode;
        assert.ok(depthNode);
        assert.equal(m.outputNode, null);
        assert.equal(m.fog, false);
        assert.ok(m.version > version);

        m.mode = RenderMode.MODES.ID;
        assert.ok(m.fragmentNode);
        assert.notEqual(m.fragmentNode, depthNode);

        m.mode = RenderMode.MODES.FINAL;
        assert.equal(m.fragmentNode, null);
        assert.ok(m.outputNode);
        assert.equal(m.fog, true);
    });

    it('mirrors live tile parameters into node values', function () {
        const m = new LayeredMaterial({}, 2);
        const tile = {
            textureOffset: 2, crs: 1, effect_type: 1, effect_parameter: 0.5,
            opacity: 0.3, transparent: true,
        };
        m.getUniform('colorLayers')[0] = tile;
        m.getUniform('elevationLayers')[0] = {
            scale: 2, bias: 1, mode: 2, zmin: -Infinity, zmax: Infinity,
        };
        m.setUniform('elevationTextureCount', 1);
        m.setUniform('colorTextureCount', 3);

        m.updateNodeUniforms();
        assert.deepEqual(m._n.colorA[0].toArray(), [2, 1, 1, 0.5]);
        assert.deepEqual(m._n.colorB[0].toArray(), [0.3, 1, 0, 0]);
        assert.deepEqual(m._n.elevation.toArray(), [2, 1, 2, 1]);
        assert.deepEqual(m._n.elevationRange.toArray(), [-3.4e38, 3.4e38]);
        assert.equal(m._n.colorTextureCount, 3);

        tile.opacity = 0.6;
        m.updateNodeUniforms();
        assert.equal(m._n.colorB[0].x, 0.6);
    });

    it('gets and sets uniforms by name', function () {
        const m = new LayeredMaterial({}, 1);
        m.setUniform('geoidHeight', 3);
        assert.equal(m.getUniform('geoidHeight'), 3);
        m.setUniforms({ objectId: 12, overlayAlpha: 0.5 });
        assert.equal(m.getUniform('objectId'), 12);
        assert.equal(m.getUniform('overlayAlpha'), 0.5);
        m.setUniform('opacity', 0.1);
        assert.equal(m.getUniform('opacity'), undefined);
    });

    it('keeps per-tile state out of the material cache key', function () {
        const keys = Object.keys(new LayeredMaterial({}, 1));
        for (const key of ['colorTiles', 'colorTileIds', 'elevationTile',
            'elevationTileId', 'layersNeedUpdate', 'renderTargetCache']) {
            assert.ok(!keys.includes(key), key);
        }
    });

    it('applies the custom color layer node to materials created afterwards', function () {
        const before = new LayeredMaterial({}, 1);
        LayeredMaterial.setCustomColorLayerNode(color => color);
        const after1 = new LayeredMaterial({}, 1);
        const after2 = new LayeredMaterial({}, 1);
        assert.notEqual(before.colorNode, after1.colorNode);
        assert.equal(after1.colorNode, after2.colorNode);
        LayeredMaterial.setCustomColorLayerNode(null);
        assert.notEqual(new LayeredMaterial({}, 1).colorNode, after1.colorNode);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/layeredmaterial.js`
Expected: FAIL (`a instanceof MeshLambertNodeMaterial` faux, `material._n` indéfini, `setCustomColorLayerNode` absent).

- [ ] **Step 3: Rewrite `LayeredMaterial.ts`**

Remplacer `packages/Main/src/Renderer/LayeredMaterial.ts` par :

```ts
import * as THREE from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import type { Node, WebGPURenderer } from 'three/webgpu';
import Capabilities from 'Core/System/Capabilities';
import RenderMode from 'Renderer/RenderMode';
import { arrayTextureNode, arrayTexturePlaceholder } from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { displacedPosition, ELEVATION_MODES } from 'Renderer/Nodes/tile/elevation';
import { colorLayersNode, colorLayerEffects } from 'Renderer/Nodes/tile/colorLayers';
import type { CustomColorLayerNode, CustomColorLayerContext } from 'Renderer/Nodes/tile/colorLayers';
import { overlayNode } from 'Renderer/Nodes/tile/overlay';
import { depthModeNode, idModeNode } from 'Renderer/Nodes/tile/renderMode';
import { RasterTile, RasterElevationTile, RasterColorTile } from './RasterTile';
import { composeTextureArray } from './TextureArrayComposer';
import { RenderTargetCache } from './RenderTargetCache';

export { ELEVATION_MODES, colorLayerEffects };
export type { CustomColorLayerNode, CustomColorLayerContext };

const identityOffsetScale = new THREE.Vector4(0.0, 0.0, 1.0, 1.0);

// from three.js packDepthToRGBA
const UnpackDownscale = 255 / 256; // 0..1 -> fraction (excluding 1)
const bitSh = new THREE.Vector4(
    UnpackDownscale,
    UnpackDownscale / 256.0,
    UnpackDownscale / (256.0 * 256.0),
    UnpackDownscale / (256.0 * 256.0 * 256.0),
);

export function unpack1K(color: THREE.Vector4Like, factor: number): number {
    return factor ? bitSh.dot(color) * factor : bitSh.dot(color);
}

const samplersElevationCount = 1;

export function getMaxColorSamplerUnitsCount(): number {
    const maxSamplerUnitsCount = Capabilities.getMaxTextureUnitsCount();
    return maxSamplerUnitsCount - samplersElevationCount;
}

/** Largest float32, used to bound infinite elevation ranges. */
const FLOAT32_MAX = 3.4e38;

/** GPU struct for color layers */
interface StructColorLayer {
    textureOffset: number;
    crs: number;
    opacity: number;
    effect_parameter: number;
    effect_type: number;
    transparent: boolean;
}

/** GPU struct for elevation layers */
interface StructElevationLayer {
    scale: number;
    bias: number;
    mode: number;
    zmin: number;
    zmax: number;
}

/** Default GPU struct values for initialization QoL */
const defaultStructLayers: Readonly<{
    color: StructColorLayer;
    elevation: StructElevationLayer;
}> = {
    color: {
        textureOffset: 0,
        crs: 0,
        opacity: 0,
        effect_parameter: 0,
        effect_type: colorLayerEffects.noEffect,
        transparent: false,
    },
    elevation: {
        scale: 0,
        bias: 0,
        mode: 0,
        zmin: 0,
        zmax: 0,
    },
};

interface Composition {
    texture?: THREE.Texture;
    count: number;
}

/**
 * Fills the layer slots of a layer set and composes its textures into an
 * array render target (reused from the cache when possible).
 *
 * @param layers - Slots receiving, for each composed texture, its tile.
 * @param offsetScales - Slots receiving, for each texture, its pitch.
 * @param tiles - RasterTiles whose textures are composed.
 * @param max - The maximum number of layers for the array texture.
 * @param type - Layer set identifier: 'c' for color, 'e' for elevation.
 * @param renderer - The renderer used to render textures.
 * @param renderTargetCache - Cache for managing render targets.
 * @returns The array texture (undefined if unchanged) and its layer count.
 */
function composeLayers(
    layers: (StructColorLayer | StructElevationLayer | RasterTile)[],
    offsetScales: THREE.Vector4[],
    tiles: RasterTile[],
    max: number,
    type: 'c' | 'e',
    renderer: WebGPURenderer,
    renderTargetCache: RenderTargetCache | undefined,
): Composition {
    // Flatten the 2d array: [i, j] -> layers[_layerIds[i]].textures[j]
    let count = 0;
    let width = 0;
    let height = 0;
    let setSize = false;

    // Determine total count of textures and dimensions
    // (assuming all textures are same size)
    let textureSetId: string = type;
    for (const tile of tiles) {
        // FIXME: RasterElevationTile are always passed to this function
        // alone so this works, but it's really not great even ignoring
        // the dynamic addition of a field.
        // @ts-expect-error: adding field to passed layer
        tile.textureOffset = count;

        for (
            let i = 0;
            i < tile.textures.length && count < max;
            ++i, ++count
        ) {
            const texture = tile.textures[i];
            if (!texture.isTexture) { continue; }

            textureSetId += `${texture.id}.`;
            offsetScales[count] = tile.offsetScales[i];
            layers[count] = tile;

            const img = texture.image;
            if (!img || img.width <= 0 || img.height <= 0) {
                console.error('Texture image not loaded or has zero dimensions');
            } else if (setSize === false) {
                width = img.width;
                height = img.height;
                setSize = true;
            } else if (width !== img.width || height !== img.height) {
                console.error('Texture dimensions mismatch');
            }
        }
    }

    const cachedRT = renderTargetCache?.get(textureSetId);
    if (cachedRT) {
        return { texture: cachedRT.texture, count };
    }

    const rt = composeTextureArray(width, height, count, tiles, max, renderer);
    if (!rt) {
        return { count: 0 };
    }

    renderTargetCache?.set(textureSetId, rt);
    rt.texture.userData = { textureSetId };

    if (count > max) {
        console.warn(
            `LayeredMaterial: Not enough texture units (${max} < ${count}), `
            + 'excess textures have been discarded.',
        );
    }
    return { texture: rt.texture, count };
}

/** List of the uniform types required for a LayeredMaterial. */
interface LayeredMaterialRawUniforms {
    // Color
    diffuse: THREE.Color;

    // Misc
    overlayAlpha: number;
    overlayColor: THREE.Color;
    objectId: number;
    geoidHeight: number;

    // > 0 produces gaps,
    // < 0 causes oversampling of textures
    // = 0 causes sampling artefacts due to bad estimation of texture-uv
    // gradients
    // best is a small negative number
    minBorderDistance: number;

    // Debug
    showOutline: boolean;
    outlineWidth: number;
    outlineColors: THREE.Color[];

    // Elevation layers
    elevationLayers: StructElevationLayer[];
    elevationTextures: THREE.Texture | null;
    elevationOffsetScales: THREE.Vector4[];
    elevationTextureCount: number;

    // Color layers
    colorLayers: StructColorLayer[];
    colorTextures: THREE.Texture | null;
    colorOffsetScales: THREE.Vector4[];
    colorTextureCount: number;
}

type UniformValues = { [Name in keyof LayeredMaterialRawUniforms]?: LayeredMaterialRawUniforms[Name] };

/** Values derived every frame from the uniforms, read by the node graph. */
interface NodeValues {
    /** Per color slot: (textureOffset, crs, effect_type, effect_parameter). */
    colorA: THREE.Vector4[];
    /** Per color slot: (opacity, transparent, 0, 0). */
    colorB: THREE.Vector4[];
    colorTextureCount: number;
    colorTextureSize: THREE.Vector2;
    /** (scale, bias, mode, elevationTextureCount). */
    elevation: THREE.Vector4;
    /** (zmin, zmax), bounded to the float32 range. */
    elevationRange: THREE.Vector2;
    showOutline: number;
}

export type LayeredMaterialParameters = ConstructorParameters<typeof MeshLambertNodeMaterial>[0];

interface TileGraph {
    position: Node;
    color: Node;
    output: Node;
    depth: Node;
    id: Node;
}

const tileGraphs = new Map<string, TileGraph>();
let customColorLayerNode: CustomColorLayerNode | null = null;
let customVersion = 0;
let placeholders: { color: THREE.Texture; elevation: THREE.Texture } | undefined;

function getTileGraph(crsCount: number, colorCount: number): TileGraph {
    const key = `${crsCount}:${colorCount}:${customVersion}`;
    let graph = tileGraphs.get(key);
    if (graph === undefined) {
        placeholders ??= {
            color: arrayTexturePlaceholder(
                THREE.UnsignedByteType, THREE.RGBAFormat, THREE.LinearFilter,
            ),
            elevation: arrayTexturePlaceholder(
                THREE.FloatType, THREE.RedFormat, THREE.NearestFilter,
            ),
        };
        graph = {
            position: displacedPosition(
                arrayTextureNode('_u.elevationTextures', placeholders.elevation),
            ),
            color: colorLayersNode({
                crsCount,
                colorCount,
                textures: arrayTextureNode('_u.colorTextures', placeholders.color),
                custom: customColorLayerNode,
                debug: __DEBUG__,
            }),
            output: overlayNode(),
            depth: depthModeNode(),
            id: idModeNode(),
        };
        tileGraphs.set(key, graph);
    }
    return graph;
}

function clampToFloat32(value: number): number {
    return Math.min(Math.max(value, -FLOAT32_MAX), FLOAT32_MAX);
}

/**
 * three keys its program cache on the enumerable properties of a material.
 * Per-tile state must not be part of it, or each tile would get its own
 * program build.
 */
function hideFromCacheKey(object: object, keys: string[]): void {
    for (const key of keys) {
        Object.defineProperty(object, key, {
            value: (object as Record<string, unknown>)[key],
            writable: true,
            configurable: true,
            enumerable: false,
        });
    }
}

/** Material that handles the overlap of multiple raster tiles. */
export class LayeredMaterial extends MeshLambertNodeMaterial {
    private _visible = true;
    private _mode: number = RenderMode.MODES.FINAL;
    private readonly _graph: TileGraph;
    private readonly _colorCount: number;

    /** Uniform values, read by the node graph through `materialReference`. */
    readonly _u: LayeredMaterialRawUniforms;
    /** Values derived from `_u` by `updateNodeUniforms`. */
    readonly _n: NodeValues;

    public colorTiles: RasterColorTile[];
    public elevationTile: RasterElevationTile | undefined;

    public colorTileIds: string[];
    public elevationTileId: string | undefined;

    public layersNeedUpdate: boolean;

    public renderTargetCache: RenderTargetCache | undefined;

    /**
     * Sets the node building the color of layers whose `effect_type` is
     * `colorLayerEffects.customEffect`. Only materials created afterwards
     * use it.
     *
     * @param node - The custom node builder, or null to remove it.
     */
    static setCustomColorLayerNode(node: CustomColorLayerNode | null): void {
        customColorLayerNode = node;
        customVersion++;
    }

    constructor(options: LayeredMaterialParameters = {}, crsCount = 1) {
        super(options);
        this.name = 'LayeredMaterial';

        this._colorCount = getMaxColorSamplerUnitsCount();
        this._graph = getTileGraph(crsCount, this._colorCount);

        this._u = {
            diffuse: new THREE.Color(0.04, 0.23, 0.35),
            overlayAlpha: 0,
            overlayColor: new THREE.Color(1.0, 0.3, 0.0),
            objectId: 0,
            geoidHeight: 0.0,
            minBorderDistance: -0.01,
            elevationLayers: new Array(samplersElevationCount)
                .fill(defaultStructLayers.elevation),
            elevationTextures: null,
            elevationOffsetScales: new Array(samplersElevationCount)
                .fill(identityOffsetScale),
            elevationTextureCount: 0,
            colorLayers: new Array(this._colorCount)
                .fill(defaultStructLayers.color),
            colorTextures: null,
            colorOffsetScales: new Array(this._colorCount)
                .fill(identityOffsetScale),
            colorTextureCount: 0,
        } as LayeredMaterialRawUniforms;

        if (__DEBUG__) {
            const outlineColors = [new THREE.Color(1.0, 0.0, 0.0)];
            if (crsCount > 1) {
                outlineColors.push(new THREE.Color(1.0, 0.5, 0.0));
            }
            this.initUniforms({
                showOutline: true,
                outlineWidth: 0.008,
                outlineColors,
            });
        }

        this._n = {
            colorA: Array.from({ length: this._colorCount }, () => new THREE.Vector4()),
            colorB: Array.from({ length: this._colorCount }, () => new THREE.Vector4()),
            colorTextureCount: 0,
            colorTextureSize: new THREE.Vector2(1, 1),
            elevation: new THREE.Vector4(),
            elevationRange: new THREE.Vector2(),
            showOutline: 0,
        };

        this.positionNode = this._graph.position;
        this.colorNode = this._graph.color;
        this.applyMode();

        // LayeredMaterialLayers
        this.colorTiles = [];
        this.colorTileIds = [];
        this.elevationTile = undefined;
        this.elevationTileId = undefined;
        this.layersNeedUpdate = false;
        this.renderTargetCache = undefined;
        hideFromCacheKey(this, [
            'colorTiles', 'colorTileIds', 'elevationTile', 'elevationTileId',
            'layersNeedUpdate', 'renderTargetCache',
        ]);

        // Can't do an ES6 getter/setter here because it would override the
        // Material::visible property with accessors, which is not allowed.
        Object.defineProperty(this, 'visible', {
            // Knowing the visibility of a `LayeredMaterial` is useful. For
            // example in a `GlobeView`, if you zoom in, "parent" tiles seems
            // hidden; in fact, there are not, it is only their material (so
            // `LayeredMaterial`) that is set to not visible.

            // Adding an event when changing this property can be useful to
            // hide others things, like in `TileDebug`, or in later PR to come
            // (#1303 for example).

            // TODO : verify if there is a better mechanism to avoid this event
            get() { return this._visible; },
            set(v) {
                if (this._visible != v) {
                    this._visible = v;
                    this.dispatchEvent({ type: v ? 'shown' : 'hidden' });
                }
            },
        });
    }

    public get mode(): number {
        return this._mode;
    }

    public set mode(mode: number) {
        if (this._mode != mode) {
            this._mode = mode;
            this.applyMode();
            this.needsUpdate = true;
        }
    }

    private applyMode(): void {
        if (this._mode === RenderMode.MODES.DEPTH || this._mode === RenderMode.MODES.ID) {
            this.fragmentNode = this._mode === RenderMode.MODES.DEPTH
                ? this._graph.depth : this._graph.id;
            this.outputNode = null;
            this.fog = false;
        } else {
            this.fragmentNode = null;
            this.outputNode = this._graph.output;
            this.fog = true; // receive the fog defined on the scene, if any
        }
    }

    public getUniform<Name extends keyof LayeredMaterialRawUniforms>(
        name: Name,
    ): LayeredMaterialRawUniforms[Name] | undefined {
        return this._u[name];
    }

    public setUniform<
        Name extends keyof LayeredMaterialRawUniforms,
        Value extends LayeredMaterialRawUniforms[Name],
    >(name: Name, value: Value): void {
        if (name in this._u) {
            this._u[name] = value;
        }
    }

    public initUniforms(uniforms: UniformValues): void {
        for (const [name, value] of Object.entries(uniforms)) {
            if (!(name in this._u)) {
                (this._u as unknown as Record<string, unknown>)[name] = value;
            }
        }
    }

    public setUniforms(uniforms: UniformValues): void {
        for (const [name, value] of Object.entries(uniforms)) {
            this.setUniform(name as keyof LayeredMaterialRawUniforms, value);
        }
    }

    /**
     * Copies the current layer parameters into the values read by the node
     * graph. Should be called every time this material is rendered, since
     * layer properties (opacity, effects...) are live.
     */
    public updateNodeUniforms(): void {
        const u = this._u;
        const n = this._n;

        for (let i = 0; i < this._colorCount; i++) {
            const layer = u.colorLayers[i];
            n.colorA[i].set(
                layer.textureOffset,
                layer.crs,
                layer.effect_type,
                layer.effect_parameter ?? 0,
            );
            n.colorB[i].set(layer.opacity, layer.transparent ? 1 : 0, 0, 0);
        }
        n.colorTextureCount = u.colorTextureCount;
        const image = u.colorTextures?.image as { width?: number, height?: number } | undefined;
        n.colorTextureSize.set(image?.width ?? 1, image?.height ?? 1);

        const elevation = u.elevationLayers[0];
        n.elevation.set(elevation.scale, elevation.bias, elevation.mode, u.elevationTextureCount);
        n.elevationRange.set(clampToFloat32(elevation.zmin), clampToFloat32(elevation.zmax));

        n.showOutline = u.showOutline ? 1 : 0;
    }

    /**
     * Updates uniforms for both color and elevation layers.
     * Orchestrates the processing of visible color layers and elevation tiles.
     *
     * @param renderer - The renderer used to render textures into arrays.
     */
    public updateLayersUniforms(renderer: WebGPURenderer): void {
        const colorlayers = this.colorTiles
            .filter(rt => rt.visible && rt.opacity > 0);
        colorlayers.sort((a, b) =>
            this.colorTileIds.indexOf(a.id) - this.colorTileIds.indexOf(b.id),
        );

        const color = composeLayers(
            this._u.colorLayers,
            this._u.colorOffsetScales,
            colorlayers,
            this._colorCount,
            'c',
            renderer,
            this.renderTargetCache,
        );
        if (color.texture) { this._u.colorTextures = color.texture; }
        this._u.colorTextureCount = color.count;

        if (this.elevationTileId !== undefined && this.getElevationTile()) {
            if (this.elevationTile !== undefined) {
                const elevation = composeLayers(
                    this._u.elevationLayers,
                    this._u.elevationOffsetScales,
                    [this.elevationTile],
                    samplersElevationCount,
                    'e',
                    renderer,
                    this.renderTargetCache,
                );
                if (elevation.texture) { this._u.elevationTextures = elevation.texture; }
                this._u.elevationTextureCount = elevation.count;
            }
        }

        this.layersNeedUpdate = false;
    }

    // markAsRendered, dispose, setColorTileIds, setElevationTileId,
    // removeTile, addColorTile, setElevationTile, getColorTile,
    // getElevationTile, getTile, getTiles: unchanged (copy them verbatim
    // from the previous version of the file).
}
```

Les méthodes listées dans le dernier commentaire sont recopiées **à l'identique** depuis l'ancienne version du fichier (lignes `markAsRendered` → fin de classe) ; le commentaire lui-même n'est pas conservé. `markAsRendered` continue d'utiliser `getUniform('colorTextures')` / `getUniform('elevationTextures')`.

Si `@types/three` refuse une affectation (`fragmentNode`/`outputNode` à `null`, `positionNode` typé `Node | null`, `LayeredMaterialParameters`), ajuster l'annotation sans changer la logique (par ex. `MeshLambertNodeMaterialParameters` si ce type est exporté par `three/webgpu`).

- [ ] **Step 4: Call `updateNodeUniforms` from `TileMesh.onBeforeRender`**

Dans `packages/Main/src/Core/TileMesh.ts`, `onBeforeRender` devient :

```ts
    override onBeforeRender(renderer: THREE.WebGLRenderer | WebGPURenderer) {
        if (this.material.layersNeedUpdate) {
            this.material.updateLayersUniforms(renderer as WebGPURenderer);
        }
        this.material.updateNodeUniforms();

        // Track actual usage every time this mesh is rendered
        // Use global current rendering view ID set by MainLoop
        this.material.markAsRendered();
    }
```

- [ ] **Step 5: Run tests**

Run: `cd packages/Main && npm run base-test-unit -- test/unit/layeredmaterial.js`
Expected: PASS (10 tests).

Run: `npx eslint packages/Main/src/Renderer/LayeredMaterial.ts packages/Main/src/Core/TileMesh.ts packages/Main/test/unit/layeredmaterial.js && npm run typecheck && npm run test-unit`
Expected: aucun problème ; suite unitaire complète verte (les autres tests créant des tuiles passent par le nouveau matériau).

- [ ] **Step 6: Commit**

```bash
git add packages/Main/src/Renderer/LayeredMaterial.ts packages/Main/src/Core/TileMesh.ts packages/Main/test/unit/layeredmaterial.js
git commit --no-verify -m "feat(renderer)!: port LayeredMaterial to a TSL MeshLambertNodeMaterial

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Exports, retrait du GLSL des tuiles, exemple d'effet custom

**Files:**
- Modify: `packages/Main/src/Main.js`
- Modify: `packages/Main/src/Renderer/Shader/ShaderChunk.js`
- Delete: `packages/Main/src/Renderer/Shader/TileVS.glsl`, `packages/Main/src/Renderer/Shader/TileFS.glsl`, et dans `packages/Main/src/Renderer/Shader/Chunk/` : `color_layers_pars_fragment.glsl`, `elevation_pars_vertex.glsl`, `elevation_vertex.glsl`, `geoid_vertex.glsl`, `mode_depth_fragment.glsl`, `mode_id_fragment.glsl`, `mode_pars_fragment.glsl`, `overlay_fragment.glsl`, `overlay_pars_fragment.glsl`, `pitUV.glsl`
- Modify: `packages/Main/src/Layer/ColorLayer.js` (JSDoc uniquement)
- Modify: `examples/customColorLayerEffect.html`

**Interfaces:**
- Consumes (Task 3): `LayeredMaterial.setCustomColorLayerNode`, contexte `CustomColorLayerContext` (`textureUV`, `textureSize`, `effectParameter`, `sample(uv)`).
- Produces : `itowns.LayeredMaterial` exporté ; `ShaderChunk.customHeaderColorLayer/customBodyColorLayer` dépréciés (avertissement, plus d'effet sur le rendu) ; `ShaderChunk` ne contient plus que `precision_qualifier` et `projective_texturing_*` (encore utilisés par `OrientedImageMaterial`, porté en S5).

- [ ] **Step 1: Export `LayeredMaterial`**

Dans `packages/Main/src/Main.js`, remplacer la ligne :

```js
export { getMaxColorSamplerUnitsCount, colorLayerEffects } from 'Renderer/LayeredMaterial';
```

par :

```js
export { LayeredMaterial, getMaxColorSamplerUnitsCount, colorLayerEffects } from 'Renderer/LayeredMaterial';
```

- [ ] **Step 2: Clean `ShaderChunk.js`**

Dans `packages/Main/src/Renderer/Shader/ShaderChunk.js` :
1. Supprimer les imports des 10 chunks supprimés (tous sauf `precision_qualifier` et `projective_texturing_*`) et les constantes `custom_header_colorLayer` / `custom_body_colorLayer`.
2. `itownsShaderChunk` devient :

```js
const itownsShaderChunk = {
    precision_qualifier,
    projective_texturing_vertex,
    projective_texturing_pars_vertex,
    projective_texturing_pars_fragment,
};
```

3. Remplacer les méthodes `customHeaderColorLayer` et `customBodyColorLayer` (JSDoc comprise) par :

```js
    /**
     * @deprecated Tiles are rendered with TSL nodes: use
     * `LayeredMaterial.setCustomColorLayerNode` instead. The given GLSL is
     * stored but no longer used.
     *
     * @param  {string}  header  The glsl header
     */
    customHeaderColorLayer(header) {
        console.warn('ShaderChunk.customHeaderColorLayer is deprecated and has no effect, use LayeredMaterial.setCustomColorLayerNode instead.');
        this.target[`${this.path}custom_header_colorLayer`] = header;
    }

    /**
     * @deprecated Tiles are rendered with TSL nodes: use
     * `LayeredMaterial.setCustomColorLayerNode` instead. The given GLSL is
     * stored but no longer used.
     *
     * @param  {string}  body  The glsl body
     */
    customBodyColorLayer(body) {
        console.warn('ShaderChunk.customBodyColorLayer is deprecated and has no effect, use LayeredMaterial.setCustomColorLayerNode instead.');
        this.target[`${this.path}custom_body_colorLayer`] = body;
    }
```

- [ ] **Step 3: Delete the tile GLSL**

```bash
cd packages/Main/src/Renderer/Shader
git rm -q TileVS.glsl TileFS.glsl Chunk/color_layers_pars_fragment.glsl Chunk/elevation_pars_vertex.glsl Chunk/elevation_vertex.glsl Chunk/geoid_vertex.glsl Chunk/mode_depth_fragment.glsl Chunk/mode_id_fragment.glsl Chunk/mode_pars_fragment.glsl Chunk/overlay_fragment.glsl Chunk/overlay_pars_fragment.glsl Chunk/pitUV.glsl
```

Vérifier qu'aucune référence ne subsiste : `grep -rn "TileVS\|TileFS\|itowns/pitUV\|itowns/color_layers\|itowns/elevation\|itowns/geoid\|itowns/mode_\|itowns/overlay\|custom_body_colorLayer\|custom_header_colorLayer" packages/*/src` ne doit renvoyer que les deux lignes `this.target[...]` de `ShaderChunk.js`.

- [ ] **Step 4: Update `ColorLayer.js` JSDoc**

Dans `packages/Main/src/Layer/ColorLayer.js`, les deux mentions de l'effet `3` (`@property {number} effect_type` et `@param {number} [config.effect_type=0]`) qui citent `ShaderChunk.customBodyColorLayer` / `ShaderChunk.customHeaderColorLayer` disent désormais :

```
 * - `3`: custom effect: set it with `LayeredMaterial.setCustomColorLayerNode`
 *   (a TSL node builder), before the tiles are created.
```

(adapter l'indentation/le préfixe ` *` ou `     * ` à chaque emplacement).

- [ ] **Step 5: Port the example to TSL**

Dans `examples/customColorLayerEffect.html` :
1. Ajouter après `import * as THREE from 'three';` :

```js
            import { clamp, length, vec2, vec4 } from 'three/tsl';
```

2. Supprimer les deux appels `itowns.ShaderChunk.customHeaderColorLayer(...)` et `itowns.ShaderChunk.customBodyColorLayer(...)` (et leur GLSL).
3. Juste après `window.THREE = THREE;` (donc avant la création de la vue et de toute tuile), ajouter :

```js
            // Sobel edge detection on the color layers using the custom effect
            itowns.LayeredMaterial.setCustomColorLayerNode((color, ctx) => {
                const step = vec2(ctx.effectParameter).div(ctx.textureSize);
                const s = (dx, dy) => length(ctx.sample(ctx.textureUV.add(step.mul(vec2(dx, dy)))).rgb);
                const gx = s(-1, 1).add(s(0, 1).mul(2)).add(s(1, 1))
                    .sub(s(-1, -1)).sub(s(0, -1).mul(2)).sub(s(1, -1));
                const gy = s(-1, 1).sub(s(1, 1)).add(s(-1, 0).mul(2)).sub(s(1, 0).mul(2))
                    .add(s(-1, -1)).sub(s(1, -1));
                const value = clamp(length(vec2(gx, gy)), 0, 255);
                return vec4(value.mul(0.8), 0, 0, value);
            });
```

- [ ] **Step 6: Verify**

Run: `npx eslint packages/Main/src/Main.js packages/Main/src/Renderer/Shader/ShaderChunk.js packages/Main/src/Layer/ColorLayer.js && npm run typecheck && npm run test-unit && npm run build`
Expected: tout vert, build sans erreur (aucun import GLSL cassé).

- [ ] **Step 7: Commit**

```bash
git add packages/Main/src/Main.js packages/Main/src/Renderer/Shader packages/Main/src/Layer/ColorLayer.js examples/customColorLayerEffect.html
git commit --no-verify -m "refactor(renderer)!: drop tile GLSL shaders, add TSL custom color layer hook

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Test fonctionnel du matériau des tuiles sur les deux backends

**Files:**
- Create: `test/functional/pages/tile_material.html`
- Create: `test/functional/tile_material.js`

**Interfaces:**
- Consumes : `itowns.LayeredMaterial` (Task 4), `itowns.composeTextureArray` (S2). `unpack1K` et `ELEVATION_MODES` ne sont pas exportés par `Main.js` : la page décode avec sa propre copie de `unpack1K` (`unpack`) et écrit le mode DATA en littéral (`2`).
- Le test rend un quad `PlaneGeometry(2, 2)` (normales forcées à `(0, 1, 0)` pour que l'élévation décale le quad d'une rangée de pixels vers le haut) avec un `LayeredMaterial` dans un `RenderTarget` 4×4 RGBA8, caméra orthographique `(-1, 1, 1, -1, 0.1, 10)` en `z = 5`, scène sans lumière ni brouillard, fond `(0, 0, 0, 0)`. Les 16 pixels sont relus un à un (`readRenderTargetPixelsAsync`, comme le test S2). Les valeurs par matériau sont posées directement dans les uniformes (`setUniform` / slots de `colorLayers`), puis `updateNodeUniforms()` est appelé avant le rendu (pas de `TileMesh`).

- [ ] **Step 1: Write the page**

`test/functional/pages/tile_material.html` :

```html
<!DOCTYPE html>
<html>
    <head>
        <title>Tile material test</title>
        <meta charset="UTF-8">
        <style>html, body, #viewerDiv { margin: 0; width: 100%; height: 100%; }</style>
        <script src="../../../dist/itowns_shim.js"></script>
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
            import { vec4 } from 'three/tsl';

            window.itowns = itowns;

            const SIZE = 4;
            const MODES = { FINAL: 0, DEPTH: 1, ID: 2 };
            const bitSh = [255 / 256, 255 / 256 ** 2, 255 / 256 ** 3, 255 / 256 ** 4];
            const unpack = px => px.reduce((sum, c, i) => sum + (c / 255) * bitSh[i], 0);

            function texture(pixel) {
                const data = new Uint8Array(SIZE * SIZE * 4);
                for (let y = 0; y < SIZE; y++) {
                    for (let x = 0; x < SIZE; x++) {
                        data.set(pixel(x, y), (y * SIZE + x) * 4);
                    }
                }
                const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
                t.magFilter = THREE.NearestFilter;
                t.minFilter = THREE.NearestFilter;
                t.needsUpdate = true;
                return t;
            }
            const solid = rgba => texture(() => rgba);
            const BLUE = [0, 0, 255, 255];
            const GREEN = [0, 255, 0, 255];

            const viewerDiv = document.getElementById('viewerDiv');
            const view = new itowns.View('EPSG:4978', viewerDiv);
            window.view = view;

            async function run() {
                await view.mainLoop.gfxEngine.ready;
                const renderer = view.renderer;
                renderer.setClearColor(0x000000, 0);

                const target = new THREE.RenderTarget(SIZE, SIZE);
                const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
                camera.position.z = 5;
                camera.updateMatrixWorld();
                const scene = new THREE.Scene();
                const geometry = new THREE.PlaneGeometry(2, 2);
                const normal = geometry.getAttribute('normal');
                for (let i = 0; i < normal.count; i++) { normal.setXYZ(i, 0, 1, 0); }
                const mesh = new THREE.Mesh(geometry);
                scene.add(mesh);

                function makeMaterial() {
                    const material = new itowns.LayeredMaterial({}, 1);
                    material.setUniform('diffuse', new THREE.Color(1, 0, 0));
                    return material;
                }

                function setColorLayers(material, layers) {
                    const textures = layers.map(l => l.texture);
                    const rt = itowns.composeTextureArray(SIZE, SIZE, textures.length, [{ textures }], 16, renderer);
                    material.setUniform('colorTextures', rt.texture);
                    material.setUniform('colorTextureCount', textures.length);
                    layers.forEach((l, i) => {
                        material.getUniform('colorLayers')[i] = {
                            textureOffset: i,
                            crs: 0,
                            effect_type: l.effect_type ?? 0,
                            effect_parameter: 0,
                            opacity: l.opacity ?? 1,
                            transparent: false,
                        };
                        material.getUniform('colorOffsetScales')[i] = l.offsetScale ?? new THREE.Vector4(0, 0, 1, 1);
                    });
                }

                async function render(material) {
                    material.updateNodeUniforms();
                    mesh.material = material;
                    renderer.setRenderTarget(target);
                    renderer.render(scene, camera);
                    renderer.setRenderTarget(null);
                    const pixels = [];
                    for (let y = 0; y < SIZE; y++) {
                        for (let x = 0; x < SIZE; x++) {
                            const px = await renderer.readRenderTargetPixelsAsync(target, x, y, 1, 1);
                            pixels.push([x, y, ...Array.from(px.slice(0, 4))]);
                        }
                    }
                    return pixels;
                }

                const cases = {};
                let m;

                cases.diffuse = await render(makeMaterial());

                m = makeMaterial();
                setColorLayers(m, [{ texture: solid(GREEN) }]);
                cases.layer = await render(m);

                m = makeMaterial();
                setColorLayers(m, [{ texture: solid(GREEN), opacity: 0.5 }]);
                cases.opacity = await render(m);

                m = makeMaterial();
                setColorLayers(m, [{ texture: solid(BLUE) }, { texture: solid(GREEN) }]);
                cases.order = await render(m);

                m = makeMaterial();
                setColorLayers(m, [{ texture: solid([255, 255, 255, 255]), effect_type: 2 }]);
                cases.removeWhite = await render(m);

                m = makeMaterial();
                setColorLayers(m, [{
                    texture: texture(x => (x < SIZE / 2 ? BLUE : GREEN)),
                    offsetScale: new THREE.Vector4(0.5, 0, 0.5, 1),
                }]);
                cases.pitX = await render(m);

                m = makeMaterial();
                setColorLayers(m, [{
                    texture: texture((x, y) => (y < SIZE / 2 ? BLUE : GREEN)),
                    offsetScale: new THREE.Vector4(0, 0, 1, 0.5),
                }]);
                cases.pitY = await render(m);

                m = makeMaterial();
                m.setUniform('overlayColor', new THREE.Color(0, 0, 1));
                m.setUniform('overlayAlpha', 1);
                cases.overlay = await render(m);

                m = makeMaterial();
                const heights = new THREE.DataTexture(new Float32Array(SIZE * SIZE).fill(0.5),
                    SIZE, SIZE, THREE.RedFormat, THREE.FloatType);
                heights.magFilter = THREE.NearestFilter;
                heights.minFilter = THREE.NearestFilter;
                heights.needsUpdate = true;
                const ert = itowns.composeTextureArray(SIZE, SIZE, 1, [{ textures: [heights] }], 1, renderer);
                m.setUniform('elevationTextures', ert.texture);
                m.setUniform('elevationTextureCount', 1);
                m.getUniform('elevationLayers')[0] = {
                    scale: 1, bias: 0, mode: 2 /* ELEVATION_MODES.DATA */, zmin: -Infinity, zmax: Infinity,
                };
                cases.elevation = await render(m);

                m = makeMaterial();
                m.setUniform('geoidHeight', 0.5);
                cases.geoid = await render(m);

                m = makeMaterial();
                m.mode = MODES.DEPTH;
                cases.depth = (await render(m)).map(([x, y, ...px]) => [x, y, unpack(px)]);

                m = makeMaterial();
                m.mode = MODES.ID;
                m.setUniform('objectId', 1234);
                cases.id = (await render(m)).map(([x, y, ...px]) => [x, y, Math.round(unpack(px) * 16777216)]);

                itowns.LayeredMaterial.setCustomColorLayerNode(() => vec4(1, 0, 1, 1));
                m = makeMaterial();
                itowns.LayeredMaterial.setCustomColorLayerNode(null);
                setColorLayers(m, [{ texture: solid(GREEN), effect_type: 3 }]);
                cases.custom = await render(m);

                window.tileMaterialResult = {
                    backend: renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl',
                    cases,
                };
            }

            window.tileMaterialDone = run().catch((e) => { window.tileMaterialError = String(e && e.stack || e); });
        </script>
    </body>
</html>
```

- [ ] **Step 2: Write the test**

`test/functional/tile_material.js` :

```js
import assert from 'assert';

const URL = 'test/functional/pages/tile_material.html';

async function result() {
    await page.waitForFunction(() => window.tileMaterialResult || window.tileMaterialError, { timeout: 60000 });
    return page.evaluate(() => ({ error: window.tileMaterialError, ...window.tileMaterialResult }));
}

function near(actual, expected, tolerance, label) {
    actual.forEach((c, i) => {
        assert.ok(Math.abs(c - expected[i]) <= tolerance, `${label}: ${actual} vs ${expected}`);
    });
}

function all(pixels, expected, label, tolerance = 1) {
    assert.equal(pixels.length, 16, label);
    pixels.forEach(([x, y, ...px]) => near(px, expected, tolerance, `${label} (${x}, ${y})`));
}

function displaced(pixels, label) {
    const background = pixels.filter(([, , ...px]) => px[3] === 0);
    assert.equal(background.length, 4, `${label}: one empty row`);
    const rows = new Set(background.map(([, y]) => y));
    assert.equal(rows.size, 1, `${label}: empty pixels on one row`);
    assert.ok([0, 3].includes([...rows][0]), `${label}: empty row on an edge`);
    pixels.filter(([, , ...px]) => px[3] !== 0)
        .forEach(([x, y, ...px]) => near(px, [255, 0, 0, 255], 1, `${label} (${x}, ${y})`));
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];

function check(res, backend) {
    assert.equal(res.error, undefined);
    assert.equal(res.backend, backend);
    const c = res.cases;
    all(c.diffuse, RED, 'diffuse');
    all(c.layer, GREEN, 'layer');
    all(c.opacity, [128, 128, 0, 255], 'opacity', 2);
    all(c.order, GREEN, 'order');
    all(c.removeWhite, RED, 'removeWhite');
    all(c.pitX, GREEN, 'pitX');
    all(c.pitY, GREEN, 'pitY');
    all(c.overlay, [0, 0, 255, 255], 'overlay');
    displaced(c.elevation, 'elevation');
    displaced(c.geoid, 'geoid');
    c.depth.forEach(([x, y, d]) => assert.ok(Math.abs(d - 0.49495) < 2e-3, `depth (${x}, ${y}): ${d}`));
    c.id.forEach(([x, y, id]) => assert.equal(id, 1234, `id (${x}, ${y})`));
    all(c.custom, [255, 0, 255, 255], 'custom');
}

describe('tile_material', function _() {
    const title = this.fullTitle();

    before(async () => {
        await enableGLForTest();
    });

    after(async () => {
        disableGLForTest();
    });

    it('renders tiles on the WebGL 2 backend', async () => {
        assert.ok(await loadExample(URL, `${title}_webgl2`, { forceWebGL: true }));
        check(await result(), 'webgl');
    });

    it('renders tiles on the WebGPU backend', async function () {
        assert.ok(await loadExample(URL, `${title}_webgpu`));
        const hasAdapter = await page.evaluate(async () => Boolean(navigator.gpu && await navigator.gpu.requestAdapter()));
        if (!hasAdapter) {
            this.skip();
        }
        check(await result(), 'webgpu');
    });
});
```

- [ ] **Step 3: Run**

Run: `npm run build && npx mocha -t 200000 --require test/hooks_functional.js test/functional/tile_material.js`
Expected: le cas WebGL 2 passe (le cas WebGPU est skippé sans adaptateur). Le cas `elevation` exige une cible R32F rendable (`EXT_color_buffer_float` en WebGL 2) : s'il échoue pour cette seule raison, le consigner dans le rapport sans modifier les nœuds.

Run: `WEBGPU=1 npx mocha -t 200000 --require test/hooks_functional.js test/functional/tile_material.js`
Expected: les deux cas passent.

Un cas qui échoue révèle un défaut des nœuds (Tasks 1-3) : le corriger dans le module fautif (pas dans le test), relancer `npm run test-unit`, puis ce test. Les attentes du test ne changent pas, sauf une erreur de l'attente elle-même démontrée (par ex. orientation des rangées), à justifier dans le rapport.

- [ ] **Step 4: Lint and commit**

```bash
npx eslint test/functional/tile_material.js
git add test/functional/pages/tile_material.html test/functional/tile_material.js
git commit --no-verify -m "test(functional): render LayeredMaterial on WebGL 2 and WebGPU

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Vérification finale de S3 (contrôleur)

- [ ] `npm run test-unit`, `npm run lint`, `npm run typecheck`, `npm run build` : verts.
- [ ] `npx mocha -t 200000 --require test/hooks_functional.js test/functional/tile_material.js test/functional/texture_array_composer.js` avec et sans `WEBGPU=1` : verts.
- [ ] Contrôle visuel (spec §5, S3) : `view_3d_map`, `view_2d_map` et `customColorLayerEffect` s'affichent avec tuiles colorées, sur WebGL 2 (`?webgl`/`forceWebGL`) et WebGPU ; consigner l'écart éventuel dans le ledger (le picking reste cassé jusqu'à S4).
