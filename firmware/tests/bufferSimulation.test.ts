import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { incomingReadingSchema } from '../../backend/src/types/telemetry.js';

/**
 * Software-level simulation of the hardened ESP32 LittleFS StorageBuffer
 * (mirrors firmware/envirosense_sensors/storage_buffer.cpp)
 */

interface StoredEnvironmentalRecord {
  sample_id: string;
  device_id: string;
  temperature: number;
  humidity: number;
  light_intensity_lux: number;
  timestamp: string | null;
  boot_seq: number;
  uptime_ms: number;
}

interface TransmissionPayload {
  sample_id: string;
  device_id: string;
  temperature: number;
  humidity: number;
  light_intensity_lux: number;
  timestamp?: string;
}

class SimulatedLittleFsBuffer {
  private mounted = false;
  private bufferFull = false;
  private pendingRecords = 0;
  private corruptedLines = 0;
  private duplicateRejected = 0;
  private bootSequence = 0;
  private readOffset = 0;
  private lastAppendedSampleId = '';
  public fileRewriteCount = 0;

  private readonly bufferDir: string;
  private readonly readingsFile: string;
  private readonly tempFile: string;
  private readonly bootSeqFile: string;
  private readonly readOffsetFile: string;

  constructor(
    private readonly rootDir: string,
    private readonly maxRecords = 3000,
    private readonly maxBytes = 512 * 1024,
    private readonly compactThresholdBytes = 64 * 1024
  ) {
    this.bufferDir = path.join(rootDir, 'buffer');
    this.readingsFile = path.join(this.bufferDir, 'readings.jsonl');
    this.tempFile = path.join(this.bufferDir, 'readings.tmp');
    this.bootSeqFile = path.join(this.bufferDir, 'boot_seq.txt');
    this.readOffsetFile = path.join(this.bufferDir, 'read_offset.txt');
  }

  begin(simulateMountFailure = false): boolean {
    this.mounted = false;
    this.bufferFull = false;
    this.pendingRecords = 0;
    this.corruptedLines = 0;
    this.readOffset = 0;

    if (simulateMountFailure) {
      return false;
    }

    this.mounted = true;
    fs.mkdirSync(this.bufferDir, { recursive: true });

    let prevSeq = 0;
    if (fs.existsSync(this.bootSeqFile)) {
      prevSeq = Number.parseInt(fs.readFileSync(this.bootSeqFile, 'utf8').trim(), 10) || 0;
    }
    this.bootSequence = prevSeq + 1;
    fs.writeFileSync(this.bootSeqFile, `${this.bootSequence}\n`, 'utf8');

    this.loadReadOffset();
    this.recoverAndCountRecords();
    this.refreshCapacityFlags();
    return true;
  }

  private loadReadOffset(): void {
    this.readOffset = 0;
    if (!fs.existsSync(this.readingsFile)) {
      fs.writeFileSync(this.readOffsetFile, '0\n', 'utf8');
      return;
    }
    if (fs.existsSync(this.readOffsetFile)) {
      this.readOffset = Number.parseInt(fs.readFileSync(this.readOffsetFile, 'utf8').trim(), 10) || 0;
    }
    const fileSize = fs.statSync(this.readingsFile).size;
    if (this.readOffset > fileSize) {
      this.readOffset = 0;
      fs.writeFileSync(this.readOffsetFile, '0\n', 'utf8');
    }
  }

  private persistReadOffset(offset: number): void {
    this.readOffset = offset;
    fs.writeFileSync(this.readOffsetFile, `${offset}\n`, 'utf8');
  }

  private compactFile(): void {
    if (!fs.existsSync(this.readingsFile)) {
      this.persistReadOffset(0);
      this.pendingRecords = 0;
      return;
    }

    const buf = fs.readFileSync(this.readingsFile);
    const tail = buf.subarray(this.readOffset).toString('utf8');
    const validLines: string[] = [];

    for (const line of tail.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (this.parseRecordLine(line)) {
        validLines.push(line);
      }
    }

    if (validLines.length === 0) {
      fs.rmSync(this.readingsFile, { force: true });
    } else {
      fs.writeFileSync(this.tempFile, `${validLines.join('\n')}\n`, 'utf8');
      fs.renameSync(this.tempFile, this.readingsFile);
      this.fileRewriteCount++;
    }

    this.pendingRecords = validLines.length;
    this.persistReadOffset(0);
  }

