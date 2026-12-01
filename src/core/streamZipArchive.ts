import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';

export type StreamingZipEntry = {
  name: string;
  source: Buffer | string | Readable | AsyncIterable<string | Buffer>;
};

export async function writeStreamingZip(outputPath: string, entries: StreamingZipEntry[]): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const output = createWriteStream(outputPath);
  const writing = pipeline(archive, output);
  // Source streams may fail before archive.finalize() settles. Attach a
  // rejection handler immediately to avoid a transient unhandled rejection;
  // awaiting the original promise below still propagates the failure.
  void writing.catch(() => undefined);
  let rejectSourceFailure!: (error: Error) => void;
  const sourceFailure = new Promise<never>((_, reject) => { rejectSourceFailure = reject; });
  void sourceFailure.catch(() => undefined);
  try {
    for (const entry of entries) {
      const source = Buffer.isBuffer(entry.source) || typeof entry.source === 'string'
        ? entry.source
        : entry.source instanceof Readable ? entry.source : Readable.from(entry.source);
      if(source instanceof Readable){
        // A cancellation check inside an async-generator source becomes a
        // Readable 'error'. Race it against finalization so cancellation both
        // rejects promptly and never becomes an unhandled process-level error.
        source.once('error',(error)=>{
          const failure = error instanceof Error ? error : new Error(String(error));
          rejectSourceFailure(failure);
          archive.abort();
          if (!output.destroyed) output.destroy();
        });
      }
      archive.append(source, { name: entry.name.replaceAll('\\', '/') });
    }
    await Promise.race([
      (async () => { await archive.finalize(); await writing; })(),
      sourceFailure,
    ]);
  } catch (error) {
    archive.abort();
    output.destroy();
    await writing.catch(() => undefined);
    await rm(outputPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
