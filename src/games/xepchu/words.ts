// Xếp Chữ's dictionary: the packed word graph from dawg.ts (see scripts/build-words.mjs for the format),
// unpacked once into an array of 32-bit edges. Looking a word up, or following a prefix while searching
// for moves, is a walk along that array: nothing is built or allocated per word.

export interface Dictionary {
  edges: Uint32Array;
  root: number; // the root node's first edge
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DECODE = new Uint8Array(128);
for (let i = 0; i < BASE64.length; i++) DECODE[BASE64.charCodeAt(i)] = i;

/** The dictionary from the packed graph (pass dawg.ts's DAWG and ROOT). Decoded by hand: a few milliseconds. */
export function unpackDictionary(dawg: string, root: number): Dictionary {
  const padding = dawg.endsWith('==') ? 2 : dawg.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((dawg.length / 4) * 3 - padding);
  let out = 0;
  for (let i = 0; i < dawg.length; i += 4) {
    const n =
      (DECODE[dawg.charCodeAt(i)] << 18) | (DECODE[dawg.charCodeAt(i + 1)] << 12) | (DECODE[dawg.charCodeAt(i + 2)] << 6) | DECODE[dawg.charCodeAt(i + 3)];
    if (out < bytes.length) bytes[out++] = n >>> 16;
    if (out < bytes.length) bytes[out++] = (n >>> 8) & 255;
    if (out < bytes.length) bytes[out++] = n & 255;
  }
  return { edges: new Uint32Array(bytes.buffer), root };
}

export const letterOf = (edge: number): number => edge & 31;
export const endsWord = (edge: number): boolean => ((edge >>> 5) & 1) === 1;
const lastOfNode = (edge: number): boolean => ((edge >>> 6) & 1) === 1;
export const childOf = (edge: number): number => edge >>> 7;

/** The edge for `letter` (0–25) among the node starting at `node`, or -1. Node 0 has no edges. */
export function follow(dict: Dictionary, node: number, letter: number): number {
  if (node === 0) return -1;
  for (let i = node; ; i++) {
    const e = dict.edges[i];
    if (letterOf(e) === letter) return e;
    if (lastOfNode(e)) return -1;
  }
}

/** Every edge leaving a node (for the move search). */
export function* edgesOf(dict: Dictionary, node: number): Generator<number> {
  if (node === 0) return;
  for (let i = node; ; i++) {
    const e = dict.edges[i];
    yield e;
    if (lastOfNode(e)) return;
  }
}

/** Whether a word (capital letters A–Z) is in the dictionary. */
export function isWord(dict: Dictionary, word: string): boolean {
  let node = dict.root;
  let edge = -1;
  for (let i = 0; i < word.length; i++) {
    const letter = word.charCodeAt(i) - 65;
    if (letter < 0 || letter > 25) return false;
    edge = follow(dict, node, letter);
    if (edge === -1) return false;
    node = childOf(edge);
  }
  return word.length >= 2 && endsWord(edge);
}

/** Where a prefix leads (the node after its last letter), or -1 if no word starts with it. */
export function prefixNode(dict: Dictionary, prefix: string): number {
  let node = dict.root;
  for (let i = 0; i < prefix.length; i++) {
    const edge = follow(dict, node, prefix.charCodeAt(i) - 65);
    if (edge === -1) return -1;
    node = childOf(edge);
  }
  return node;
}
