import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError } from "../src/security.ts";
import { MAX_IMAGE_EDGE, saveAttachment } from "../src/workspaces/attachments.ts";
import { readImageDimensions } from "../src/workspaces/image-size.ts";

/** IHDR-only PNG: the parser reads width/height from the header, not from image data. */
function png(width: number, height: number): Buffer {
	const buffer = Buffer.alloc(33);
	buffer.writeUInt32BE(0x89504e47, 0);
	buffer.writeUInt32BE(0x0d0a1a0a, 4);
	buffer.write("IHDR", 12, "ascii");
	buffer.writeUInt32BE(width, 16);
	buffer.writeUInt32BE(height, 20);
	return buffer;
}

function gif(width: number, height: number): Buffer {
	const buffer = Buffer.alloc(13);
	buffer.write("GIF89a", 0, "ascii");
	buffer.writeUInt16LE(width, 6);
	buffer.writeUInt16LE(height, 8);
	return buffer;
}

function jpeg(width: number, height: number): Buffer {
	const buffer = Buffer.alloc(26);
	buffer.writeUInt16BE(0xffd8, 0);
	buffer.writeUInt16BE(0xffc0, 2);
	buffer.writeUInt16BE(17, 4);
	buffer.writeUInt8(8, 6);
	buffer.writeUInt16BE(height, 7);
	buffer.writeUInt16BE(width, 9);
	return buffer;
}

function webp(width: number, height: number): Buffer {
	const buffer = Buffer.alloc(30);
	buffer.write("RIFF", 0, "ascii");
	buffer.write("WEBP", 8, "ascii");
	buffer.write("VP8X", 12, "ascii");
	buffer.writeUIntLE(width - 1, 24, 3);
	buffer.writeUIntLE(height - 1, 27, 3);
	return buffer;
}

test("reads pixel dimensions from png, gif, jpeg and webp headers", () => {
	assert.deepEqual(readImageDimensions(png(640, 480)), { width: 640, height: 480 });
	assert.deepEqual(readImageDimensions(gif(320, 200)), { width: 320, height: 200 });
	assert.deepEqual(readImageDimensions(jpeg(1024, 768)), { width: 1024, height: 768 });
	assert.deepEqual(readImageDimensions(webp(800, 600)), { width: 800, height: 600 });
	assert.equal(readImageDimensions(Buffer.from("not an image")), undefined);
});

test("rejects images whose longest edge exceeds the server limit", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-image-edge-"));
	try {
		await mkdir(join(directory, "session"));
		const oversized = png(MAX_IMAGE_EDGE + 1, 100);
		await assert.rejects(
			() => saveAttachment(directory, "session", "wide.png", oversized, "image"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 413 && /最长边/u.test(error.message),
		);
		const accepted = await saveAttachment(directory, "session", "ok-webp.webp", webp(MAX_IMAGE_EDGE, 10), "image");
		assert.equal(accepted.mimeType, "image/webp");
		const tall = gif(10, MAX_IMAGE_EDGE + 5);
		await assert.rejects(
			() => saveAttachment(directory, "session", "tall.gif", tall, "image"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 413,
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
