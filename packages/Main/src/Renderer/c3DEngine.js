/**
 * Generated On: 2015-10-5
 * Class: c3DEngine
 * Description: 3DEngine est l'interface avec le framework webGL.
 */

import * as THREE from 'three';
import WEBGL from 'three/addons/capabilities/WebGL.js';
import Capabilities from 'Core/System/Capabilities';
import { unpack1K } from 'Renderer/LayeredMaterial';
import Label2DRenderer from 'Renderer/Label2DRenderer';
import { deprecatedC3DEngineWebGLOptions } from 'Core/Deprecated/Undeprecator';
import { createRenderer } from 'Renderer/RendererFactory';
import { toBottomUpRows } from 'Renderer/PixelReadback';
import { createPointsRenderObjectFunction } from 'Renderer/PointSprites';
import PointCloudRenderer from 'Renderer/PointCloudRenderer';

const depthRGBA = new THREE.Vector4();

/**
 * Owns the THREE.WebGPURenderer of a view. The renderer uses the WebGPU backend
 * when available and falls back to WebGL 2 otherwise.
 *
 * Options (used only when no renderer instance is given):
 * - `antialias` (default `true`), `alpha` (default `true`),
 *   `logarithmicDepthBuffer` (default `true`);
 * - `forceWebGL` (default `false`): use the WebGL 2 backend even if WebGPU is available.
 *
 * Rendering must wait for {@link c3DEngine#ready}.
 */
