import assert from 'assert';
import { installGPUShaderStageShim } from 'Renderer/GPUShaderStageShim';

describe('installGPUShaderStageShim', function () {
    it('defines the GPUShaderStage flags when absent', function () {
        const target = {};
        installGPUShaderStageShim(target);
        assert.deepEqual(target.GPUShaderStage, { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 });
    });

    it('does not overwrite an existing GPUShaderStage', function () {
        const native = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
        const target = { GPUShaderStage: native };
        installGPUShaderStageShim(target);
        assert.strictEqual(target.GPUShaderStage, native);
    });
});
