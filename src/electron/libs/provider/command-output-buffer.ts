import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Some commands end without an aggregate. Keep their deltas independent of
// the short live preview. Spill only large streams, in batches, to an
// unlinked file: no named log survives a crash or a cancelled command.
export class CommandOutputBuffer {
  private tail = '';
  private fd?: number;
  private bytes = 0;
  private partial = false;

  append(delta: string): void {
    this.tail += delta;
    if (this.tail.length <= 2 * 1024 * 1024) return;
    const keep = 32_000;
    if (!this.partial) {
      try {
        if (this.fd == null) {
          const path = join(tmpdir(), 'aegis-output-' + randomUUID());
          this.fd = openSync(path, 'wx+', 0o600);
          unlinkSync(path);
        }
        // Preserve even a surrogate pair split across two delta batches.
        const prefix = this.tail.slice(0, -keep);
        writeFileSync(this.fd, prefix, 'utf16le');
        this.bytes += prefix.length * 2;
      } catch {
        this.close();
        this.partial = true;
      }
    }
    this.tail = this.tail.slice(-keep);
  }

  read(): { text: string; partial: boolean } {
    if (this.fd != null) {
      try {
        const data = Buffer.alloc(this.bytes);
        let offset = 0;
        while (offset < data.length) {
          const count = readSync(this.fd, data, offset, data.length - offset, offset);
          if (!count) throw new Error('Incomplete output');
          offset += count;
        }
        return { text: data.toString('utf16le') + this.tail, partial: false };
      } catch {
        return { text: this.tail, partial: true };
      }
    }
    return { text: this.tail, partial: this.partial };
  }

  close(): void {
    if (this.fd == null) return;
    try { closeSync(this.fd); } catch { /* Cleanup must not discard the final result. */ }
    this.fd = undefined;
  }
}