class c3DEngine {
    constructor(rendererOrDiv, options = {}) {
        deprecatedC3DEngineWebGLOptions(options);

        // pick sensible default options
        if (options.antialias === undefined) {
            options.antialias = true;
        }
        if (options.alpha === undefined) {
            options.alpha = true;
        }
        if (options.logarithmicDepthBuffer === undefined) {
            options.logarithmicDepthBuffer = true;
        }

        // If rendererOrDiv parameter is a domElement, we use it as support to display data.
        // If it is a renderer, we check the renderer.domElement parameter which can be :
        //    - a domElement, in this case we use this domElement as a support
        //    - a canvas, in this case we use the canvas parent (which should be a domElement) as a support
        let renderer;
        let viewerDiv;
        if (rendererOrDiv.domElement) {
            this._shouldDisposeRenderer = false; // don't dispose renderer if provided by the user
            renderer = rendererOrDiv;
            viewerDiv = renderer.domElement instanceof HTMLDivElement ?
                renderer.domElement : renderer.domElement.parentElement;
        } else {
            this._shouldDisposeRenderer = true;
            viewerDiv = rendererOrDiv;
        }

        this.width = viewerDiv.clientWidth;
        this.height = viewerDiv.clientHeight;

        this.positionBuffer = null;
        this._nextThreejsLayer = 1;

        this.fullSizeRenderTarget = new THREE.RenderTarget(this.width, this.height);
        this.fullSizeRenderTarget.texture.minFilter = THREE.LinearFilter;
        this.fullSizeRenderTarget.texture.magFilter = THREE.NearestFilter;
        this.fullSizeRenderTarget.depthBuffer = true;
        this.fullSizeRenderTarget.depthTexture = new THREE.DepthTexture();
        this.fullSizeRenderTarget.depthTexture.type = THREE.UnsignedShortType;

        /**
         * @type {Function}
         * @param {number} w
         * @param {number} h
         */
        this.onWindowResize = function _(w, h) {
            this.width = w;
            this.height = h;
            this.fullSizeRenderTarget.setSize(this.width, this.height);
            this.renderer.setSize(this.width, this.height);
            this.label2dRenderer.setSize(this.width, this.height);
            this.pointCloudRenderer.setSize(this.width, this.height);
            this.composer?.setSize(this.width, this.height);
        }.bind(this);

        // Create renderer
        try {
            this.label2dRenderer = new Label2DRenderer();
            this.label2dRenderer.setSize(this.width, this.height);
            viewerDiv.appendChild(this.label2dRenderer.domElement);

            this.renderer = renderer || createRenderer({
                antialias: options.antialias,
                alpha: options.alpha,
                logarithmicDepthBuffer: options.logarithmicDepthBuffer,
                forceWebGL: options.forceWebGL,
            });
            if (!this.renderer.isWebGPURenderer) {
                throw new Error('iTowns requires a THREE.WebGPURenderer (import it from "three/webgpu").');
            }
            this._previousRenderObjectFunction = this.renderer.getRenderObjectFunction();
            this._renderObjectFunction = createPointsRenderObjectFunction(
                this.renderer,
                this._previousRenderObjectFunction || undefined,
            );
            this.renderer.setRenderObjectFunction(this._renderObjectFunction);
            this.renderer.domElement.style.position = 'relative';
            this.renderer.domElement.style.zIndex = 0;
            this.renderer.domElement.style.top = 0;
        } catch (ex) {
            if (!WEBGL.isWebGL2Available()) {
                viewerDiv.appendChild(WEBGL.getWebGL2ErrorMessage());
            }
            throw ex;
        }

        // Kept for the sky effects, which still test for a composer.
        this.composer = null;

        this.renderView = function _(view) {
            this.renderer.clear();
            if (!view._camXR && this.pointCloudRenderer.enabled) {
                this.pointCloudRenderer.render(view.scene, view.camera3D, view);
            } else {
                this.renderer.render(view.scene, view._camXR ?? view.camera3D);
            }
            if (view.tileLayer) {
                this.label2dRenderer.render(view.tileLayer.object3d, view.camera3D);
            }
        }.bind(this);

        // Let's allow our canvas to take focus
        // The condition below looks weird, but it's correct: querying tabIndex
        // returns -1 if not set, but we still need to explicitly set it to force
        // the tabindex focus flag to true (see
        // https://www.w3.org/TR/html5/editing.html#specially-focusable)
        if (this.renderer.domElement.tabIndex === -1) {
            this.renderer.domElement.tabIndex = -1;
        }

        this.renderer.setClearColor(0x030508);
        this.renderer.autoClear = false;
        this.renderer.sortObjects = true;
        this.renderer.debug.checkShaderErrors = __DEBUG__;

        if (!renderer) {
            this.renderer.setPixelRatio(viewerDiv.devicePixelRatio);
            this.renderer.setSize(viewerDiv.clientWidth, viewerDiv.clientHeight);
            viewerDiv.appendChild(this.renderer.domElement);
        }

        this.pointCloudRenderer = new PointCloudRenderer(this.renderer, this.width, this.height);

        /** @type {boolean} */
        this.initialized = false;
        /** @type {boolean} */
        this.disposed = false;
        const onInitialized = () => {
            if (this.disposed) {
                return;
            }
            Capabilities.updateCapabilities(this.renderer);
            this.initialized = true;
        };
        if (this.renderer.initialized) {
            onInitialized();
            /** @type {Promise<void>} */
            this.ready = Promise.resolve();
        } else {
            this.ready = this.renderer.init().then(onInitialized, (error) => {
                if (!WEBGL.isWebGL2Available()) {
                    viewerDiv.appendChild(WEBGL.getWebGL2ErrorMessage());
                }
                throw error;
            });
        }
    }

    dispose() {
        this.disposed = true;
        this.label2dRenderer.domElement.parentElement?.removeChild(this.label2dRenderer.domElement);
        this.fullSizeRenderTarget.dispose();
        this.pointCloudRenderer.dispose();
        this.composer?.dispose();
        if (this.renderer.getRenderObjectFunction() === this._renderObjectFunction) {
            this.renderer.setRenderObjectFunction(this._previousRenderObjectFunction);
        }
        if (this._shouldDisposeRenderer) {
            this.renderer.domElement.parentElement?.removeChild(this.renderer.domElement);
            if (this.renderer.initialized) {
                this.renderer.dispose();
            } else {
                // Before init, WebGPURenderer.dispose() frees nothing, and the
                // pending init() would then create a device and start its
                // animation loop: dispose once it has resolved.
                this.ready.then(() => this.renderer.dispose(), () => {});
            }
        }
    }

    getWindowSize() {
        return new THREE.Vector2(this.width, this.height);
    }

    /**
     * @returns {WebGPURenderer} the renderer of this engine
     */
    getRenderer() {
        return this.renderer;
    }

