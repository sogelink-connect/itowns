import assert from 'assert';
import * as sinon from 'sinon';
import {
    Color,
    CustomBlending,
    NoBlending,
    NormalBlending,
    OneFactor,
    OrthographicCamera,
    PerspectiveCamera,
    SrcAlphaFactor,
    PointsMaterial as TPointsMaterial,
    Texture,
} from 'three';
import { PointsNodeMaterial, StackNode } from 'three/webgpu';
import { positionView, setCurrentStack } from 'three/tsl';
import PointsMaterial, { PNTS_MODE, PNTS_SHAPE, PNTS_SIZE_MODE } from 'Renderer/PointsMaterial';
import { createHQSplatMaterials } from 'Renderer/Postprocessing/HQSplatsMaterials';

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

function assertPointsMaterialEqual(m1, m2) {
    assert.deepEqual(m1.color, m2.color);
    assert.equal(m1.fog, m2.fog);
    assert.equal(m1.map, m2.map);
    assert.equal(m1.size, m2.size);
    assert.equal(m1.sizeAttenuation, m2.sizeAttenuation);
}

describe('PointsMaterial', function () {
    describe('.constructor()', function () {
        it('should default like a THREE.PointsMaterial', function () {
            assertPointsMaterialEqual(
                new TPointsMaterial(),
                new PointsMaterial(),
            );
        });
    });

    describe('#copy()', function () {
        it('should copy a THREE.PointsMaterial', function () {
            const material = new TPointsMaterial();

            // THREE.Material properties
            material.vertexColors = true;
            material.transparent = true;
            material.depthWrite = false;

            // THREE.PointsMaterial properties
            material.color = new Color(0, 0, 1);
            material.fog = false;
            material.map = new Texture();
            material.size = 10;
            material.sizeAttenuation = false;

            const copiedMaterial = new PointsMaterial().copy(material);
            assertPointsMaterialEqual(copiedMaterial, material);
            assert.equal(copiedMaterial.vertexColors, material.vertexColors);
            assert.equal(copiedMaterial.transparent, material.transparent);
            assert.equal(copiedMaterial.depthWrite, material.depthWrite);
        });

        it('copie hqPass', function () {
            const material = new PointsMaterial();
            material.hqPass = 'weighted';

            const copiedMaterial = new PointsMaterial().copy(material);
            assert.equal(copiedMaterial.hqPass, 'weighted');
        });
    });

    describe('#sizeAttenuation', function () {
        it('should sync with sizeMode', function () {
            const material = new PointsMaterial();

            material.sizeAttenuation = false;
            assert.equal(material.sizeMode, PNTS_SIZE_MODE.VALUE);

            material.sizeMode = PNTS_SIZE_MODE.ATTENUATED;
            assert.equal(material.sizeAttenuation, true);
        });
    });

    describe('#recomputeClassification', function () {
        const material = new PointsMaterial();
        const { classificationTexture } = material;

        it('should recompute the opaque classification texture', function () {
            const scheme = {
                0: { visible: true, color: new Color(0.5, 0.25, 0.125), opacity: 1 },
            };
            material.classificationScheme = scheme;

            material.recomputeClassification();

            const data = classificationTexture.source.data.data;
            assert.deepEqual(
                data.slice(0, 3),
                new Uint8Array(scheme[0].color.toArray().map(c => c * 255)),
            );
            assert.deepEqual(data[3], Math.floor(scheme[0].opacity * 255));
            assert.equal(classificationTexture.userData.transparent, false);
        });

        it('should recompute the transparent classification texture', function () {
            const scheme = {
                0: { visible: true, color: new Color(0.5, 0.25, 0.125), opacity: 0.5 },
            };
            material.classificationScheme = scheme;

            material.recomputeClassification();

            const data = classificationTexture.source.data.data;
            assert.deepEqual(
                data.slice(0, 3),
                new Uint8Array(scheme[0].color.toArray().map(c => c * 255)),
            );
            assert.deepEqual(data[3], Math.floor(scheme[0].opacity * 255));
            assert.equal(classificationTexture.userData.transparent, true);
        });
    });

    it('is a PointsNodeMaterial', function () {
        const material = new PointsMaterial();
        assert.ok(material instanceof PointsNodeMaterial);
        assert.equal(material.isItownsPointsMaterial, true);
    });

    it('keeps uniform values reachable through uniforms.<name>.value', function () {
        const material = new PointsMaterial();
        material.scale = 3;
        assert.equal(material.uniforms.scale.value, 3);
        assert.ok(material.uniforms.octreeSize.value.isVector3);
    });

    it('customProgramCacheKey distingue les variantes', function () {
        const material = new PointsMaterial();
        const keyOf = (name, value) => {
            material[name] = value;
            material.syncVariant();
            return material.customProgramCacheKey();
        };

        assert.notEqual(keyOf('mode', PNTS_MODE.COLOR), keyOf('mode', PNTS_MODE.CLASSIFICATION));
        assert.notEqual(keyOf('shape', PNTS_SHAPE.CIRCLE), keyOf('shape', PNTS_SHAPE.SQUARE));
        assert.notEqual(keyOf('picking', false), keyOf('picking', true));
        assert.notEqual(keyOf('hqPass', 'depth'), keyOf('hqPass', 'weighted'));
    });

    it('hqPass vaut none par défaut et change variantKey', function () {
        const material = new PointsMaterial();
        assert.equal(material.hqPass, 'none');
        assert.equal(material.variantKey().split('/')[4], 'none');

        material.hqPass = 'depth';
        material.syncVariant();
        assert.equal(material.variantKey().split('/')[4], 'depth');
    });

    it('le variant depth gonfle la projection mais pas positionView (taille inchangée)', function () {
        const material = new PointsMaterial();
        const usesPositionView = (hqPass) => {
            material.hqPass = hqPass;
            const mvp = material.setupModelViewProjection({});
            return graphSome(mvp, node => node === positionView);
        };

        assert.ok(usesPositionView('none'));
        assert.ok(usesPositionView('weighted'));
        assert.ok(!usesPositionView('depth'));
    });

    describe('setupDepth du variant depth', function () {
        const depthGraph = (material, { logarithmicDepthBuffer = true, camera = new PerspectiveCamera() } = {}) => {
            const stack = new StackNode();
            setCurrentStack(stack);
            try {
                material.setupDepth({
                    renderer: { logarithmicDepthBuffer, getMRT: () => null },
                    camera,
                });
            } finally {
                setCurrentStack(null);
            }
            return stack;
        };
        const usesRadius = (material, options) => graphSome(
            depthGraph(material, options),
            node => node === material.uniforms.octreeSpacing,
        );

        it('gonfle la profondeur logarithmique en perspective', function () {
            const material = new PointsMaterial({ sizeMode: PNTS_SIZE_MODE.ADAPTIVE });
            material.hqPass = 'none';
            assert.ok(!usesRadius(material));
            material.hqPass = 'depth';
            assert.ok(usesRadius(material));
            assert.ok(graphSome(material.setupModelViewProjection({}), node => node === material.hqRadiusNode()));
        });

        it('délègue à NodeMaterial sans profondeur logarithmique ou en orthographique', function () {
            const material = new PointsMaterial({ sizeMode: PNTS_SIZE_MODE.ADAPTIVE });
            material.hqPass = 'depth';
            assert.equal(depthGraph(material, { logarithmicDepthBuffer: false }).nodes.length, 0);
            assert.ok(!usesRadius(material, { camera: new OrthographicCamera() }));
        });
    });

    it('syncVariant détecte un getter externe', function () {
        const material = new PointsMaterial();
        let current = PNTS_MODE.COLOR;
        Object.defineProperty(material.uniforms.mode, 'value', { get: () => current });
        material.syncVariant();

        const version = material.version;
        current = PNTS_MODE.ELEVATION;
        material.syncVariant();
        assert.ok(material.version > version);
        assert.equal(material.variantKey().split('/')[0], `${PNTS_MODE.ELEVATION}`);

        const updated = material.version;
        material.syncVariant();
        assert.equal(material.version, updated);
    });

    it('syncVariant ne reconstruit rien sans changement', function () {
        const material = new PointsMaterial();
        const buildGraph = sinon.spy(material, 'buildGraph');
        const { version } = material;

        material.syncVariant();

        assert.ok(!buildGraph.called);
        assert.equal(material.version, version);
    });

    it('usesSprites', function () {
        assert.equal(new PointsMaterial().usesSprites, true);
        assert.equal(new PointsMaterial({ size: 1, sizeMode: PNTS_SIZE_MODE.VALUE }).usesSprites, false);
        assert.equal(new PointsMaterial({
            size: 1, sizeMode: PNTS_SIZE_MODE.ATTENUATED, maxAttenuatedSize: 1,
        }).usesSprites, false);
        assert.equal(new PointsMaterial({ size: 1, sizeMode: PNTS_SIZE_MODE.ADAPTIVE }).usesSprites, true);
        assert.equal(new PointsMaterial({
            size: 1, sizeMode: PNTS_SIZE_MODE.VALUE, map: new Texture(),
        }).usesSprites, true);
    });

    it('effectivePointBudget', function () {
        assert.equal(new PointsMaterial().effectivePointBudget(1000), 600);
        assert.equal(new PointsMaterial({ size: 1, sizeMode: PNTS_SIZE_MODE.VALUE })
            .effectivePointBudget(1000), 1000);
    });

    it('enablePicking toggles NoBlending and restores blending', function () {
        const material = new PointsMaterial();
        material.blending = NormalBlending;

        material.enablePicking(true);
        assert.equal(material.picking, true);
        assert.equal(material.blending, NoBlending);
        assert.equal(material.fog, false);

        material.enablePicking(false);
        assert.equal(material.picking, false);
        assert.equal(material.blending, NormalBlending);
        assert.equal(material.fog, true);
    });

    it('enablePicking round trip keeps the program cache key', function () {
        const material = new PointsMaterial();
        const key = material.customProgramCacheKey();

        material.enablePicking(true);
        assert.notEqual(material.customProgramCacheKey(), key);
        material.enablePicking(false);
        assert.equal(material.customProgramCacheKey(), key);
    });

    it('enablePicking(false) after setting picking directly restores defaults', function () {
        const material = new PointsMaterial();
        material.picking = true;

        assert.doesNotThrow(() => material.enablePicking(false));
        assert.equal(material.picking, false);
        assert.equal(material.blending, NormalBlending);
        assert.equal(material.fog, true);
    });
});

describe('createHQSplatMaterials', function () {
    it('règle hqPass, colorWrite et le blending', function () {
        const { depthMaterial, attributeMaterial } = createHQSplatMaterials();

        assert.equal(depthMaterial.hqPass, 'depth');
        assert.equal(depthMaterial.colorWrite, false);
        assert.equal(depthMaterial.depthWrite, true);

        assert.equal(attributeMaterial.hqPass, 'weighted');
        assert.equal(attributeMaterial.blending, CustomBlending);
        assert.equal(attributeMaterial.blendSrc, SrcAlphaFactor);
        assert.equal(attributeMaterial.blendDst, OneFactor);
        assert.equal(attributeMaterial.depthWrite, false);
    });
});
