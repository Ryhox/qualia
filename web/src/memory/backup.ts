import { Mind, type MindData } from '../mind/mind';
import { Memory, type MemoryData } from './memory';

/** Everything that makes her who she is, as one JSON file. */
interface Backup {
  app: 'qualia';
  version: 1;
  savedAt: string;
  mind: MindData;
  memory: MemoryData;
}

/** Weights are kept as text inside the JSON. */
function pack(_key: string, v: unknown): unknown {
  if (!(v instanceof Float32Array)) return v;
  const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { $f32: btoa(s) };
}

function unpack(_key: string, v: unknown): unknown {
  const text = (v as { $f32?: unknown } | null)?.$f32;
  if (typeof text !== 'string') return v;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer);
}

export function toJson(mind: Mind, memory: Memory): string {
  const backup: Backup = { app: 'qualia', version: 1, savedAt: new Date().toISOString(), mind: mind.data, memory: memory.data };
  return JSON.stringify(backup, pack);
}

export function fromJson(text: string): Backup {
  const b = JSON.parse(text, unpack) as Partial<Backup> | null;
  const ok = b?.app === 'qualia' && b.version === 1 && Mind.readable(b.mind) && Array.isArray(b.memory?.facts) && Array.isArray(b.memory?.conversation);
  if (!ok) throw new Error('this is not a backup of her');
  return b as Backup;
}

/** Hand the file to you. */
export function download(mind: Mind, memory: Memory): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toJson(mind, memory)], { type: 'application/json' }));
  a.download = `qualia-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Put a backup back in place of who she is now. The page has to start again after that. */
export async function restore(text: string, mind: Mind, memory: Memory): Promise<void> {
  const b = fromJson(text);
  mind.frozen = memory.frozen = true;
  await Mind.restore(b.mind);
  await Memory.restore(b.memory);
}
