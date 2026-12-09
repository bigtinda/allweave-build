/**
 * Minimal image header parsing. The console compresses screenshots client-side,
 * but the API must not trust that: dimensions are re-read from the bytes.
 */

export interface ImageDimensions {
	width: number;
	height: number;
}

const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function png(data: Buffer): ImageDimensions | undefined {
	if (data.length < 24) return undefined;
	if (data.subarray(12, 16).toString("ascii") !== "IHDR") return undefined;
	return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function gif(data: Buffer): ImageDimensions | undefined {
	if (data.length < 10) return undefined;
	return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
}

function jpeg(data: Buffer): ImageDimensions | undefined {
	let offset = 2;
	while (offset + 9 < data.length) {
		if (data[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		const marker = data[offset + 1] ?? 0;
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			offset += 2;
			continue;
		}
		const length = data.readUInt16BE(offset + 2);
		if (JPEG_SOF.has(marker)) {
			return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
		}
		if (length < 2) return undefined;
		offset += 2 + length;
	}
	return undefined;
}

function webp(data: Buffer): ImageDimensions | undefined {
	if (data.length < 30) return undefined;
	const chunk = data.subarray(12, 16).toString("ascii");
	if (chunk === "VP8X") {
		return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
	}
	if (chunk === "VP8 ") {
		return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
	}
	if (chunk === "VP8L" && data.length >= 25) {
		const bits = data.readUInt32LE(21);
		return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
	}
	return undefined;
}

/** Read the pixel dimensions from PNG, JPEG, GIF or WebP bytes. */
export function readImageDimensions(data: Buffer): ImageDimensions | undefined {
	if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
		return png(data);
	if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return jpeg(data);
	if (data.length >= 6 && data.subarray(0, 3).toString("ascii") === "GIF") return gif(data);
	if (
		data.length >= 12 &&
		data.subarray(0, 4).toString("ascii") === "RIFF" &&
		data.subarray(8, 12).toString("ascii") === "WEBP"
	)
		return webp(data);
	return undefined;
}