    /**
     * Renders the view and reads a zone of it back from the GPU. The render
     * and the copy are issued when this method is called; only the transfer
     * is awaited, so render modes changed around the call can be restored
     * before awaiting.
     *
     * @param {View} view - The view to render
     * @param {object} [zone] - partial zone to render
     * @param {number} zone.x - x (in view coordinate)
     * @param {number} zone.y - y (in view coordinate)
     * @param {number} zone.width - width of area to render (in pixels)
     * @param {number} zone.height - height of area to render (in pixels)
     * @param {Uint8Array} [zone.buffer] - destination buffer
     * @returns {Promise<Uint8Array>} 4 bytes per pixel. The first pixel in
     * the array is the bottom-left pixel. Pixels of the zone outside the view
     * are zero.
     */
    async renderViewToBuffer(view, zone) {
        if (!zone) {
            zone = {
                x: 0,
                y: 0,
                width: this.width,
                height: this.height,
            };
        }

        zone.x = Math.floor(zone.x);
        zone.y = Math.floor(zone.y);
        zone.width = Math.floor(zone.width);
        zone.height = Math.floor(zone.height);
        zone.buffer = zone.buffer || new Uint8Array(4 * zone.width * zone.height);
        const topDown = this.renderer.backend.isWebGPUBackend === true;

        // WebGPU rejects copies outside the texture: read only the visible part.
        const x = Math.max(zone.x, 0);
        const y = Math.max(zone.y, 0);
        const width = Math.min(zone.x + zone.width, this.width) - x;
        const height = Math.min(zone.y + zone.height, this.height) - y;
        const clipped = width !== zone.width || height !== zone.height;
        if (clipped) {
            zone.buffer.fill(0);
        }
        if (width <= 0 || height <= 0) {
            return zone.buffer;
        }
        const visible = { x, y, width, height };

        this.renderViewToRenderTarget(view, this.fullSizeRenderTarget, visible);

        const raw = await this.renderer.readRenderTargetPixelsAsync(
            this.fullSizeRenderTarget,
            x,
            topDown ? y : this.height - (y + height),
            width,
            height);

        if (!clipped) {
            return toBottomUpRows(raw, width, height, topDown, zone.buffer);
        }
        const rows = toBottomUpRows(raw, width, height, topDown);
        const firstRow = zone.y + zone.height - (y + height);
        for (let row = 0; row < height; row++) {
            zone.buffer.set(
                rows.subarray(row * width * 4, (row + 1) * width * 4),
                ((firstRow + row) * zone.width + x - zone.x) * 4);
        }
        return zone.buffer;
    }

    /**
     * Render view to a THREE.RenderTarget.
     *
     * @param {View} view - The view to render
     * @param {THREE.RenderTarget} [target] - destination render target. Default value: full size render target owned by c3DEngine.
     * @param {object} [zone] - partial zone to render (zone x/y uses view coordinates) Note: target must contain complete zone
     * @returns {THREE.RenderTarget} - the destination render target
     */
    renderViewToRenderTarget(view, target, zone) {
        if (!target) {
            target = this.fullSizeRenderTarget;
        }
        const current = this.renderer.getRenderTarget();

        // Don't use setViewport / setScissor on renderer because they would affect
        // on screen rendering as well. Instead set them on the render target.
        // Example : this.fullSizeRenderTarget.viewport.set(0, 0, target.width, target.height);
        if (zone) {
            this.fullSizeRenderTarget.scissor.set(
                zone.x,
                target.height - (zone.y + zone.height),
                zone.width,
                zone.height);
            this.fullSizeRenderTarget.scissorTest = true;
        }

        this.renderer.setRenderTarget(target);
        this.renderer.clear(true, true, false);
        this.renderer.render(view.scene, view.camera.camera3D);
        this.renderer.setRenderTarget(current);

        this.fullSizeRenderTarget.scissorTest = false;
        return target;
    }

    depthBufferRGBAValueToOrthoZ(depthBufferRGBA, camera) {
        depthRGBA.fromArray(depthBufferRGBA).divideScalar(255.0);
        const depth = unpack1K(depthRGBA);

        if (this.renderer.logarithmicDepthBuffer && camera.isPerspectiveCamera) {
            // Inverse of three's viewZToLogarithmicDepth: depth = log2(-viewZ / near) / log2(far / near)
            const near = Math.max(camera.near, 1e-6);
            return near * (camera.far / near) ** depth;
        }
        return camera.coordinateSystem === THREE.WebGPUCoordinateSystem ? depth : depth * 2.0 - 1.0;
    }
}

export default c3DEngine;