  private recoverAndCountRecords(): void {
    if (!fs.existsSync(this.readingsFile)) {
      this.pendingRecords = 0;
      this.corruptedLines = 0;
      this.persistReadOffset(0);
      return;
    }

    const buf = fs.readFileSync(this.readingsFile);
    if (this.readOffset >= buf.length) {
      fs.rmSync(this.readingsFile, { force: true });
      this.pendingRecords = 0;
      this.corruptedLines = 0;
      this.persistReadOffset(0);
      return;
    }

    const tail = buf.subarray(this.readOffset).toString('utf8');
    let validCount = 0;
    let invalidCount = 0;

    for (const line of tail.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (this.parseRecordLine(line)) {
        validCount++;
      } else {
        invalidCount++;
      }
    }

    if (invalidCount > 0) {
      this.compactFile();
    } else {
      this.pendingRecords = validCount;
    }
    this.corruptedLines = invalidCount;
  }

  private refreshCapacityFlags(): void {
    const fileSize = fs.existsSync(this.readingsFile) ? fs.statSync(this.readingsFile).size : 0;
    this.bufferFull = this.pendingRecords >= this.maxRecords || fileSize >= this.maxBytes;
  }

  parseRecordLine(line: string): StoredEnvironmentalRecord | null {
    if (!line.startsWith('{') || !line.endsWith('}')) return null;
    try {
      const parsed = JSON.parse(line) as StoredEnvironmentalRecord;
      const candidate: TransmissionPayload = {
        sample_id: parsed.sample_id,
        device_id: parsed.device_id,
        temperature: parsed.temperature,
        humidity: parsed.humidity,
        light_intensity_lux: parsed.light_intensity_lux,
        ...(parsed.timestamp ? { timestamp: parsed.timestamp } : {}),
      };
      const result = incomingReadingSchema.safeParse(candidate);
      return result.success ? parsed : null;
    } catch {
      return null;
    }
  }

  appendRecord(record: StoredEnvironmentalRecord): boolean {
    if (!this.mounted) return false;
    if (this.lastAppendedSampleId && this.lastAppendedSampleId === record.sample_id) {
      this.duplicateRejected++;
      return false;
    }

    this.refreshCapacityFlags();
    if (this.bufferFull && this.readOffset > 0) {
      this.compactFile();
      this.refreshCapacityFlags();
    }
    if (this.bufferFull) {
      return false;
    }

    const line = JSON.stringify(record);
    fs.appendFileSync(this.readingsFile, `${line}\n`, 'utf8');
    this.lastAppendedSampleId = record.sample_id;
    this.pendingRecords++;
    this.refreshCapacityFlags();
    return true;
  }

  peekNextRecord(): StoredEnvironmentalRecord | null {
    if (!this.mounted || !fs.existsSync(this.readingsFile)) return null;
    const buf = fs.readFileSync(this.readingsFile);
    if (this.readOffset >= buf.length) return null;

    const tail = buf.subarray(this.readOffset).toString('utf8');
    for (const line of tail.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parsed = this.parseRecordLine(line);
      if (parsed) return parsed;
    }
    return null;
  }

  acknowledgeRecord(sampleId: string): boolean {
    if (!this.mounted || !fs.existsSync(this.readingsFile)) return false;
    const buf = fs.readFileSync(this.readingsFile);
    if (this.readOffset >= buf.length) return false;

    const tail = buf.subarray(this.readOffset).toString('utf8');
    const firstNewline = tail.indexOf('\n');
    const line = (firstNewline >= 0 ? tail.slice(0, firstNewline) : tail).replace(/\r$/, '');
    const parsed = this.parseRecordLine(line);
    if (!parsed || parsed.sample_id !== sampleId) return false;

    const lineByteLen = Buffer.byteLength(firstNewline >= 0 ? tail.slice(0, firstNewline + 1) : tail, 'utf8');
    const nextOffset = this.readOffset + lineByteLen;

    this.pendingRecords = Math.max(0, this.pendingRecords - 1);
    if (nextOffset >= buf.length || this.pendingRecords === 0) {
      fs.rmSync(this.readingsFile, { force: true });
      this.persistReadOffset(0);
      this.pendingRecords = 0;
    } else {
      this.persistReadOffset(nextOffset);
      if (this.readOffset >= this.compactThresholdBytes) {
        this.compactFile();
      }
    }

    this.refreshCapacityFlags();
    return true;
  }

