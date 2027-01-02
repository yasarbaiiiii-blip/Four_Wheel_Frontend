import { parseCSVChunked } from '../chunkedParser';

function buildLargeCsv(rows: number): string {
  const lines = ['ID,Latitude,Longitude'];
  for (let i = 1; i <= rows; i += 1) {
    const lat = (12.97 + i * 0.00001).toFixed(6);
    const lon = (77.59 + i * 0.00001).toFixed(6);
    lines.push(`${i},${lat},${lon}`);
  }
  return lines.join('\n');
}

describe('parseCSVChunked', () => {
  const originalRIC = (global as any).requestIdleCallback;

  afterEach(() => {
    (global as any).requestIdleCallback = originalRIC;
  });

  it('parses a 4,253-row CSV without calling requestIdleCallback', async () => {
    const stalledRIC = jest.fn(() => {
      // Simulate RN 0.81 / Hermes Fabric where requestIdleCallback never fires
      return 1;
    });
    (global as any).requestIdleCallback = stalledRIC;

    const csv = buildLargeCsv(4253);
    const progressCalls: number[] = [];
    const waypoints = await parseCSVChunked(csv, 'NAVIA-1_CLUSTER-2_ordered.csv', {
      onProgress: (p) => progressCalls.push(p.progress),
    });

    expect(stalledRIC).not.toHaveBeenCalled();
    expect(waypoints).toHaveLength(4253);
    expect(waypoints[0].lat).toBeCloseTo(12.97001, 5);
    expect(waypoints[4252].lon).toBeCloseTo(77.63253, 5);
    expect(progressCalls[progressCalls.length - 1]).toBe(100);
  });

  it('rejects cleanly when a large CSV has an invalid row', async () => {
    const lines = ['ID,Latitude,Longitude'];
    for (let i = 1; i <= 1200; i += 1) {
      lines.push(i === 500 ? `${i},bad,77.59` : `${i},12.97,77.59`);
    }

    await expect(
      parseCSVChunked(lines.join('\n'), 'bad.csv'),
    ).rejects.toThrow(/Invalid coordinates/);
  });
});
