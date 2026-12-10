import { ModelConversionError } from "../types";

/** More triangles than this would be no use in a browser either. */
export const MAX_TRIANGLES = 12_000_000;

/** A number list that grows in typed arrays: plain arrays cost 4x here. */
export class FloatList {
  private data = new Float32Array(3072);
  length = 0;

  push3(x: number, y: number, z: number): void {
    if (this.length + 3 > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = x;
    this.data[this.length + 1] = y;
    this.data[this.length + 2] = z;
    this.length += 3;
  }

  at(index: number): number {
    return this.data[index] as number;
  }

  done(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

export class IndexList {
  private data = new Uint32Array(3072);
  length = 0;

  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      if (this.length / 3 >= MAX_TRIANGLES) {
        throw new ModelConversionError("too_complex");
      }
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }

  done(): Uint32Array {
    return this.data.slice(0, this.length);
  }
}
