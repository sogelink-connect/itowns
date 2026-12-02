import * as THREE from 'three';
import { PointsNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';
import {
    Discard, Fn, cameraFar, cameraNear, cameraProjectionMatrix, depth, materialColor,
    materialPointSize, max, positionGeometry, positionView, uniform, varying, vec3, vec4,
    viewZToLogarithmicDepth, viewportSize,
} from 'three/tsl';
import { arrayTextureNode } from 'Renderer/Nodes/common/MaterialArrayTextureNode';
import { pointPosition } from 'Renderer/Nodes/points/attributes';
import { pointColorNode } from 'Renderer/Nodes/points/color';
import { pointRadiusNode, pointSizeNode } from 'Renderer/Nodes/points/size';
import { circleDiscard, splatWeight } from 'Renderer/Nodes/points/shape';
import { createContext2D } from 'Utils/CanvasUtils';
import Gradients from 'Utils/Gradients';

export const PNTS_MODE = {
    COLOR: 0,
    INTENSITY: 1,
    CLASSIFICATION: 2,
    ELEVATION: 3,
    RETURN_NUMBER: 4,
    RETURN_TYPE: 5,
    RETURN_COUNT: 6,
    POINT_SOURCE_ID: 7,
    SCAN_ANGLE: 8,
    NORMAL: 9,
};

export const PNTS_SHAPE = {
    CIRCLE: 0,
    SQUARE: 1,
};

export const PNTS_SIZE_MODE = {
    VALUE: 0,
    ATTENUATED: 1,
    ADAPTIVE: 2,
};

export const SPRITE_POINT_BUDGET_RATIO = 0.6;

const UNIFORMS = [
    'scale', 'minAttenuatedSize', 'maxAttenuatedSize', 'intensityRange', 'elevationRange',
    'angleRange', 'gamma', 'ambientBoost', 'octreeSpacing', 'octreeSize', 'nodeDepth',
    'nodeStartOffset', 'nodeBBoxMin',
];
const VARIANTS = ['mode', 'shape', 'sizeMode', 'picking'];
const TEXTURES = [
    'classificationTexture', 'discreteTexture', 'visibilityTexture', 'gradientTexture', 'visibleNodes',
];

const white = new THREE.Color(1.0,  1.0,  1.0);

function inflateDepth(mvPosition, radius) {
    const w = mvPosition.z.negate();
    return mvPosition.mul(w.add(radius.mul(2)).div(w));
}

/**
 * Every lidar point can have a classification assigned to it that defines
 * the type of object that has reflected the laser pulse. Lidar points can be
 * classified into a number of categories including bare earth or ground,
 * top of canopy, and water. The different classes are defined using numeric
 * integer codes in the files.
 *
 * @typedef {object} Classification
 * @property {boolean} visible - category visibility,
 * @property {string} name - category name,
 * @property {THREE.Color} color - category color,
 * @property {number} opacity - category opacity,
 */

export const ClassificationScheme = {
    DEFAULT: {
        0: { visible: true, name: 'never classified', color: new THREE.Color(0.5,  0.5,  0.5), opacity: 1.0 },
        1: { visible: true, name: 'unclassified', color: new THREE.Color(0.5,  0.5,  0.5), opacity: 1.0 },
        2: { visible: true, name: 'ground', color: new THREE.Color(0.63, 0.32, 0.18), opacity: 1.0 },
        3: { visible: true, name: 'low vegetation', color: new THREE.Color(0.0,  1.0,  0.0), opacity: 1.0 },
        4: { visible: true, name: 'medium vegetation', color: new THREE.Color(0.0,  0.8,  0.0), opacity: 1.0 },
        5: { visible: true, name: 'high vegetation', color: new THREE.Color(0.0,  0.6,  0.0), opacity: 1.0 },
        6: { visible: true, name: 'building', color: new THREE.Color(1.0,  0.66, 0.0), opacity: 1.0 },
        7: { visible: true, name: 'low point(noise)', color: new THREE.Color(1.0,  0.0,  1.0), opacity: 1.0 },
        8: { visible: true, name: 'key-point', color: new THREE.Color(1.0,  0.0,  0.0), opacity: 1.0 },
        9: { visible: true, name: 'water', color: new THREE.Color(0.0,  0.0,  1.0), opacity: 1.0 },
        10: { visible: true, name: 'rail', color: new THREE.Color(0.8,  0.8,  1.0), opacity: 1.0 },
        11: { visible: true, name: 'road Surface', color: new THREE.Color(0.4,  0.4,  0.7), opacity: 1.0 },
        12: { visible: true, name: 'overlap', color: new THREE.Color(1.0,  1.0,  0.0), opacity: 1.0 },
        DEFAULT: { visible: true, name: 'default', color: new THREE.Color(0.3, 0.6, 0.6), opacity: 1.0 },
    },
};

const DiscreteScheme = {
    DEFAULT: {
        0: { visible: true, name: '0', color: new THREE.Color('rgb(67, 99, 216)'), opacity: 1.0 },
        1: { visible: true, name: '1', color: new THREE.Color('rgb(60, 180, 75);'), opacity: 1.0 },
        2: { visible: true, name: '2', color: new THREE.Color('rgb(255, 255, 25)'), opacity: 1.0 },
        3: { visible: true, name: '3', color: new THREE.Color('rgb(145, 30, 180)'), opacity: 1.0 },
        4: { visible: true, name: '4', color: new THREE.Color('rgb(245, 130, 49)'), opacity: 1.0 },
        5: { visible: true, name: '5', color: new THREE.Color('rgb(230, 25, 75)'), opacity: 1.0 },
        6: { visible: true, name: '6', color: new THREE.Color('rgb(66, 212, 244)'), opacity: 1.0 },
        7: { visible: true, name: '7', color: new THREE.Color('rgb(240, 50, 230)'), opacity: 1.0 },
        DEFAULT: { visible: true, name: 'default', color: white, opacity: 1.0 },
    },
};

// Taken from Potree. Copyright (c) 2011-2020, Markus Schütz All rights reserved.
// https://github.com/potree/potree/blob/develop/src/materials/PointCloudMaterial.js
function generateGradientTexture(gradient) {
    const size = 64;

    // create canvas
    const context = createContext2D(size, size);

    // draw gradient
    context.rect(0, 0, size, size);
    const ctxGradient = context.createLinearGradient(0, 0, size, size);

    for (let i = 0; i < gradient.length; i++) {
        const step = gradient[i];

        ctxGradient.addColorStop(step[0], `#${step[1].getHexString()}`);
    }

    context.fillStyle = ctxGradient;
    context.fill();

    const texture = new THREE.CanvasTexture(context.canvas);
    texture.needsUpdate = true;

    texture.minFilter = THREE.LinearFilter;

    return texture;
}

function recomputeTexture(scheme, texture, nbClass) {
    const data = texture.image.data;
    const width = texture.image.width;
    if (!nbClass) { nbClass = Object.keys(scheme).length; }

    texture.userData.transparent = false;
    for (let i = 0; i < width; i++) {
        let color;
        let opacity;

        if (scheme[i]) {
            color = scheme[i].color;
            opacity = scheme[i].opacity;
        } else if (scheme[i % nbClass]) {
            color = scheme[i % nbClass].color;
            opacity = scheme[i % nbClass].opacity;
        } else if (scheme.DEFAULT) {
            color = scheme.DEFAULT.color;
            opacity = scheme.DEFAULT.opacity;
        } else {
            color = white;
            opacity = 1.0;
        }

        const j = 4 * i;
        data[j + 0] = parseInt(255 * color.r, 10);
        data[j + 1] = parseInt(255 * color.g, 10);
        data[j + 2] = parseInt(255 * color.b, 10);
        data[j + 3] = parseInt(255 * opacity, 10);

        if (opacity < 1.0) {
            texture.userData.transparent = true;
        }
    }
    texture.needsUpdate = true;
}

function defineUniformProperty(material, name, value) {
    material.uniforms[name] = UNIFORMS.includes(name) ? uniform(value) : { value };
    Object.defineProperty(material, name, {
        get() { return this.uniforms[name].value; },
        set(v) { this.uniforms[name].value = v; },
    });
}

function createLUT(width, format, itemSize) {
    const texture = new THREE.DataTexture(new Uint8Array(width * itemSize), width, 1, format);
    texture.needsUpdate = true;
    texture.magFilter = THREE.NearestFilter;
    return texture;
}

class PointsMaterial extends PointsNodeMaterial {
    /** @type {'none' | 'depth' | 'weighted'} */
    hqPass = 'none';

    /**
     * @class      PointsMaterial
     * @param      {object}  [options={}]  The options
     * @param      {number}  [options.size=1] point size
     * @param      {number}  [options.mode=PNTS_MODE.COLOR]  display mode.
     * @param      {number}  [options.shape=PNTS_SHAPE.CIRCLE]  rendered points shape.
     * @param      {THREE.Vector4}  [options.overlayColor=new THREE.Vector4(0, 0, 0, 0)]  overlay color.
     * @param      {Scheme}  [options.classificationScheme]  LUT for point classification colorization.
     * @param      {Scheme}  [options.discreteScheme]  LUT for other discret point values colorization.
     * @param      {string}  [options.gradient]  Descrition of the gradient to use for continuous point values.
     *                          (Default value will be the 'SPECTRAL' gradient from Utils/Gradients)
     * @param      {number}  [options.sizeMode=PNTS_SIZE_MODE.VALUE]  point cloud size mode. Only 'VALUE' or 'ATTENUATED' or 'ADAPTIVE' are possible.
     * VALUE use constant size, ATTENUATED compute size depending on distance from point to camera and ADAPTIVE computes the point size on a per-point basis rather than on a per-node basis.
     * **Warning:** ADAPTIVE work only if point cloud is an octree
     * @param      {number}  [options.minAttenuatedSize=3]  minimum scale used by 'ATTENUATED' size mode
     * @param      {number}  [options.maxAttenuatedSize=10]  maximum scale used by 'ATTENUATED' size mode
     *
     * @property {object} options - options for the PointsMaterial.
     * @property {THREE.Vector2}  [options.intensityRange=new THREE.Vector2(1, 65536)]  intensity range (default value will be [1, 65536] if not defined at Layer level).
     * @property {THREE.Vector2}  [options.elevationRange=new THREE.Vector2(0, 1000)]  elevation range (default value will be [0, 1000] if not defined at Layer level).
     * @property {THREE.Vector2}  [options.angleRange=new THREE.Vector2(-90, 90)]  scan angle range (default value will be [-90, 90] if not defined at Layer level).
     * @property {Scheme}  classificationScheme - Color scheme for point classification values.
     * @property {Scheme}  discreteScheme - Color scheme for all other discrete values.
     * @property {object}  gradients - Descriptions of all available gradients.
     * @property {object}  gradient - Description of the gradient to use for display.
     * @property {THREE.CanvasTexture}  gradientTexture - The texture generate from the choosen gradient.
     *
     * @example
     * // change color category classification
     * const pointMaterial = new PointsMaterial();
     * pointMaterial.classification[3].color.setStyle('red');
     * pointMaterial.recomputeClassification();
     */
    constructor(options = {}) {
        const gradients = {
            ...options.gradient,
            ...Gradients,
        };
        options.gradient = Object.values(gradients)[0];

        const {
            intensityRange = new THREE.Vector2(1, 65536),
            elevationRange = new THREE.Vector2(0, 1000),
            angleRange = new THREE.Vector2(-90, 90),
            classificationScheme = ClassificationScheme.DEFAULT,
            discreteScheme = DiscreteScheme.DEFAULT,
            size = 1,
            mode = PNTS_MODE.COLOR,
            shape = PNTS_SHAPE.CIRCLE,
            sizeMode = PNTS_SIZE_MODE.ATTENUATED,
            minAttenuatedSize = 3,
            maxAttenuatedSize = 10,
            gradient,
            gamma = 1.0,
            scale = 0.05 * 0.5 / Math.tan(1.0 / 2.0),
            ambientBoost = 0.0,
            ...materialOptions
        } = options;

        super();
        if (__DEBUG__) { this.name = 'PointsMaterial'; }

        this.isItownsPointsMaterial = true;
        this.uniforms = {};

        defineUniformProperty(this, 'mode', mode);
        defineUniformProperty(this, 'shape', shape);
        defineUniformProperty(this, 'sizeMode', sizeMode);
        defineUniformProperty(this, 'picking', false);
        defineUniformProperty(this, 'intensityRange', intensityRange);
        defineUniformProperty(this, 'elevationRange', elevationRange);
        defineUniformProperty(this, 'angleRange', angleRange);
        defineUniformProperty(this, 'scale', scale);
        defineUniformProperty(this, 'minAttenuatedSize', minAttenuatedSize);
        defineUniformProperty(this, 'maxAttenuatedSize', maxAttenuatedSize);
        defineUniformProperty(this, 'gamma', gamma);
        defineUniformProperty(this, 'ambientBoost', ambientBoost);

        // Adaptive point size uniforms
        defineUniformProperty(this, 'octreeSpacing', 1.0);
        defineUniformProperty(this, 'octreeSize', new THREE.Vector3());
        defineUniformProperty(this, 'nodeDepth', 0.0);
        defineUniformProperty(this, 'nodeStartOffset', 0.0);
        defineUniformProperty(this, 'nodeBBoxMin', new THREE.Vector3());

        this.size = size;
        this.fog = true;
        this.transparent = true;
        this.setValues(materialOptions);

        this.gradients = gradients;
        this.classificationTexture = createLUT(256, THREE.RGBAFormat, 4);
        this.discreteTexture = createLUT(256, THREE.RGBAFormat, 4);
        this.visibilityTexture = createLUT(256, THREE.RedFormat, 1);
        this.visibleNodes = createLUT(2048, THREE.RGBAFormat, 4);

        // Classification and other discrete values scheme
        this.classificationScheme = classificationScheme;
        this.discreteScheme = discreteScheme;

        // Update classification and discrete Texture
        this.recomputeClassification();
        this.recomputeDiscreteTexture();
        this.recomputeVisibilityTexture();

        // Gradient texture for continuous values
        this.gradient = gradient;

        const refs = {
            intensityRange: this.uniforms.intensityRange,
            elevationRange: this.uniforms.elevationRange,
            angleRange: this.uniforms.angleRange,
            scale: this.uniforms.scale,
            minAttenuatedSize: this.uniforms.minAttenuatedSize,
            maxAttenuatedSize: this.uniforms.maxAttenuatedSize,
            octreeSpacing: this.uniforms.octreeSpacing,
            nodeDepth: this.uniforms.nodeDepth,
            nodeStartOffset: this.uniforms.nodeStartOffset,
            octreeSize: this.uniforms.octreeSize,
            nodeBBoxMin: this.uniforms.nodeBBoxMin,
            size: materialPointSize,
        };
        for (const name of TEXTURES) {
            refs[name] = arrayTextureNode(name, this[name]);
        }
        this._refs = refs;
        this._variantKey = undefined;
        this._variantFields = undefined;
        this._graphs = new Map();
        this._beforePicking = undefined;
        this.syncVariant();
    }

    /**
     * @returns {string} The key of the node graph matching the current
     * mode, shape, size mode and picking state.
     */
    variantKey() {
        return `${this.mode}/${this.shape}/${this.sizeMode}/${this.picking}/${this.hqPass}`;
    }

    /**
     * Rebuilds the node graph if the mode, shape, size mode or picking state
     * changed since the last build.
     */
    syncVariant() {
        const { mode, shape, sizeMode, picking, hqPass } = this;
        const fields = this._variantFields;
        if (fields && fields[0] === mode && fields[1] === shape && fields[2] === sizeMode
            && fields[3] === picking && fields[4] === hqPass) {
            return;
        }
        this._variantFields = [mode, shape, sizeMode, picking, hqPass];

        const key = this.variantKey();
        this._variantKey = key;

        let graph = this._graphs.get(key);
        if (graph === undefined) {
            graph = this.buildGraph();
            this._graphs.set(key, graph);
        }
        this.positionNode = pointPosition;
        this.sizeNode = graph.sizeNode;
        this.colorNode = graph.colorNode;
        this.fragmentNode = graph.fragmentNode;
        this.needsUpdate = true;
    }

    /**
     * Builds the nodes of the current variant. They are reused whenever the
     * variant comes back, so that the program cache key stays the same.
     * @returns {{ sizeNode: object, colorNode: object | null, fragmentNode: object | null }}
     * The size, color and fragment nodes.
     */
    buildGraph() {
        const refs = this._refs;
        const { mode, shape, sizeMode, picking, hqPass } = this;
        const discardShape = (builder) => {
            if (shape === PNTS_SHAPE.CIRCLE && builder.geometry.hasAttribute('instancePosition')) {
                circleDiscard();
            }
        };

        const sizeNode = pointSizeNode(sizeMode, refs);
        if (picking) {
            return {
                sizeNode,
                colorNode: null,
                fragmentNode: Fn((builder) => {
                    discardShape(builder);
                    return pointColorNode(mode, true, refs);
                })(),
            };
        }
        const color = pointColorNode(mode, false, refs);
        const base = vec4(materialColor);
        const combinedColor = () => vec4(
            max(base.rgb.mul(color.rgb), vec3(this.uniforms.ambientBoost)),
            base.a.mul(color.a),
        );

        if (hqPass === 'none') {
            return {
                sizeNode,
                colorNode: Fn((builder) => {
                    discardShape(builder);
                    return combinedColor();
                })(),
                fragmentNode: null,
            };
        }
        return {
            sizeNode,
            colorNode: null,
            fragmentNode: Fn((builder) => {
                discardShape(builder);
                const finalColor = combinedColor().toVar();
                Discard(finalColor.a.lessThanEqual(0));
                if (hqPass === 'weighted') {
                    const weight = splatWeight();
                    return vec4(finalColor.rgb.mul(weight), weight);
                }
                return finalColor;
            })(),
        };
    }

    customProgramCacheKey() {
        return super.customProgramCacheKey() + this.variantKey();
    }

    /**
     * Clip-space position of `PointsNodeMaterial`, inflated by `2 ·
     * pointRadiusNode` along the view ray for the `'depth'` HQ splats
     * pre-pass, before the sprite offset is applied. The inflation is
     * applied to the projection only, not to `positionView` (shared with
     * `pointSizeNode`), so the point/sprite size stays based on the
     * original, uninflated view-space position, matching the GLSL where
     * `gl_PointSize` is computed before the `HQ_DEPTH_PASS` block.
     * @param {NodeBuilder} builder - The node builder.
     * @returns {Node} The position in clip space.
     */
    setupModelViewProjection(builder) {
        if (this.hqPass !== 'depth') {
            return super.setupModelViewProjection(builder);
        }
        const mvPosition = PointsNodeMaterial.prototype.setupPositionView.call(this);
        return cameraProjectionMatrix.mul(inflateDepth(mvPosition, this.hqRadiusNode()));
    }

    /**
     * Varying world-space point radius used by the `'depth'` HQ splats
     * pre-pass, computed in the vertex stage and shared between the
     * projection and the logarithmic depth.
     * @returns {Node} The point radius (float).
     */
    hqRadiusNode() {
        if (this._hqRadius?.sizeMode !== this.sizeMode) {
            this._hqRadius = {
                sizeMode: this.sizeMode,
                node: varying(pointRadiusNode(this.sizeMode, this._refs), 'v_hqRadius'),
            };
        }
        return this._hqRadius.node;
    }

    /**
     * Depth of `NodeMaterial`. With a logarithmic depth buffer and a
     * perspective camera, three derives the fragment depth from the
     * uninflated `positionView`, so the `'depth'` HQ splats pre-pass
     * recomputes it from the same inflated view-space position as
     * {@link PointsMaterial#setupModelViewProjection}.
     * @param {NodeBuilder} builder - The node builder.
     */
    setupDepth(builder) {
        const { renderer, camera } = builder;
        const mrt = renderer.getMRT();
        if (this.hqPass !== 'depth' || this.depthNode !== null || (mrt && mrt.has('depth'))
            || renderer.logarithmicDepthBuffer !== true || !camera.isPerspectiveCamera) {
            super.setupDepth(builder);
            return;
        }
        const viewZ = inflateDepth(positionView, this.hqRadiusNode()).z;
        depth.assign(viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar)).toStack();
    }

    /**
     * Sprite vertex stage of `PointsNodeMaterial`, sized by `sizeNode` in
     * physical pixels.
     * @param {NodeBuilder} builder - The node builder.
     * @returns {Node} The position in clip space.
     */
    setupVertexSprite(builder) {
        let mvp = SpriteNodeMaterial.prototype.setupVertex.call(this, builder);
        if (builder.material.isNodeMaterial !== true) {
            return mvp;
        }
        const offset = positionGeometry.xy.mul(this.sizeNode)
            .div(viewportSize.div(2))
            .mul(mvp.w);
        mvp = mvp.add(vec4(offset, 0, 0));
        return mvp;
    }

    /**
     * Vertex colors are already part of the `COLOR` mode of `colorNode`.
     * @param {NodeBuilder} builder - The node builder.
     */
    setupDiffuseColor(builder) {
        const vertexColors = this.vertexColors;
        this.vertexColors = false;
        super.setupDiffuseColor(builder);
        this.vertexColors = vertexColors;
    }

    /**
     * Whether the points are rendered as sprites, that is bigger than one
     * pixel or textured.
     * @returns {boolean}
     */
    get usesSprites() {
        if (this.map || this.alphaMap || this.size > 1) { return true; }
        if (this.sizeMode === PNTS_SIZE_MODE.VALUE) { return false; }
        if (this.sizeMode === PNTS_SIZE_MODE.ATTENUATED) { return this.maxAttenuatedSize > 1; }
        return true;
    }

    /**
     * @param {number} budget - The point budget of the layer.
     * @returns {number} The budget lowered when points are rendered as sprites.
     */
    effectivePointBudget(budget) {
        return this.usesSprites ? Math.round(budget * SPRITE_POINT_BUDGET_RATIO) : budget;
    }

    /**
     * Copy the parameters from the passed material into this material.
     * @override
     * @param {THREE.PointsMaterial} source
     * @returns {this}
     */
    copy(source) {
        if (source.isNodeMaterial) {
            super.copy(source);
        } else {
            THREE.Material.prototype.copy.call(this, source);
        }

        // Parameters of THREE.PointsMaterial
        this.color.copy(source.color);
        this.map = source.map;
        this.alphaMap = source.alphaMap;
        this.size = source.size;
        this.sizeAttenuation = source.sizeAttenuation;
        this.fog = source.fog;

        if (source.isItownsPointsMaterial) {
            for (const name of [...UNIFORMS, ...VARIANTS]) {
                const value = source.uniforms[name].value;
                this.uniforms[name].value = value?.clone ? value.clone() : value;
            }
            for (const name of TEXTURES) {
                this[name] = source[name];
            }
            this.gradients = source.gradients;
            this.classificationScheme = source.classificationScheme;
            this.discreteScheme = source.discreteScheme;
            this.hqPass = source.hqPass;
        }

        this._variantKey = undefined;
        this._variantFields = undefined;
        this.syncVariant();
        return this;
    }

    /** @returns {boolean} */
    get sizeAttenuation() {
        return this.sizeMode !== PNTS_SIZE_MODE.VALUE;
    }

    /** @param {boolean} value */
    set sizeAttenuation(value) {
        this.sizeMode = value ?
            PNTS_SIZE_MODE.ATTENUATED :
            PNTS_SIZE_MODE.VALUE;
    }

    recomputeClassification() {
        recomputeTexture(this.classificationScheme, this.classificationTexture, 256);
        this.dispatchEvent({
            type: 'material_property_changed',
            target: this.uniforms,
        });
    }

    recomputeDiscreteTexture() {
        recomputeTexture(this.discreteScheme, this.discreteTexture);
        this.dispatchEvent({
            type: 'material_property_changed',
            target: this.uniforms,
        });
    }

    recomputeVisibilityTexture() {
        const texture = this.visibilityTexture;
        const scheme = this.classificationScheme;

        const data = texture.image.data;
        const width = texture.image.width;

        texture.userData.transparent = false;
        for (let i = 0; i < width; i++) {
            let visible;

            if (scheme[i]) {
                visible  = scheme[i].visible;
            } else if (scheme.DEFAULT) {
                visible  = scheme.DEFAULT.visible;
            } else {
                visible = true;
            }

            data[i] = visible ? 255 : 0;

            if (!visible) {
                texture.userData.transparent = true;
            }
        }
        texture.needsUpdate = true;

        this.dispatchEvent({
            type: 'material_property_changed',
            target: this.uniforms,
        });
    }

    /**
     * Switches to (or back from) rendering the picking ids of the points.
     * @param {boolean} picking - Whether to render picking ids.
     */
    enablePicking(picking) {
        if (picking === this.picking) { return; }
        if (picking) {
            this._beforePicking = { blending: this.blending, fog: this.fog };
            this.blending = THREE.NoBlending;
            this.fog = false;
        } else {
            this.blending = this._beforePicking?.blending ?? THREE.NormalBlending;
            this.fog = this._beforePicking?.fog ?? true;
            this._beforePicking = undefined;
        }
        this.picking = picking;
        this.syncVariant();
    }

    set gradient(value) {
        this.gradientTexture = generateGradientTexture(value);
    }
}

export default PointsMaterial;
