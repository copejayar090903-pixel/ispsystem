export type NocRange = "7d" | "30d" | "90d" | "12m";

export type RevenuePeriod = "daily" | "weekly" | "monthly" | "yearly";

export type HealthStatus = "healthy" | "warning" | "critical" | "neutral";

export type WorkflowStatus = "completed" | "pending" | "processing" | "failed";

export type AlertSeverity = "critical" | "warning" | "info" | "resolved";

export type NocOnuRow = {
  pon: string | null;
  onuId: string | null;
  serial: string | null;
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  signal: "ok" | "low" | "los" | "unknown";
};

export type NocOverview = {
  capturedAt: string;
  range: NocRange;
  subscribers: {
    total: number;
    active: number;
    disconnected: number;
    suspended: number;
    expired: number;
    newRegistrations: number;
    newChangePct: number | null;
    trend: number[];
  };
  financial: {
    revenueThisMonth: number;
    revenueLastMonth: number;
    revenueChangePct: number | null;
    collectedPayments: number;
    outstandingBalance: number;
    overdueInvoices: number;
    pendingPayments: number;
    pendingPaymentsAmount: number;
  };
  network: {
    onlinePppoe: number;
    offlineSubscribers: number;
    activeRouters: number;
    totalRouters: number;
    onlineOlts: number;
    totalOlts: number;
    onlineOnus: number;
    totalOnus: number;
    pppoeTrend: number[];
  };
  revenue: {
    period: RevenuePeriod;
    total: number;
    previousTotal: number;
    changePct: number | null;
    daily: number;
    weekly: number;
    monthly: number;
    annual: number;
    series: Array<{ label: string; revenue: number; pending: number }>;
  };
  mikrotik: {
    status: "online" | "offline" | "warning";
    name: string;
    ip: string | null;
    version: string;
    uptime: string;
    boardName: string;
    cpuLoad: number | null;
    memoryUsedPct: number | null;
    usedMemoryMb: number | null;
    totalMemoryMb: number | null;
    wanStatus: "up" | "down" | "unknown";
    wanInterfaces: Array<{
      name: string;
      running: boolean;
      rxMbps: number | null;
      txMbps: number | null;
    }>;
    rxMbps: number | null;
    txMbps: number | null;
    pppoeServerStatus: "active" | "inactive" | "unknown";
    activePppoeSessions: number | null;
    error: string | null;
  };
  olt: {
    status: "online" | "offline" | "not_configured";
    name: string;
    ip: string | null;
    source: "bridge" | "snmp" | null;
    ponPorts: Array<{
      pon: string;
      total: number;
      online: number;
      offline: number;
      los: number;
      avgRxDbm: number | null;
    }>;
    totalOnus: number | null;
    onlineOnus: number | null;
    offlineOnus: number | null;
    losOnus: number | null;
    lowSignalOnus: number | null;
    averageRxDbm: number | null;
    lastSync: string | null;
    lastReading: {
      capturedAt: string | null;
      totalOnus: number;
      averageRxDbm: number | null;
    } | null;
    error: string | null;
    onus: NocOnuRow[];
  };
  pppoe: {
    active: number;
    failedAttempts: number;
    disconnected: number;
    successRate: number | null;
    sessions: Array<{
      username: string;
      address: string;
      uptime: string;
      callerId: string | null;
      router: string;
      bytesIn: number;
      bytesOut: number;
    }>;
  };
  activity: Array<{
    id: string;
    kind:
      | "connected"
      | "disconnected"
      | "auth_failure"
      | "expired"
      | "reactivated"
      | "payment"
      | "system";
    label: string;
    target: string | null;
    timestamp: string;
    description: string;
  }>;
  usage: {
    totalDownloadBytes: number;
    totalUploadBytes: number;
    peakRxMbps: number | null;
    avgRxMbps: number | null;
    peakTxMbps: number | null;
    avgTxMbps: number | null;
    series: Array<{
      label: string;
      timestamp: string;
      rxMbps: number | null;
      txMbps: number | null;
    }>;
    topSubscribers: Array<{
      username: string;
      name: string | null;
      bytesIn: number;
      bytesOut: number;
      totalBytes: number;
    }>;
    historical: boolean;
  };
  billingWorkflow: Array<{
    key: string;
    label: string;
    status: WorkflowStatus;
    detail: string;
    updatedAt: string | null;
  }>;
  paymentTracking: {
    paidSubscriptions: number;
    pendingPayments: number;
    overdueAccounts: number;
    failedTransactions: number;
    collectionRate: number | null;
    pendingAmount: number;
    verifiedAmount: number;
  };
  plans: Array<{
    planName: string;
    subscribers: number;
    revenue: number;
    monthlyFee: number;
  }>;
  mostPopularPlan: { planName: string; subscribers: number } | null;
  alerts: Array<{
    id: string;
    severity: AlertSeverity;
    timestamp: string;
    target: string;
    description: string;
    status: "open" | "acknowledged" | "resolved" | "live";
    source: "database" | "live";
    type: string;
  }>;
  health: Array<{
    key: string;
    label: string;
    status: HealthStatus;
    detail: string;
  }>;
};
