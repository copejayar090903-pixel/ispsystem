/**
 * Optical power budget math for Fiber Map splitters.
 *
 * FBT coupler loss chart (values from the FOBER International FBT coupler
 * loss chart). "value" is the split percentage of one output port and
 * "lossDb" is the insertion loss of that port.
 */

export type FbtLossPoint = { value: number; lossDb: number };

export const FBT_COUPLER_LOSS_TABLE: readonly FbtLossPoint[] = [
  { value: 5, lossDb: 12.4 },
  { value: 10, lossDb: 10.6 },
  { value: 15, lossDb: 8.8 },
  { value: 20, lossDb: 7.3 },
  { value: 25, lossDb: 6.1 },
  { value: 30, lossDb: 5.6 },
  { value: 35, lossDb: 4.9 },
  { value: 40, lossDb: 4.2 },
  { value: 45, lossDb: 3.5 },
  { value: 50, lossDb: 3.1 },
  { value: 55, lossDb: 2.8 },
  { value: 60, lossDb: 2.4 },
  { value: 65, lossDb: 2.1 },
  { value: 70, lossDb: 1.7 },
  { value: 75, lossDb: 1.4 },
  { value: 80, lossDb: 1.1 },
  { value: 85, lossDb: 0.7 },
  { value: 90, lossDb: 0.6 },
  { value: 95, lossDb: 0.4 },
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Loss (dB) for one FBT coupler output with the given split percentage.
 * Exact chart values are used first. Values between chart entries are
 * linearly interpolated.
 */
export function fbtCouplerLossDb(valuePercent: number): number | null {
  if (!Number.isFinite(valuePercent) || valuePercent < 5 || valuePercent > 95) return null;
  const exact = FBT_COUPLER_LOSS_TABLE.find((point) => point.value === valuePercent);
  if (exact) return exact.lossDb;
  let lower = FBT_COUPLER_LOSS_TABLE[0];
  let upper = FBT_COUPLER_LOSS_TABLE[FBT_COUPLER_LOSS_TABLE.length - 1];
  for (const point of FBT_COUPLER_LOSS_TABLE) {
    if (point.value < valuePercent) lower = point;
    if (point.value > valuePercent) {
      upper = point;
      break;
    }
  }
  const span = upper.value - lower.value;
  if (span <= 0) return lower.lossDb;
  const ratio = (valuePercent - lower.value) / span;
  return round1(lower.lossDb + (upper.lossDb - lower.lossDb) * ratio);
}

/**
 * Parse an FBT ratio note such as "50/50", "40/60" or "20/30/30/20" into
 * percentages. Returns null when the note is empty or not a ratio list.
 */
export function parseFbtRatio(ratio: string | null | undefined): number[] | null {
  if (!ratio) return null;
  const parts = ratio
    .split(/[\/,;|\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const values: number[] = [];
  for (const part of parts) {
    if (!/^\d+(?:\.\d+)?$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isFinite(value) || value <= 0 || value >= 100) return null;
    values.push(value);
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  // Accept "50/50" and "0.5/0.5" only when they read as percentages.
  if (total < 99 || total > 101) return null;
  return values;
}

export type SplitterLossInput = {
  outputCount: number;
  technology: string | null;
  ratio: string | null;
};

export type SplitterPortLoss = {
  portNumber: number;
  splitPercent: number | null;
  lossDb: number | null;
};

export type SplitterLoss = {
  basis: string;
  ports: SplitterPortLoss[];
};

/**
 * Per-port insertion loss for one splitter.
 * - FBT: loss comes from the coupler loss chart using the split percentage.
 * - PLC: ideal split loss 10*log10(outputs) (excess loss is not included).
 */
export function splitterPortLosses(input: SplitterLossInput): SplitterLoss {
  const count = Math.max(1, Math.trunc(input.outputCount) || 1);
  const tech = (input.technology ?? "").trim().toUpperCase();

  if (tech === "PLC") {
    const lossDb = round1(10 * Math.log10(count));
    return {
      basis: `PLC 1:${count} ideal`,
      ports: Array.from({ length: count }, (_, index) => ({
        portNumber: index + 1,
        splitPercent: round1(100 / count),
        lossDb,
      })),
    };
  }

  // FBT (also the default when the technology is not set).
  const ratios = parseFbtRatio(input.ratio);
  if (ratios && ratios.length === count) {
    return {
      basis: `FBT ${ratios.join("/")}`,
      ports: ratios.map((percent, index) => ({
        portNumber: index + 1,
        splitPercent: percent,
        lossDb: fbtCouplerLossDb(percent),
      })),
    };
  }
  if (count === 2) {
    const lossDb = fbtCouplerLossDb(50);
    return {
      basis: "FBT 50/50 (default)",
      ports: [1, 2].map((portNumber) => ({
        portNumber,
        splitPercent: 50,
        lossDb,
      })),
    };
  }
  const percent = 100 / count;
  const lossDb = fbtCouplerLossDb(percent);
  return {
    basis: `FBT even 1:${count}`,
    ports: Array.from({ length: count }, (_, index) => ({
      portNumber: index + 1,
      splitPercent: round1(percent),
      lossDb,
    })),
  };
}

export type SplitterPowerNode = {
  id: string;
  outputCount: number;
  technology: string | null;
  ratio: string | null;
  parentSplitterId?: string | null;
  parentPortNumber?: number | null;
};

export type SplitterPowerResult = {
  basis: string;
  /** Power that arrives at this splitter input (dBm). */
  inputDbm: number | null;
  ports: Array<{
    portNumber: number;
    splitPercent: number | null;
    lossDb: number | null;
    /** Power that leaves this port (dBm). */
    outputDbm: number | null;
  }>;
};

/**
 * Compute the expected power at every splitter input and output port.
 * Each splitter starts from the PON transmit power of its root splitter and
 * subtracts the loss of every port in the cascade chain.
 */
export function computeSplitterPowers(
  nodes: readonly SplitterPowerNode[],
  rootInputDbm: (splitterId: string) => number | null,
): Map<string, SplitterPowerResult> {
  const nodeById = new Map<string, SplitterPowerNode>();
  for (const node of nodes) nodeById.set(node.id, node);
  const lossById = new Map<string, SplitterLoss>();
  const getLoss = (node: SplitterPowerNode) => {
    let loss = lossById.get(node.id);
    if (!loss) {
      loss = splitterPortLosses({
        outputCount: node.outputCount,
        technology: node.technology,
        ratio: node.ratio,
      });
      lossById.set(node.id, loss);
    }
    return loss;
  };

  const result = new Map<string, SplitterPowerResult>();
  for (const node of nodes) {
    // Walk up to the root splitter (cycle-safe).
    const chain: Array<{ node: SplitterPowerNode; portUsedByChild: number | null }> = [];
    const seen = new Set<string>();
    let current: SplitterPowerNode | undefined = node;
    let portUsedByChild: number | null = null;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.unshift({ node: current, portUsedByChild });
      if (current.parentSplitterId) {
        portUsedByChild = current.parentPortNumber ?? null;
        current = nodeById.get(current.parentSplitterId);
      } else {
        current = undefined;
      }
    }
    const root = chain[0]?.node;
    let powerDbm = root ? rootInputDbm(root.id) : null;
    // Subtract each parent port loss along the chain down to this splitter input.
    for (let i = 0; i < chain.length - 1 && powerDbm !== null; i++) {
      const parent = chain[i];
      const portNumber = parent.portUsedByChild;
      if (portNumber === null) {
        powerDbm = null;
        break;
      }
      const portLoss = getLoss(parent.node).ports.find((p) => p.portNumber === portNumber);
      if (!portLoss || portLoss.lossDb === null) {
        powerDbm = null;
        break;
      }
      powerDbm = round1(powerDbm - portLoss.lossDb);
    }
    const ownLoss = getLoss(node);
    result.set(node.id, {
      basis: ownLoss.basis,
      inputDbm: powerDbm,
      ports: ownLoss.ports.map((port) => ({
        portNumber: port.portNumber,
        splitPercent: port.splitPercent,
        lossDb: port.lossDb,
        outputDbm:
          powerDbm !== null && port.lossDb !== null ? round1(powerDbm - port.lossDb) : null,
      })),
    });
  }
  return result;
}

export function formatDbm(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)} dBm`;
}
