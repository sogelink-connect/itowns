import assert from 'assert';
import * as THREE from 'three';
import { TextureNode } from 'three/webgpu';
import { texture, uniform, vec2 } from 'three/tsl';
import { generateKernel, linearDepth, edlShade, edlComposite } from 'Renderer/Nodes/postprocessing/edl';
import { hqNormalize } from 'Renderer/Nodes/postprocessing/hqSplats';

function graphContainsType(root, Type) {
    return graphSome(root, node => node instanceof Type);
}

function countReferencing(root, target) {
    let count = 0;
    graphSome(root, (node) => {
        if (node.referenceNode === target) { count += 1; }
        return false;
    });
    return count;
}

function graphSome(root, predicate) {
    const visited = new Set();
    const stack = [root];
    while (stack.length) {
        const node = stack.pop();
        if (visited.has(node)) { continue; }
        visited.add(node);
        if (predicate(node)) { return true; }
        stack.push(...node.getChildren());
    }
    return false;
}

function makeRefs() {
    return {
        depth: texture(new THREE.Texture()),
        resolution: uniform(new THREE.Vector2(1, 1)),
        cameraNear: uniform(0.1),
        cameraFar: uniform(1000),
        perspective: uniform(1),
        kernelRadius: uniform(1.5),
        strength: uniform(0.7),
    };
}

describe('Postprocessing TSL nodes', function () {
    it('generateKernel produces evenly distributed directions', function () {
        const kernel = generateKernel(8);
        assert.equal(kernel.length, 16);
        assert.equal(kernel[0], 1);
        assert.equal(kernel[1], 0);
        assert.ok(Math.abs(kernel[4]) < 1e-6);
        assert.ok(Math.abs(kernel[5] - 1) < 1e-6);
    });

    it('linearDepth chooses the branch according to the perspective flag', function () {
        const refs = makeRefs();
        const node = linearDepth(refs.depth, vec2(0.5, 0.5), refs);
        assert.equal(node.isNode, true);
        assert.ok(node.condNode !== undefined);
        assert.ok(node.ifNode !== undefined && node.ifNode !== null);
        assert.ok(node.elseNode !== undefined && node.elseNode !== null);
    });

    it('edlShade samples the depth texture kernelSize + 1 times', function () {
        const refs = makeRefs();
        const kernel = generateKernel(8);
        const node = edlShade(vec2(0.5, 0.5), kernel, refs);
        assert.equal(node.isNode, true);
        assert.equal(countReferencing(node, refs.depth), 9);
    });

    it('edlComposite returns colorNode and depthNode', function () {
        const refs = {
            ...makeRefs(),
            color: texture(new THREE.Texture()),
            sceneColor: texture(new THREE.Texture()),
            sceneDepth: texture(new THREE.Texture()),
            reversedDepth: uniform(0),
        };
        const kernel = generateKernel(8);
        const { colorNode, depthNode } = edlComposite(refs, kernel);
        assert.equal(colorNode.isNode, true);
        assert.equal(depthNode.isNode, true);
        assert.ok(graphContainsType(colorNode, TextureNode));
    });

    it('hqNormalize returns colorNode and depthNode', function () {
        const refs = {
            ...makeRefs(),
            weighted: texture(new THREE.Texture()),
            sceneColor: texture(new THREE.Texture()),
            edlEnabled: uniform(0),
            reversedDepth: uniform(0),
        };
        const kernel = generateKernel(8);
        const { colorNode, depthNode } = hqNormalize(refs, kernel);
        assert.equal(colorNode.isNode, true);
        assert.equal(depthNode.isNode, true);
        assert.ok(graphContainsType(colorNode, TextureNode));
    });

    it('linearDepth falls back to raw depth in orthographic cameras', function () {
        const refs = makeRefs();
        refs.perspective = uniform(0);
        const node = linearDepth(refs.depth, vec2(0.5, 0.5), refs);
        assert.equal(node.isNode, true);
        assert.ok(node.condNode !== undefined);
    });

    it('edlShade reacts to the edl strength uniform', function () {
        const refs = makeRefs();
        const kernel = generateKernel(8);
        const node = edlShade(vec2(0.5, 0.5), kernel, refs);
        assert.ok(graphSome(node, n => n === refs.strength || n.referenceNode === refs.strength));
    });
});
