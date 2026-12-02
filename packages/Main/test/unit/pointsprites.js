import assert from 'assert';
import * as sinon from 'sinon';
import * as THREE from 'three';
import PointsMaterial, { PNTS_SIZE_MODE } from 'Renderer/PointsMaterial';
import { getSpriteProxy, createPointsRenderObjectFunction } from 'Renderer/PointSprites';

function makePoints(material = new PointsMaterial()) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
    return new THREE.Points(geometry, material);
}

describe('PointSprites', function () {
    it('builds an instanced quad sharing the point arrays', function () {
        const points = makePoints();
        const proxy = getSpriteProxy(points);
        const geometry = proxy.geometry;
        assert.ok(geometry.isInstancedBufferGeometry);
        assert.equal(geometry.instanceCount, 3);
        assert.equal(
            geometry.getAttribute('instancePosition').array,
            points.geometry.getAttribute('position').array,
        );
        assert.ok(geometry.getAttribute('color').isInstancedBufferAttribute);
        assert.equal(geometry.getAttribute('position').count, 4);
        assert.equal(geometry.index.count, 6);
    });

    it('shares the world matrix', function () {
        const points = makePoints();
        assert.equal(getSpriteProxy(points).matrixWorld, points.matrixWorld);
    });

    it('relays onBeforeRender', function () {
        const points = makePoints();
        const calls = [];
        points.onBeforeRender = (...args) => calls.push(args);
        const proxy = getSpriteProxy(points);
        const material = points.material;
        proxy.onBeforeRender({}, {}, {}, proxy.geometry, material, null);
        assert.equal(calls.length, 1);
        assert.equal(calls[0][3], points.geometry);
        assert.equal(calls[0][4], material);
    });

    it('is cached', function () {
        const points = makePoints();
        assert.equal(getSpriteProxy(points), getSpriteProxy(points));
    });

    it('rebuilds when an attribute is added', function () {
        const points = makePoints();
        getSpriteProxy(points);
        points.geometry.setAttribute('intensity', new THREE.BufferAttribute(new Uint16Array(3), 1));
        assert.ok(getSpriteProxy(points).geometry.getAttribute('intensity'));
    });

    it('rebuilds the proxy when an attribute version changes', function () {
        const points = makePoints();
        const proxy = getSpriteProxy(points);
        points.geometry.getAttribute('color').version += 1;
        assert.notEqual(getSpriteProxy(points), proxy);
    });

    it('disposes', function () {
        const points = makePoints();
        const proxy = getSpriteProxy(points);
        let disposed = false;
        proxy.geometry.addEventListener('dispose', () => { disposed = true; });
        points.geometry.dispose();
        assert.ok(disposed);
        assert.notEqual(getSpriteProxy(points), proxy);
    });

    it('keeps the live proxy when the swapped-out geometry is disposed', function () {
        const points = makePoints();
        const oldGeometry = points.geometry;
        const oldProxy = getSpriteProxy(points);
        let oldProxyDisposed = false;
        oldProxy.geometry.addEventListener('dispose', () => { oldProxyDisposed = true; });

        points.geometry = makePoints().geometry;
        const proxy = getSpriteProxy(points);
        assert.notEqual(proxy, oldProxy);
        assert.ok(oldProxyDisposed);

        let proxyDisposed = false;
        proxy.geometry.addEventListener('dispose', () => { proxyDisposed = true; });
        oldGeometry.dispose();
        assert.equal(getSpriteProxy(points), proxy);
        assert.ok(!proxyDisposed);

        points.geometry.dispose();
        assert.ok(proxyDisposed);
        assert.notEqual(getSpriteProxy(points), proxy);
    });

    it('routes sprite materials to the proxy', function () {
        const calls = [];
        const renderer = { renderObject: (...args) => calls.push(args) };
        const render = createPointsRenderObjectFunction(renderer);
        const scene = new THREE.Scene();
        const camera = new THREE.Camera();

        const points = makePoints();
        render(points, scene, camera, points.geometry, points.material, null, null, null, null);
        const proxy = getSpriteProxy(points);
        assert.equal(calls[0][0], proxy);
        assert.equal(calls[0][3], proxy.geometry);
        assert.equal(calls[0][4], points.material);

        points.material.size = 1;
        points.material.sizeMode = PNTS_SIZE_MODE.VALUE;
        render(points, scene, camera, points.geometry, points.material, null, null, null, null);
        assert.equal(calls[1][0], points);
        assert.equal(calls[1][3], points.geometry);

        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
        render(mesh, scene, camera, mesh.geometry, mesh.material, null, null, null, null);
        assert.equal(calls[2][0], mesh);
        assert.equal(calls[2][4], mesh.material);
    });

    it('relays ordinary objects to the previous function', function () {
        const renderer = { renderObject: sinon.fake() };
        const next = sinon.fake();
        const render = createPointsRenderObjectFunction(renderer, next);
        const scene = new THREE.Scene();
        const camera = new THREE.Camera();

        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
        render(mesh, scene, camera, mesh.geometry, mesh.material, null, null, null, null);
        assert.ok(next.calledOnce);
        assert.equal(next.firstCall.args[0], mesh);
        assert.ok(!renderer.renderObject.called);

        const points = makePoints();
        points.material.size = 1;
        points.material.sizeMode = PNTS_SIZE_MODE.VALUE;
        render(points, scene, camera, points.geometry, points.material, null, null, null, null);
        assert.ok(next.calledTwice);
        assert.equal(next.secondCall.args[0], points);
        assert.ok(!renderer.renderObject.called);
    });

    it('sprites go through next with the proxy geometry', function () {
        const renderer = { renderObject: sinon.fake() };
        const next = sinon.fake();
        const render = createPointsRenderObjectFunction(renderer, next);
        const scene = new THREE.Scene();
        const camera = new THREE.Camera();

        const points = makePoints();
        render(points, scene, camera, points.geometry, points.material, null, null, null, null);
        const proxy = getSpriteProxy(points);
        assert.ok(!renderer.renderObject.called);
        assert.ok(next.calledOnce);
        assert.equal(next.firstCall.args[0], proxy);
        assert.equal(next.firstCall.args[3], proxy.geometry);
        assert.equal(next.firstCall.args[4], points.material);
    });
});
