import assert from 'assert';
import * as THREE from 'three';
import { AttributeNode } from 'three/webgpu';
import { float, getCurrentStack, positionGeometry, setCurrentStack, stack, texture, uniform } from 'three/tsl';
import { optionalAttribute, pointPosition } from 'Renderer/Nodes/points/attributes';
import { pointColorNode } from 'Renderer/Nodes/points/color';
import { pointRadiusNode, pointSizeNode } from 'Renderer/Nodes/points/size';
import { circleDiscard } from 'Renderer/Nodes/points/shape';
import { PNTS_MODE, PNTS_SIZE_MODE } from 'Renderer/PointsMaterial';

function buildFn(node, geometry) {
    const builder = {
        geometry,
        shaderStage: 'vertex',
        getNodeProperties: () => ({}),
        getClosestSubBuild: () => '',
    };
    const fnCall = node.isVarNode ? node.node : node;
    return fnCall.call(builder);
}

function graphContains(root, target) {
    return graphSome(root, node => node === target || node.referenceNode === target);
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
        classificationTexture: texture(new THREE.Texture()),
        discreteTexture: texture(new THREE.Texture()),
        visibilityTexture: texture(new THREE.Texture()),
        gradientTexture: texture(new THREE.Texture()),
        visibleNodes: texture(new THREE.Texture()),
        intensityRange: uniform(new THREE.Vector2()),
        elevationRange: uniform(new THREE.Vector2()),
        angleRange: uniform(new THREE.Vector2()),
        scale: uniform(1),
        minAttenuatedSize: uniform(1),
        maxAttenuatedSize: uniform(1),
        octreeSpacing: uniform(1),
        nodeDepth: uniform(0),
        nodeStartOffset: uniform(0),
        octreeSize: uniform(new THREE.Vector3()),
        nodeBBoxMin: uniform(new THREE.Vector3()),
        size: uniform(1),
    };
}

function geometryWith(...names) {
    const geometry = new THREE.BufferGeometry();
    for (const name of names) {
        geometry.setAttribute(name, new THREE.BufferAttribute(new Uint8Array(3), 1));
    }
    return geometry;
}

describe('Points TSL nodes', function () {
    const refs = makeRefs();

    it('optionalAttribute falls back when the geometry lacks the attribute', function () {
        const fallback = float(7);
        const node = optionalAttribute('classification', 'float', fallback);
        assert.equal(buildFn(node, geometryWith('position')), fallback);
    });

    it('optionalAttribute reads the attribute when present', function () {
        const node = optionalAttribute('classification', 'float', float(0));
        const built = buildFn(node, geometryWith('position', 'classification'));
        assert.equal(built instanceof AttributeNode, true);
        assert.equal(built.getAttributeName(), 'classification');
        assert.equal(built.nodeType, 'float');
    });

    it('pointPosition uses instancePosition on sprite geometries', function () {
        const sprite = buildFn(pointPosition, geometryWith('position', 'uv', 'instancePosition'));
        assert.equal(sprite instanceof AttributeNode, true);
        assert.equal(sprite.getAttributeName(), 'instancePosition');
        assert.equal(sprite.nodeType, 'vec3');
        assert.equal(buildFn(pointPosition, geometryWith('position')), positionGeometry);
    });

    it('pointColorNode returns a vec4 node for every mode', function () {
        for (const mode of Object.values(PNTS_MODE)) {
            for (const picking of [false, true]) {
                const node = pointColorNode(mode, picking, refs);
                assert.equal(node.isNode, true, `${mode} ${picking}`);
            }
        }
    });

    it('pointColorNode only builds the branch of the chosen mode', function () {
        const classification = pointColorNode(PNTS_MODE.CLASSIFICATION, false, refs);
        assert.ok(graphContains(classification, refs.classificationTexture));
        assert.ok(!graphContains(classification, refs.discreteTexture));
        assert.ok(!graphContains(classification, refs.gradientTexture));

        const intensity = pointColorNode(PNTS_MODE.INTENSITY, false, refs);
        assert.ok(graphContains(intensity, refs.gradientTexture));
        assert.ok(graphContains(intensity, refs.intensityRange));
        assert.ok(!graphContains(intensity, refs.elevationRange));

        const returnType = pointColorNode(PNTS_MODE.RETURN_TYPE, false, refs);
        assert.ok(graphContains(returnType, refs.discreteTexture));
        assert.ok(!graphContains(returnType, refs.classificationTexture));
    });

    it('pointColorNode hides classes in color and picking modes', function () {
        assert.ok(graphContains(pointColorNode(PNTS_MODE.COLOR, false, refs), refs.visibilityTexture));
        const picking = pointColorNode(PNTS_MODE.CLASSIFICATION, true, refs);
        assert.ok(graphContains(picking, refs.visibilityTexture));
        assert.ok(!graphContains(picking, refs.classificationTexture));
    });

    it('pointColorNode linearizes colors but not picking ids', function () {
        const isPow = node => node.method === 'pow';
        assert.ok(graphSome(pointColorNode(PNTS_MODE.COLOR, false, refs), isPow));
        assert.ok(!graphSome(pointColorNode(PNTS_MODE.COLOR, true, refs), isPow));
    });

    it('pointSizeNode returns a float node for every size mode', function () {
        for (const sizeMode of Object.values(PNTS_SIZE_MODE)) {
            assert.equal(pointSizeNode(sizeMode, refs).isNode, true, `${sizeMode}`);
        }
    });

    it('pointSizeNode only uses the uniforms of the chosen size mode', function () {
        const value = pointSizeNode(PNTS_SIZE_MODE.VALUE, refs);
        assert.ok(graphContains(value, refs.size));
        assert.ok(!graphContains(value, refs.scale));

        const attenuated = pointSizeNode(PNTS_SIZE_MODE.ATTENUATED, refs);
        assert.ok(graphContains(attenuated, refs.maxAttenuatedSize));
        assert.ok(!graphContains(attenuated, refs.octreeSpacing));

        const adaptive = pointSizeNode(PNTS_SIZE_MODE.ADAPTIVE, refs);
        assert.ok(graphContains(adaptive, refs.octreeSpacing));
        assert.ok(!graphContains(adaptive, refs.maxAttenuatedSize));
    });

    it('pointRadiusNode returns a constant node outside ADAPTIVE, non-constant in ADAPTIVE', function () {
        const value = pointRadiusNode(PNTS_SIZE_MODE.VALUE, refs);
        assert.equal(value.isNode, true);
        assert.ok(!graphContains(value, refs.octreeSpacing));

        const attenuated = pointRadiusNode(PNTS_SIZE_MODE.ATTENUATED, refs);
        assert.ok(!graphContains(attenuated, refs.octreeSpacing));

        const adaptive = pointRadiusNode(PNTS_SIZE_MODE.ADAPTIVE, refs);
        assert.equal(adaptive.isNode, true);
        assert.ok(graphContains(adaptive, refs.octreeSpacing));
    });

    it('circleDiscard pushes a uv-based discard on the current stack', function () {
        const previous = getCurrentStack();
        const fragment = stack();
        setCurrentStack(fragment);
        try {
            circleDiscard();
        } finally {
            setCurrentStack(previous);
        }
        assert.ok(graphSome(fragment, node => node.snippet === 'discard'));
        assert.ok(graphSome(fragment, node => node instanceof AttributeNode && node.getAttributeName() === 'uv'));
    });
});
