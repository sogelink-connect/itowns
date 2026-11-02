import { NoBlending, RenderTarget, Texture } from 'three';
import { NodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu';
import { texture as textureNode } from 'three/tsl';

interface TextureSet {
    textures: Texture[];
}

let copyQuad: QuadMesh | null = null;
let copySource: ReturnType<typeof textureNode> | null = null;

function getCopyQuad(): { quad: QuadMesh; source: ReturnType<typeof textureNode> } {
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
