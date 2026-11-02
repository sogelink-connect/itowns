import * as THREE from 'three';
import { NodeUpdateType, TextureNode } from 'three/webgpu';
import type { Node, NodeBuilder, NodeFrame } from 'three/webgpu';
import { bindByDataType } from 'Renderer/TextureArrayComposer';

function lookup(root: unknown, path: string[]): THREE.Texture | undefined {
    let value = root;
    for (const key of path) {
        if (value === null || value === undefined) { return undefined; }
        value = (value as Record<string, unknown>)[key];
    }
    return (value as THREE.Texture | null | undefined)?.isTexture
        ? value as THREE.Texture : undefined;
}

/**
 * Texture node whose texture is read, for every rendered object, from a
 * property of the material being rendered. This lets materials share one
 * node graph (hence one program) while binding their own texture arrays.
 */
export class MaterialArrayTextureNode extends TextureNode {
    path: string[];
    placeholder: THREE.Texture;

    static override get type() {
        return 'MaterialArrayTextureNode';
    }

    constructor(
        value: THREE.Texture,
        uvNode: Node | null = null,
        levelNode: Node | null = null,
        biasNode: Node | null = null,
    ) {
        super(value, uvNode, levelNode, biasNode);
        this.path = [];
        this.placeholder = value;
    }

    private get base(): MaterialArrayTextureNode {
        return this.getBase() as MaterialArrayTextureNode;
    }

    override getUpdateType() {
        return NodeUpdateType.OBJECT;
    }

    override setup(builder: NodeBuilder) {
        this.value = this.base.placeholder;
        return super.setup(builder);
    }

    override update(frame: NodeFrame) {
        const { path, placeholder } = this.base;
        this.value = lookup(frame.material, path) ?? placeholder;
        super.update(frame);
    }
}

export function arrayTextureNode(
    property: string,
    placeholder: THREE.Texture,
): MaterialArrayTextureNode {
    const node = new MaterialArrayTextureNode(placeholder);
    node.path = property.split('.');
    return node;
}

export function arrayTexturePlaceholder(
    type: THREE.TextureDataType,
    format: THREE.PixelFormat,
    filter: THREE.MagnificationTextureFilter,
): THREE.Texture {
    const rt = new THREE.RenderTarget(1, 1, {
        depth: 1,
        type,
        format,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: false,
    });
    bindByDataType(rt.texture);
    return rt.texture;
}