  serializeForTransmission(
    record: StoredEnvironmentalRecord,
    currentUptimeMs: number,
    sntpEpochSec: number | null
  ): TransmissionPayload {
    let resolvedTimestamp: string | undefined;

    if (record.timestamp) {
      resolvedTimestamp = record.timestamp;
    } else if (
      sntpEpochSec !== null &&
      sntpEpochSec >= 1700000000 &&
      record.boot_seq === this.bootSequence &&
      currentUptimeMs >= record.uptime_ms
    ) {
      const ageSec = Math.floor((currentUptimeMs - record.uptime_ms) / 1000);
      const resolvedMs = (sntpEpochSec - ageSec) * 1000;
      resolvedTimestamp = new Date(resolvedMs).toISOString().replace('.000Z', 'Z');
    }

    const payload: TransmissionPayload = {
      sample_id: record.sample_id,
      device_id: record.device_id,
      temperature: record.temperature,
      humidity: record.humidity,
      light_intensity_lux: record.light_intensity_lux,
      ...(resolvedTimestamp ? { timestamp: resolvedTimestamp } : {}),
    };

    expect(incomingReadingSchema.safeParse(payload).success).toBe(true);
    return payload;
  }

  getStats() {
    return {
      mounted: this.mounted,
      bufferFull: this.bufferFull,
      pendingRecords: this.pendingRecords,
      corruptedLines: this.corruptedLines,
      duplicateRejected: this.duplicateRejected,
      bootSequence: this.bootSequence,
      readOffset: this.readOffset,
    };
  }
}

function makeSampleId(bootSeq: number, sampleSeq: number): string {
  return `ESP32_01_B${String(bootSeq).padStart(4, '0')}_S${String(sampleSeq).padStart(6, '0')}`;
}

