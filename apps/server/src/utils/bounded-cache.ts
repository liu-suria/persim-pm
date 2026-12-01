/**
 * The one in-process cache primitive for the server.
 *
 * A least-recently-used map bounded by entry count and, optionally, by the summed weight
 * of its values (bytes for buffers and serialized documents). Values heavier than
 * `maxItemWeight` are returned to the caller but never retained. A `stamp` lets callers
 * bind an entry to the version of its source (a file mtime, a content hash): a lookup with
 * a different stamp is a miss and drops the stale entry.
 *
 * Module-level `new Map` caches are rejected by the architecture tests; use this instead so
 * that eviction and weight accounting live in one place.
 */
export interface BoundedCacheOptions<V> {
  /** Maximum retained entries. */
  maxEntries: number;
  /** Maximum summed weight of retained values; unbounded when omitted. */
  maxWeight?: number;
  /** Values heavier than this are not retained; defaults to `maxWeight`. */
  maxItemWeight?: number;
  /** Weight of one value; required when `maxWeight` or `maxItemWeight` is set. */
  weigh?: (value: V) => number;
}

interface Slot<V> {
  value: V;
  stamp: string | number | undefined;
  weight: number;
}

export class BoundedCache<K, V> {
  readonly #slots = new Map<K, Slot<V>>();
  readonly #maxEntries: number;
  readonly #maxWeight: number;
  readonly #maxItemWeight: number;
  readonly #weigh: (value: V) => number;
  #weight = 0;

  constructor(options: BoundedCacheOptions<V>) {
    if (!(options.maxEntries >= 1)) throw new RangeError('maxEntries must be at least 1');
    const weighted = options.maxWeight !== undefined || options.maxItemWeight !== undefined;
    if (weighted && !options.weigh) throw new TypeError('weigh is required for a weight-bounded cache');
    this.#maxEntries = options.maxEntries;
    this.#maxWeight = options.maxWeight ?? Infinity;
    this.#maxItemWeight = Math.min(options.maxItemWeight ?? Infinity, this.#maxWeight);
    this.#weigh = options.weigh ?? (() => 0);
  }

  /** Returns the value when present and, if `stamp` is given, recorded with the same stamp. */
  get(key: K, stamp?: string | number): V | undefined {
    const slot = this.#slots.get(key);
    if (!slot) return undefined;
    if (stamp !== undefined && slot.stamp !== stamp) {
      this.delete(key);
      return undefined;
    }
    this.#slots.delete(key);
    this.#slots.set(key, slot);
    return slot.value;
  }

  /** Retains the value unless it alone exceeds the item weight limit; returns the value. */
  set(key: K, value: V, stamp?: string | number): V {
    this.delete(key);
    const weight = this.#weigh(value);
    if (weight > this.#maxItemWeight) return value;
    while (
      this.#slots.size > 0 &&
      (this.#slots.size >= this.#maxEntries || this.#weight + weight > this.#maxWeight)
    ) {
      this.delete(this.#slots.keys().next().value as K);
    }
    this.#slots.set(key, { value, stamp, weight });
    this.#weight += weight;
    return value;
  }

  /** Cached value for the stamp, otherwise the loaded value (retained when within limits). */
  getOrLoad(key: K, stamp: string | number | undefined, load: () => V): V {
    const hit = this.get(key, stamp);
    return hit !== undefined ? hit : this.set(key, load(), stamp);
  }

  delete(key: K): void {
    const slot = this.#slots.get(key);
    if (!slot) return;
    this.#slots.delete(key);
    this.#weight -= slot.weight;
  }

  clear(): void {
    this.#slots.clear();
    this.#weight = 0;
  }

  get size(): number {
    return this.#slots.size;
  }

  get weight(): number {
    return this.#weight;
  }
}
