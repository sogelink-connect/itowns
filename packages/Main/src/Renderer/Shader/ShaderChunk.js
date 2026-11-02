import * as THREE from 'three';
import precision_qualifier from './Chunk/precision_qualifier.glsl';
import projective_texturing_vertex from './Chunk/projective_texturing_vertex.glsl';
import projective_texturing_pars_vertex from './Chunk/projective_texturing_pars_vertex.glsl';
import projective_texturing_pars_fragment from './Chunk/projective_texturing_pars_fragment.glsl';

const itownsShaderChunk = {
    precision_qualifier,
    projective_texturing_vertex,
    projective_texturing_pars_vertex,
    projective_texturing_pars_fragment,
};

/**
 * The ShaderChunkManager manages the itowns chunks shader.
 * It adds chunks to THREE.ShaderChunk to compile shaders
 *
 * In itowns, if you want access to `ShaderChunkManager` instance :
 *
 * ```js
 * import ShaderChunk from 'Renderer/Shader/ShaderChunk';
 * ```
 * or
 * ```js
 * const ShaderChunk = itowns.ShaderChunk';
 * ```
 *
 * @property {object} target - The target to install the chunks into.
 * @property {string} [path] - A path to add before a chunk name as a prefix.
 *
 */
class ShaderChunkManager {
    /**
     * Constructs a new instance ShaderChunkManager.
     *
     * @class
     *
     * @param {object} target - The target to install the chunks into.
     * @param {string} [path] - A path to add before a chunk name as a prefix.
     *
     */
    constructor(target, path) {
        this.path = path;
        this.target = target;
        this.install();
    }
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

    /**
     * Install chunks in a target, for example THREE.ShaderChunk, with adding an
     * optional path.
     *
     * @param {object} target - The target to install the chunks into.
     * @param {object} chunks - The chunks to install. The key of each chunk will be
     * the name of installation of the chunk in the target (plus an optional path).
     * @param {string} [path] - A path to add before a chunk name as a prefix.
     *
     * @returns {object} The target with installed chunks.
     */
    install(target = this.target, chunks = itownsShaderChunk, path = this.path) {
        Object.keys(chunks).forEach((key) => {
            Object.defineProperty(this, key, {
                get: () => chunks[key],
            });
            target[path + key] = chunks[key];
        });
        return target;
    }
}

const ShaderChunk = new ShaderChunkManager(THREE.ShaderChunk, 'itowns/');

export default ShaderChunk;