describe('Phase 3 (Hardened): LittleFS Buffering, Timestamp Strategy & FIFO Cursor', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'envirosense-lfs-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('1. initializes LittleFS and preserves existing data on mount failure (no auto-format)', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot);
    expect(buffer.begin()).toBe(true);
    expect(buffer.getStats().bootSequence).toBe(1);

    expect(
      buffer.appendRecord({
        sample_id: makeSampleId(1, 1),
        device_id: 'ESP32_01',
        temperature: 24.5,
        humidity: 52.1,
        light_intensity_lux: 310.25,
        timestamp: '2026-12-06T11:00:00Z',
        boot_seq: 1,
        uptime_ms: 5000,
      })
    ).toBe(true);

    const failedBoot = new SimulatedLittleFsBuffer(tempRoot);
    expect(failedBoot.begin(true)).toBe(false);
    expect(fs.existsSync(path.join(tempRoot, 'buffer', 'readings.jsonl'))).toBe(true);
  });

  it('2. writes valid JSONL records and reads them FIFO without deleting on peek', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot);
    buffer.begin();

    const r1: StoredEnvironmentalRecord = {
      sample_id: makeSampleId(1, 1),
      device_id: 'ESP32_01',
      temperature: 23.4,
      humidity: 55.0,
      light_intensity_lux: 220.5,
      timestamp: null,
      boot_seq: 1,
      uptime_ms: 5000,
    };
    const r2: StoredEnvironmentalRecord = {
      sample_id: makeSampleId(1, 2),
      device_id: 'ESP32_01',
      temperature: 23.6,
      humidity: 54.8,
      light_intensity_lux: 225.0,
      timestamp: '2026-12-06T11:00:10Z',
      boot_seq: 1,
      uptime_ms: 10000,
    };

    expect(buffer.appendRecord(r1)).toBe(true);
    expect(buffer.appendRecord(r2)).toBe(true);
    expect(buffer.peekNextRecord()).toEqual(r1);
    expect(buffer.getStats().pendingRecords).toBe(2);
  });

  it('3. retains offline records across reboots and preserves cursor across partial ACKs', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot);
    buffer.begin();

    for (let i = 1; i <= 5; i++) {
      expect(
        buffer.appendRecord({
          sample_id: makeSampleId(1, i),
          device_id: 'ESP32_01',
          temperature: 24 + i * 0.1,
          humidity: 50 + i,
          light_intensity_lux: 300 + i * 10,
          timestamp: `2026-12-06T11:00:0${i}Z`,
          boot_seq: 1,
          uptime_ms: i * 5000,
        })
      ).toBe(true);
    }

    const rebooted = new SimulatedLittleFsBuffer(tempRoot);
    rebooted.begin();
    expect(rebooted.getStats().bootSequence).toBe(2);
    expect(rebooted.getStats().pendingRecords).toBe(5);

    expect(rebooted.acknowledgeRecord(makeSampleId(1, 1))).toBe(true);
    expect(rebooted.acknowledgeRecord(makeSampleId(1, 2))).toBe(true);

    // Reboot again after partial ACK: cursor must prevent re-transmitting S000001/S000002
    const rebootedAgain = new SimulatedLittleFsBuffer(tempRoot);
    rebootedAgain.begin();
    expect(rebootedAgain.getStats().pendingRecords).toBe(3);
    expect(rebootedAgain.peekNextRecord()!.sample_id).toBe(makeSampleId(1, 3));
  });

  it('4. recovers valid records and quarantines corrupted/partial lines from simulated power loss', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot);
    buffer.begin();

    buffer.appendRecord({
      sample_id: makeSampleId(1, 1),
      device_id: 'ESP32_01',
      temperature: 25.0,
      humidity: 48.0,
      light_intensity_lux: 400.0,
      timestamp: '2026-12-06T11:01:00Z',
      boot_seq: 1,
      uptime_ms: 5000,
    });

    fs.appendFileSync(
      path.join(tempRoot, 'buffer', 'readings.jsonl'),
      '{"sample_id":"ESP32_01_B0001_S000002","device_id":"ESP32_01","tempera\n',
      'utf8'
    );

    const recovered = new SimulatedLittleFsBuffer(tempRoot);
    recovered.begin();

    expect(recovered.getStats().pendingRecords).toBe(1);
    expect(recovered.getStats().corruptedLines).toBe(1);
    expect(recovered.peekNextRecord()!.sample_id).toBe(makeSampleId(1, 1));
  });

  it('5. protects existing unsent records when storage is full (no silent deletion)', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot, 3, 512 * 1024);
    buffer.begin();

    for (let i = 1; i <= 3; i++) {
      expect(
        buffer.appendRecord({
          sample_id: makeSampleId(1, i),
          device_id: 'ESP32_01',
          temperature: 24.0,
          humidity: 50.0,
          light_intensity_lux: 250.0,
          timestamp: `2026-12-06T11:02:0${i}Z`,
          boot_seq: 1,
          uptime_ms: i * 5000,
        })
      ).toBe(true);
    }

    expect(buffer.getStats().bufferFull).toBe(true);
    expect(
      buffer.appendRecord({
        sample_id: makeSampleId(1, 4),
        device_id: 'ESP32_01',
        temperature: 24.5,
        humidity: 51.0,
        light_intensity_lux: 260.0,
        timestamp: '2026-12-06T11:02:04Z',
        boot_seq: 1,
        uptime_ms: 20000,
      })
    ).toBe(false);

    expect(buffer.getStats().pendingRecords).toBe(3);
    expect(buffer.peekNextRecord()!.sample_id).toBe(makeSampleId(1, 1));
  });

  it('6. preserves unique sample_ids across reboots and rejects duplicate sample_id appends', () => {
    const boot1 = new SimulatedLittleFsBuffer(tempRoot);
    boot1.begin();

    const rec: StoredEnvironmentalRecord = {
      sample_id: makeSampleId(boot1.getStats().bootSequence, 1),
      device_id: 'ESP32_01',
      temperature: 24.1,
      humidity: 53.2,
      light_intensity_lux: 180.0,
      timestamp: '2026-12-06T11:03:00Z',
      boot_seq: 1,
      uptime_ms: 5000,
    };

    expect(boot1.appendRecord(rec)).toBe(true);
    expect(boot1.appendRecord(rec)).toBe(false);
    expect(boot1.getStats().duplicateRejected).toBe(1);

    const boot2 = new SimulatedLittleFsBuffer(tempRoot);
    boot2.begin();
    expect(makeSampleId(boot2.getStats().bootSequence, 1)).toBe('ESP32_01_B0002_S000001');
  });

  it('7. never emits 1970 dates; resolves same-boot pre-SNTP timestamps accurately and omits prior-boot unsynced timestamps', () => {
    const boot1 = new SimulatedLittleFsBuffer(tempRoot);
    boot1.begin();

    const preSntpRecord: StoredEnvironmentalRecord = {
      sample_id: makeSampleId(1, 1),
      device_id: 'ESP32_01',
      temperature: 24.2,
      humidity: 51.5,
      light_intensity_lux: 295.0,
      timestamp: null,
      boot_seq: 1,
      uptime_ms: 10000, // Captured at uptime=10s
    };
    expect(boot1.appendRecord(preSntpRecord)).toBe(true);

    // At uptime=60s, SNTP syncs to 2026-12-06T11:01:00Z (1796554860)
    const sntpNowSec = Math.floor(Date.parse('2026-12-06T11:01:00Z') / 1000);
    const sameBootPayload = boot1.serializeForTransmission(preSntpRecord, 60000, sntpNowSec);

    // Must resolve to 50 seconds earlier: 2026-12-06T11:00:10Z, with sample_id intact
    expect(sameBootPayload.sample_id).toBe(makeSampleId(1, 1));
    expect(sameBootPayload.timestamp).toBe('2026-12-06T11:00:10Z');
    expect(sameBootPayload.timestamp?.startsWith('1970')).toBe(false);

    // If ESP32 rebooted before SNTP ever synced, prior-boot record omits timestamp (no 1970 fabrication)
    const boot2 = new SimulatedLittleFsBuffer(tempRoot);
    boot2.begin();
    const priorRecord = boot2.peekNextRecord()!;
    const crossBootPayload = boot2.serializeForTransmission(priorRecord, 15000, sntpNowSec);

    expect(crossBootPayload.sample_id).toBe(makeSampleId(1, 1));
    expect(crossBootPayload.timestamp).toBeUndefined();
  });

  it('8. avoids O(N^2) file rewrites during ACK and removes readings.jsonl cleanly when drained', () => {
    const buffer = new SimulatedLittleFsBuffer(tempRoot, 3000, 512 * 1024, 64 * 1024);
    buffer.begin();

    for (let i = 1; i <= 10; i++) {
      buffer.appendRecord({
        sample_id: makeSampleId(1, i),
        device_id: 'ESP32_01',
        temperature: 24.0,
        humidity: 50.0,
        light_intensity_lux: 200.0,
        timestamp: `2026-12-06T11:04:0${i % 10}Z`,
        boot_seq: 1,
        uptime_ms: i * 5000,
      });
    }

    for (let i = 1; i <= 9; i++) {
      expect(buffer.acknowledgeRecord(makeSampleId(1, i))).toBe(true);
    }

    // Zero full-file rewrites occurred during 9 acknowledgements!
    expect(buffer.fileRewriteCount).toBe(0);
    expect(buffer.getStats().pendingRecords).toBe(1);
    expect(buffer.getStats().readOffset).toBeGreaterThan(0);

    // Acknowledging the last record drains the queue and deletes readings.jsonl cleanly
    expect(buffer.acknowledgeRecord(makeSampleId(1, 10))).toBe(true);
    expect(buffer.getStats().pendingRecords).toBe(0);
    expect(buffer.getStats().readOffset).toBe(0);
    expect(fs.existsSync(path.join(tempRoot, 'buffer', 'readings.jsonl'))).toBe(false);
  });
});
