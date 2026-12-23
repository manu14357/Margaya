import { afterEach, describe, expect, it } from "vitest";
import {
  isModelFileName,
  maxUploadBytesFor,
  validateTaskAssetUploadInput,
} from "../../../apps/api/src/storage/s3";

const MB = 1024 * 1024;
const saved = {
  image: process.env.S3_MAX_IMAGE_UPLOAD_BYTES,
  model: process.env.S3_MAX_MODEL_UPLOAD_BYTES,
};

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("model upload cap", () => {
  afterEach(() => {
    restore("S3_MAX_IMAGE_UPLOAD_BYTES", saved.image);
    restore("S3_MAX_MODEL_UPLOAD_BYTES", saved.model);
  });

  it("knows model and CAD extensions, in file names and object keys", () => {
    expect(isModelFileName("bracket.STEP")).toBe(true);
    expect(isModelFileName("ws/p/t/files/part-123-abc.3mf")).toBe(true);
    expect(isModelFileName("photo.png")).toBe(false);
    expect(isModelFileName("stl")).toBe(false);
    expect(isModelFileName(undefined)).toBe(false);
  });

  it("gives model files 200 MiB by default and others the general cap", () => {
    delete process.env.S3_MAX_IMAGE_UPLOAD_BYTES;
    delete process.env.S3_MAX_MODEL_UPLOAD_BYTES;
    expect(maxUploadBytesFor("part.stl")).toBe(200 * MB);
    expect(maxUploadBytesFor("photo.png")).toBe(10 * MB);
    expect(maxUploadBytesFor()).toBe(10 * MB);
  });

  it("never lets the model cap fall below the general one", () => {
    process.env.S3_MAX_IMAGE_UPLOAD_BYTES = String(300 * MB);
    process.env.S3_MAX_MODEL_UPLOAD_BYTES = String(50 * MB);
    expect(maxUploadBytesFor("part.glb")).toBe(300 * MB);
  });

  it("checks a model attachment against the model cap only with its name", () => {
    delete process.env.S3_MAX_IMAGE_UPLOAD_BYTES;
    process.env.S3_MAX_MODEL_UPLOAD_BYTES = String(150 * MB);
    const size = 120 * MB;
    expect(() =>
      validateTaskAssetUploadInput("model/stl", size, "part.stl"),
    ).not.toThrow();
    // Without a name (images, pages, whiteboards) the general cap holds.
    expect(() => validateTaskAssetUploadInput("model/stl", size)).toThrow(
      /maximum upload size of 10MB/,
    );
    expect(() =>
      validateTaskAssetUploadInput("model/stl", 151 * MB, "part.stl"),
    ).toThrow(/maximum upload size of 150MB/);
  });
});
