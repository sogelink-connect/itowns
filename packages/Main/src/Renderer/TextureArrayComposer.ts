import { FloatType, HalfFloatType, NearestFilter, NoBlending, RenderTarget, Texture } from 'three';
import { NodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu';
import { texture as textureNode } from 'three/tsl';

interface TextureSet {
    textures: Texture[];
}

interface ComposeOptions {
    /**
     * The array is sampled with filtering. If the device cannot filter 32-bit
     * float textures, float layers are then stored as half floats.
     */
    filterable?: boolean;
}

interface CopyQuad {
    quad: QuadMesh;
    source: ReturnType<typeof textureNode>;
}

const copyQuads = new Map<string, CopyQuad>();

// The generated shader and bind group layout depend on these texture
// properties (see WGSLNodeBuilder.isUnfilterable and
// WebGPUBindingUtils.createBindingsLayout), and are fixed by the first texture
// a material is built with, so each combination needs its own material.
function copyKey(texture: Texture): string {
    const isDataTexture = (texture as Texture & { isDataTexture?: boolean }).isDataTexture === true;
    const isNearest = texture.minFilter === NearestFilter && texture.magFilter === NearestFilter;
    return `${texture.type}:${isDataTexture}:${isNearest}`;
}

function getCopyQuad(texture: Texture): CopyQuad {
    const key = copyKey(texture);
    let copy = copyQuads.get(key);
    if (!copy) {
        const source = textureNode(new Texture());
        const material = new NodeMaterial();
        material.fragmentNode = source;
        material.blending = NoBlending;
        material.depthTest = false;
        material.depthWrite = false;
        copy = { quad: new QuadMesh(material), source };
        copyQuads.set(key, copy);
    }
    return copy;
}

function canFilterFloat32(renderer: WebGPURenderer): boolean {
    // @types/three declares hasFeature as returning void.
    return (renderer.hasFeature as (name: string) => boolean)('float32-filterable');
}

/**
 * Makes the WebGPU backend derive the binding sample type of an array render
 * target texture from its data type, as it does for data textures: without
 * the `float32-filterable` feature, 32-bit float arrays are then bound as
 * `unfilterable-float` (otherwise `float`, which R32Float/RGBA32Float textures
 * do not support), and integer arrays as `sint`/`uint`. three only reads this
 * flag there (WebGPUBindingUtils); everywhere else it is handled like
 * `isArrayTexture`, which array targets set anyway.
 *
 * @param texture - The texture of an array render target.
 */
export function bindByDataType(texture: Texture): void {
    texture.isArrayTexture = true;
    (texture as Texture & { isDataArrayTexture?: boolean }).isDataArrayTexture = true;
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
 * @param options - Composition options.
 * @returns The array render target, owned by the caller, or null.
 */
export function composeTextureArray(
    width: number,
    height: number,
    count: number,
    tiles: TextureSet[],
    max: number,
    renderer: WebGPURenderer,
    options: ComposeOptions = {},
): RenderTarget | null {
    if (count === 0) { return null; }

    const renderTarget = new RenderTarget(width, height, { depth: count, depthBuffer: false });
    const arrayTexture = renderTarget.texture;
    bindByDataType(arrayTexture);
    // WebGLBackend attaches a layer with framebufferTextureLayer only for 3D
    // or multi-layer targets; a single-layer array would otherwise be attached
    // as TEXTURE_2D. The flag must not be set on WebGPU, where it selects a 3d
    // attachment view.
    if (count === 1 && (renderer.backend as { isWebGLBackend?: boolean }).isWebGLBackend === true) {
        (renderTarget as RenderTarget & { isRenderTarget3D?: boolean }).isRenderTarget3D = true;
    }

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
                arrayTexture.type = options.filterable === true
                    && texture.type === FloatType
                    && !canFilterFloat32(renderer)
                    ? HalfFloatType : texture.type;
                arrayTexture.anisotropy = texture.anisotropy;
                arrayTexture.premultiplyAlpha = texture.premultiplyAlpha;
                configured = true;
            }

            const { quad, source } = getCopyQuad(texture);
            source.value = texture;
            renderer.setRenderTarget(renderTarget, layer);
            quad.render(renderer);
        }
    }

    renderer.setRenderTarget(previousRenderTarget, previousLayer, previousMipmapLevel);
    renderer.xr.enabled = wasXREnabled;

    return renderTarget;
}
