import * as THREE from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { diffuseColor } from 'three/tsl';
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

type LayerSlot = StructColorLayer | StructElevationLayer | RasterTile;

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
    layers: LayerSlot[],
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

    const rt = composeTextureArray(width, height, count, tiles, max, renderer, {
        // Color layers are filtered; elevation layers are read texel by texel
        // and keep their exact 32-bit float values.
        filterable: type === 'c',
    });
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
 *
 * @param object - The object owning the properties.
 * @param keys - The names of the properties to make non-enumerable.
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

    /**
     * Without lights in the scene, tiles keep their flat color (a lambert
     * material would otherwise render black). When the scene has lights, the
     * lambert lighting model replaces this outgoing light.
     *
     * @returns The diffuse color.
     */
    override setupOutgoingLight(): Node {
        return diffuseColor.rgb;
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
        const image = u.colorTextures?.image as { width?: number; height?: number } | undefined;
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

    /**
     * Track usage of current render targets for deferred disposal.
     * Should be called every time this material is rendered.
     */
    public markAsRendered(): void {
        if (!this.renderTargetCache) {
            throw new Error('renderTargetCache is not initialized');
        }

        const colorTextures = this.getUniform('colorTextures');
        if (colorTextures?.userData?.textureSetId) {
            this.renderTargetCache.markAsUsed(colorTextures.userData.textureSetId);
        }

        const elevationTextures = this.getUniform('elevationTextures');
        if (elevationTextures?.userData?.textureSetId) {
            this.renderTargetCache.markAsUsed(elevationTextures.userData.textureSetId);
        }
    }

    public dispose(): void {
        this.dispatchEvent({ type: 'dispose' });

        this.colorTiles.forEach(l => l.dispose(true));
        this.colorTiles.length = 0;

        this.elevationTile?.dispose(true);

        this.layersNeedUpdate = true;
    }

    public setColorTileIds(ids: string[]): void {
        this.colorTileIds = ids;
        this.layersNeedUpdate = true;
    }

    public setElevationTileId(id: string): void {
        this.elevationTileId = id;
        this.layersNeedUpdate = true;
    }

    public removeTile(tileId: string): void {
        const index = this.colorTiles.findIndex(l => l.id === tileId);
        if (index > -1) {
            this.colorTiles[index].dispose();
            this.colorTiles.splice(index, 1);
            const idSeq = this.colorTileIds.indexOf(tileId);
            if (idSeq > -1) {
                this.colorTileIds.splice(idSeq, 1);
            }
            return;
        }

        if (this.elevationTileId === tileId) {
            this.elevationTile?.dispose();
            this.elevationTileId = undefined;
            this.elevationTile = undefined;
        }
    }

    public addColorTile(rasterTile: RasterColorTile) {
        if (rasterTile.layer.id in this.colorTiles) {
            console.warn(
                'Layer "{layer.id}" already present in material, overwriting.',
            );
        }
        this.colorTiles.push(rasterTile);
    }

    public setElevationTile(rasterTile: RasterElevationTile) {
        const old = this.elevationTile;
        if (old !== undefined) {
            old.dispose();
        }

        this.elevationTile = rasterTile;
    }

    public getColorTile(id: string): RasterColorTile | undefined {
        return this.colorTiles.find(l => l.id === id);
    }

    public getElevationTile(): RasterElevationTile | undefined {
        return this.elevationTile;
    }

    public getTile(id: string): RasterTile | undefined {
        return this.elevationTile?.id === id
            ? this.elevationTile : this.colorTiles.find(l => l.id === id);
    }

    public getTiles(ids: string[]): RasterTile[] {
        // NOTE: this could instead be a mapping with an undefined in place of
        // unfound IDs. Need to identify a use case for it though as it would
        // probably have a performance cost (albeit minor in the grand scheme of
        // things).
        const res: RasterTile[] = this.colorTiles.filter(l => ids.includes(l.id));
        if (this.elevationTile !== undefined && ids.includes(this.elevationTile?.id)) {
            res.push(this.elevationTile);
        }
        return res;
    }
}
