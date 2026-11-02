/**
 * Copies a GPU readback of `width` × `height` RGBA8 pixels into `out`, bottom
 * row first. The row stride is derived from `raw.length`, so the 256-byte row
 * alignment of WebGPU buffer copies is dropped.
 * @param raw - Data returned by `readRenderTargetPixelsAsync`.
 * @param width - Zone width in pixels.
 * @param height - Zone height in pixels.
 * @param topDown - `true` if `raw` starts with the top row (WebGPU backend).
 * @param out - Destination of at least `width * height * 4` bytes.
 * @returns `out`.
 */
export function toBottomUpRows(
    raw: Uint8Array,
    width: number,
    height: number,
    topDown: boolean,
    out: Uint8Array = new Uint8Array(width * height * 4),
): Uint8Array {
    const rowBytes = width * 4;
    const stride = height > 1 ? (raw.length - rowBytes) / (height - 1) : rowBytes;
    for (let row = 0; row < height; row++) {
        const src = (topDown ? height - 1 - row : row) * stride;
        out.set(raw.subarray(src, src + rowBytes), row * rowBytes);
    }
    return out;
}
