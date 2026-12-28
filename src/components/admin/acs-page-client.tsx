"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  History,
  Link2,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { KpiCard } from "@/src/components/admin/kpi-card";
import { PageHeader } from "@/src/components/admin/page-header";
import { Badge } from "@/src/components/ui/badge";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/src/components/ui/card";
import { Input, Textarea } from "@/src/components/ui/input";
import { Select } from "@/src/components/ui/select";
import { cn } from "@/src/lib/utils";
import type { OltAcsScanResult } from "@/src/lib/olt-acs-scan";
import type {
  AcsActionRecord,
  AcsAdapterState,
  AcsCompatibility,
  AcsConnectionStatus,
  AcsDataModel,
  AcsDeviceDetail,
  AcsDeviceListItem,
  AcsDeviceListResponse,
  AcsOverview,
  AcsSyncResponse,
  AcsVendorProfile,
} from "@/src/lib/genieacs-types";

type ActiveTab = "devices" | "profiles" | "activity" | "guide" | "scan";

type GuidePlatform = "vsol-gpon" | "vsol-epon" | "cdata" | "manual";

const PROVISIONING_MATRIX: Array<{
  platform: string;
  protocol: string;
  autoPush: string;
  autoPushSupported: boolean;
  method: string;
}> = [
  {
    platform: "VSOL GPON (V1600G1 / G2 / GS)",
    protocol: "GPON OMCI",
    autoPush: "SUPPORTED",
    autoPushSupported: true,
    method: "Line Profile + Service Profile (TR069 tab, State: unlock)",
  },
  {
    platform: "VSOL EPON (V1600D4 / D8 / D16)",
    protocol: "IEEE 802.3ah OAM",
    autoPush: "CTC / VSOL ONLY",
    autoPushSupported: false,
    method: "CTC Remote Config (VSOL ONU) / DHCP Option 43 / 1-Time Manual",
  },
  {
    platform: "C-Data GPON (FD1608S / FD1616S)",
    protocol: "GPON OMCI",
    autoPush: "SUPPORTED",
    autoPushSupported: true,
    method: "Line Profile + Service Profile + TR069 Profile (Web GUI or CLI)",
  },
  {
    platform: "C-Data EPON (FD1104S / FD1208S)",
    protocol: "IEEE 802.3ah OAM",
    autoPush: "CTC / C-DATA ONLY",
    autoPushSupported: false,
    method: "ONU WAN Push (C-Data ONU) / DHCP Option 43 / 1-Time Manual",
  },
];

const GUIDE_PLATFORMS: Array<{ id: GuidePlatform; label: string }> = [
  { id: "vsol-gpon", label: "VSOL GPON (V1600G1 / G2 / GS)" },
  { id: "vsol-epon", label: "VSOL EPON (V1600D4 / D8 / D16)" },
  { id: "cdata", label: "C-Data (GPON & EPON)" },
  { id: "manual", label: "Manual ONU & MikroTik Option 43" },
];

type GuideCard = { title: string; items: string[] };

const GUIDE_CONTENT: Record<
  GuidePlatform,
  { intro: string; cards: GuideCard[]; note?: string }
> = {
  "vsol-gpon": {
    intro:
      "On VSOL GPON OLTs (V1600GS web UI), profiles live under Profile Configuration. A TR069 entry inside the Service Profile, or the per-ONU TR069 tab, sets the ACS URL on VSOL ONUs only. Other ONU brands must be set on the ONU web page.",
    cards: [
      {
        title: "Create / Verify Line Profile",
        items: [
          "Open OLT Web GUI → Profile Configuration → Line Profile.",
          "Select or create a profile (example: line_1).",
          "Add a T-CONT (index 1) and bind your DBA profile (example: dba_1 / max bandwidth).",
          "Add a GEM Port (example: gem_1) bound to T-CONT 1.",
          "Add a GEM Mapping: map your Internet VLAN (or Untagged if untagged PPPoE). If you use a separate TR-069 management VLAN, add a second GEM port + VLAN mapping for that VLAN.",
          "Click Submit.",
        ],
      },
      {
        title: "Create / Edit Service Profile + TR069 WAN",
        items: [
          "Open Profile Configuration → Service Profile → Add Profile (or select an existing HGU profile, example: srv_1).",
          "Configure VEIP: 1 (for router-mode HGU ONUs) and your LAN/ETH port count.",
          "Open the TR069 tab inside the Service Profile.",
          "Add a TR069 entry with VEIP ID 1, State unlock, ACS URL __ACS_URL__, Periodic Inform 60 to 300 seconds, and Tag disable (shared untagged/internet WAN) or enable + VLAN ID (dedicated management VLAN).",
          "Click Submit.",
        ],
      },
      {
        title: "Bind Profile to ONUs and Save",
        items: [
          "Open Profile Configuration → Bind Profile and bind Line Profile line_1 and Service Profile srv_1 to the ONUs.",
          "For new ONUs that auto-connect, open ONU Configuration → AutoLearn → ONU AutoBind and select the same profiles.",
          "Save with the Save button at the top-right of the page, or open System Configuration → Device Management → Config File → Save Configuration → Save. Unsaved settings are lost on OLT reboot.",
        ],
      },
      {
        title: "Mixed ONU Brands",
        items: [
          "The VSOL OLT pushes TR-069 only to VSOL ONUs. Do not expect other brands to get the ACS URL from the OLT.",
          "For a single VSOL ONU: open ONU Configuration → ONU AuthList → ONU List → Config → TR069. This uses private OMCI and works on VSOL ONUs only.",
          "For Huawei, ZTE, TP-Link, C-Data, FiberHome, Nokia and other brands: log in to the ONU web page with the admin account and look for TR-069, CWMP, Remote Management or ACS. Common menus: Huawei (Advanced Configuration → Maintenance or System Management → TR-069), ZTE (Administration → TR-069), VSOL / Syrotech / Netlink (Management → TR-069), TP-Link (Advanced → System Tools → CWMP Settings), C-Data (Management → Remote Management), FiberHome / Nokia (Administration or Management → TR-069).",
          "On every ONU: Enable TR-069, set ACS URL to __ACS_URL__, set Periodic Inform to 300 seconds, leave username and password empty, save, then reboot the ONU once if the old ACS URL stays.",
          "The ONU needs a WAN connection with Internet access (INTERNET or TR069_INTERNET) to reach the ACS. After 1 to 2 minutes, return to OLT TR-069 Auto-Scan and click Scan OLT & ACS. Devices are matched by serial number, so any brand shows as Reporting to ACS.",
        ],
      },
    ],
    note: "Note for Locked / Carrier-Flashed ONUs: If an ONU already has a WAN entry with Service Type set to INTERNET only (no TR069 binding), change that WAN Service Type to TR069_INTERNET once inside the ONU Web GUI. After that, the ACS profile takes over automatically. If a non-VSOL ONU has no TR-069 page, try DHCP Option 43 on your DHCP server (see the Manual ONU & MikroTik Option 43 tab).",
  },
  "vsol-epon": {
    intro:
      "VSOL EPON OLTs do not push TR-069 by OMCI. TR-069 works only with VSOL ONUs through CTC Remote Config, or with DHCP Option 43 / manual setup.",
    cards: [
      {
        title: "Provision ONUs on a VSOL EPON OLT",
        items: [
          "Log in to the OLT Web GUI and open the ONU configuration page for the target ONU.",
          "Use CTC Remote Config on a VSOL ONU to send the ACS URL and periodic inform interval (60 to 300 seconds).",
          "For other ONU brands, configure the TR-069 WAN manually in the ONU Web GUI, or use DHCP Option 43 on your DHCP server so the ONU can find the ACS.",
          "Save the OLT configuration, wait for the ONU to inform, then click Refresh + Auto-Link Clients.",
        ],
      },
    ],
  },
  cdata: {
    intro:
      "C-Data GPON OLTs push TR-069 by GPON OMCI. C-Data EPON OLTs use ONU WAN Push (C-Data ONU), DHCP Option 43, or a one-time manual setup.",
    cards: [
      {
        title: "C-Data GPON (FD1608S / FD1616S)",
        items: [
          "Open the Line Profile and confirm the T-CONT and GEM port settings for your Internet and management VLANs.",
          "Open the Service Profile and add a TR069 WAN with ACS URL __ACS_URL__ and Periodic Inform 60 to 300 seconds.",
          "Create the TR069 Profile in the OLT Web GUI or CLI and bind it to the Service Profile.",
          "Bind Line Profile and Service Profile to the ONUs, save the configuration, wait for inform, then click Refresh + Auto-Link Clients.",
        ],
      },
      {
        title: "C-Data EPON (FD1104S / FD1208S)",
        items: [
          "Open the ONU WAN Push page on the OLT and select the C-Data ONU model.",
          "Push a TR-069 WAN with the ACS URL, or use DHCP Option 43 / a one-time manual setup in the ONU Web GUI.",
          "Save the configuration, wait for the ONU to inform, then click Refresh + Auto-Link Clients.",
        ],
      },
    ],
  },
  manual: {
    intro:
      "Use this method for ONUs that do not accept OLT-pushed TR-069 settings, or when you manage the LAN side with MikroTik DHCP.",
    cards: [
      {
        title: "Configure the ONU manually",
        items: [
          "Log in to the ONU Web GUI and open the TR-069 / CWMP page.",
          "Set ACS URL to __ACS_URL__, add the ACS username and password only if GenieACS auth is enabled, and set Periodic Inform to 60 to 300 seconds.",
          "Save and reboot the ONU once if it keeps the old ACS URL.",
          "Wait for the inform, then click Refresh + Auto-Link Clients in this page.",
        ],
      },
      {
        title: "MikroTik DHCP Option 43",
        items: [
          "In MikroTik, open IP → DHCP Server → Options and add option 43 with the ACS URL value.",
          "Attach that option to the DHCP network that serves the ONUs.",
          "Renew the ONU DHCP lease so it receives the ACS URL, then wait for the inform.",
        ],
      },
    ],
  },
};

type BadgeVariant = "default" | "success" | "warning" | "danger" | "muted" | "info";

const CONNECTION_BADGE: Record<AcsConnectionStatus, { label: string; variant: BadgeVariant }> = {
  online: { label: "Online", variant: "success" },
  offline: { label: "Offline", variant: "danger" },
  stale: { label: "Stale", variant: "warning" },
  unknown: { label: "Unknown", variant: "muted" },
};

const COMPAT_BADGE: Record<AcsCompatibility, { label: string; variant: BadgeVariant }> = {
  compatible: { label: "Compatible", variant: "success" },
  partial: { label: "Partial", variant: "warning" },
  unsupported: { label: "Unsupported", variant: "danger" },
  unknown: { label: "Unknown", variant: "muted" },
};

const ADAPTER_BADGE: Record<AcsAdapterState, { label: string; variant: BadgeVariant }> = {
  connected: { label: "Connected", variant: "success" },
  mock: { label: "Mock Mode", variant: "info" },
  auth_failed: { label: "Auth Failed", variant: "danger" },
  timeout: { label: "Timeout", variant: "warning" },
  offline: { label: "Offline", variant: "danger" },
  unsupported: { label: "Unsupported", variant: "warning" },
  not_configured: { label: "Not Configured", variant: "muted" },
  error: { label: "Error", variant: "danger" },
};

const SUBMISSION_BADGE: Record<AcsActionRecord["submission_status"], BadgeVariant> = {
  pending: "warning",
  submitted: "info",
  failed: "danger",
};

const EXECUTION_BADGE: Record<AcsActionRecord["execution_status"], BadgeVariant> = {
  unknown: "muted",
  queued: "warning",
  completed: "success",
  fault: "danger",
  timeout: "danger",
};

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function deviceTitle(device: AcsDeviceListItem): string {
  const parts = [device.manufacturer, device.model].filter(Boolean).join(" ");
  return parts || device.product_class || device.serial_number || device.acs_device_id;
}

type ProfileDraft = {
  id?: string;
  vendor: string;
  model_pattern: string;
  data_model: AcsDataModel;
  supports_wifi: boolean;
  supports_reboot: boolean;
  supports_diagnostics: boolean;
  supports_firmware_upgrade: boolean;
  notes: string;
};

const EMPTY_PROFILE_DRAFT: ProfileDraft = {
  vendor: "",
  model_pattern: "*",
  data_model: "TR-098",
  supports_wifi: true,
  supports_reboot: true,
  supports_diagnostics: true,
  supports_firmware_upgrade: false,
  notes: "",
};

export function AcsPageClient() {
  const [tab, setTab] = useState<ActiveTab>("devices");
  const [overview, setOverview] = useState<AcsOverview | null>(null);
  const [devicesData, setDevicesData] = useState<AcsDeviceListResponse | null>(null);
  const [profiles, setProfiles] = useState<AcsVendorProfile[]>([]);
  const [migrationRequired, setMigrationRequired] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Device filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [compatFilter, setCompatFilter] = useState("all");
  const [page, setPage] = useState(1);

  // Detail drawer
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AcsDeviceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [paramSearch, setParamSearch] = useState("");

  // Remote action state
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [confirmWifi, setConfirmWifi] = useState(false);
  const [diagScope, setDiagScope] = useState<"full" | "wan" | "wifi">("full");

  // Profile modal/form state
  const [profileDraft, setProfileDraft] = useState<ProfileDraft | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);

  // Provisioning guide + OLT ACS scan
  const [guidePlatform, setGuidePlatform] = useState<GuidePlatform>("vsol-gpon");
  const [scanResult, setScanResult] = useState<OltAcsScanResult | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const loadOverview = useCallback(async (check = false) => {
    if (check) setChecking(true);
    try {
      const res = await fetch(`/api/acs/overview${check ? "?check=1" : ""}`, { cache: "no-store" });
      const json = await res.json();
      if (json.migrationRequired) setMigrationRequired(json.migrationRequired);
      if (!res.ok) {
        if (!json.migrationRequired) setError(json.error ?? "Failed to load ACS overview.");
        return;
      }
      setOverview(json as AcsOverview);
      if (!json.migrationRequired) setMigrationRequired(null);
      if (check && json.connectionCheck) {
        const state = json.connectionCheck.state as AcsAdapterState;
        const msg = json.connectionCheck.message ?? state;
        if (state === "connected" || state === "mock") toast.success(msg);
        else toast.error(msg);
      }
    } catch {
      setError("Failed to reach ACS overview endpoint.");
    } finally {
      if (check) setChecking(false);
    }
  }, []);

  const loadDevices = useCallback(async () => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", "25");
    if (search.trim()) params.set("search", search.trim());
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (compatFilter !== "all") params.set("compatibility", compatFilter);

    try {
      const res = await fetch(`/api/acs/devices?${params.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (json.migrationRequired) setMigrationRequired(json.migrationRequired);
      if (!res.ok) {
        if (!json.migrationRequired) setError(json.error ?? "Failed to load ACS devices.");
        return;
      }
      setDevicesData(json as AcsDeviceListResponse);
    } catch {
      setError("Failed to load ACS devices.");
    }
  }, [page, search, statusFilter, compatFilter]);

  const loadProfiles = useCallback(async () => {
    try {
      const res = await fetch("/api/acs/profiles", { cache: "no-store" });
      const json = await res.json();
      if (json.migrationRequired) setMigrationRequired(json.migrationRequired);
      if (!res.ok) return;
      setProfiles((json.profiles ?? []) as AcsVendorProfile[]);
    } catch {
      // non-fatal until user opens profiles tab
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setError(null);
    await Promise.all([loadOverview(false), loadDevices(), loadProfiles()]);
    setLoading(false);
  }, [loadOverview, loadDevices, loadProfiles]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const openDeviceDetail = useCallback(async (id: string) => {
    setSelectedDeviceId(id);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setConfirmReboot(false);
    setConfirmWifi(false);
    setWifiSsid("");
    setWifiPassword("");
    setParamSearch("");
    try {
      const res = await fetch(`/api/acs/devices/${id}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setDetailError(json.error ?? "Failed to load device details.");
        return;
      }
      const next = json as AcsDeviceDetail;
      setDetail(next);
      setWifiSsid(next.discovered.wifiSsid ?? next.device.wifi_ssid ?? "");
    } catch {
      setDetailError("Network error while loading device details.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleOltScan = async () => {
    setScanLoading(true);
    setScanError(null);
    try {
      const res = await fetch("/api/acs/olt-scan", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setScanResult(null);
        setScanError(json.error ?? "OLT ACS scan failed.");
        return;
      }
      const result = json as OltAcsScanResult;
      setScanResult(result);
      toast.success(`Scanned ${result.totals.onus} ONU(s): ${result.totals.enrolled} report to ACS.`);
    } catch {
      setScanError("Failed to reach the OLT ACS scan endpoint.");
    } finally {
      setScanLoading(false);
    }
  };

  const acsInformUrl = overview?.acsInformUrl ?? null;

  const copyAcsUrl = async () => {
    if (!acsInformUrl) {
      toast.error("Set GENIEACS_ACS_URL to show the ACS inform URL.");
      return;
    }
    try {
      await navigator.clipboard.writeText(acsInformUrl);
      setCopiedUrl(true);
      toast.success("ACS inform URL copied.");
      window.setTimeout(() => setCopiedUrl(false), 1500);
    } catch {
      toast.error("Could not copy the ACS URL.");
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch("/api/acs/sync", { method: "POST" });
      const json = (await res.json()) as AcsSyncResponse & { error?: string; migrationRequired?: string };
      if (json.migrationRequired) {
        setMigrationRequired(json.migrationRequired);
        toast.error("Database migration required before syncing ACS devices.");
        return;
      }
      if (!res.ok) {
        toast.error(json.error ?? "ACS sync failed.");
        return;
      }
      toast.success(
        `Synced ${json.fetched} device(s) (${json.created} new, ${json.updated} updated, ${json.linkedCustomers} linked).`,
      );
      await refreshAll();
    } catch {
      toast.error("Failed to trigger ACS sync.");
    } finally {
      setSyncing(false);
    }
  };

  const handleReboot = async () => {
    if (!detail || !confirmReboot) return;
    setActionBusy("reboot");
    try {
      const res = await fetch(`/api/acs/devices/${detail.device.id}/reboot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "Reboot request failed.");
      } else {
        toast.success(json.message ?? "Reboot task submitted.");
        setConfirmReboot(false);
        await openDeviceDetail(detail.device.id);
        await loadOverview(false);
      }
    } catch {
      toast.error("Failed to send reboot request.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleWifiUpdate = async () => {
    if (!detail || !confirmWifi) return;
    const ssid = wifiSsid.trim();
    const password = wifiPassword;
    if (!ssid && !password) {
      toast.error("Enter a new SSID or password.");
      return;
    }
    setActionBusy("wifi");
    try {
      const res = await fetch(`/api/acs/devices/${detail.device.id}/wifi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          ...(ssid ? { ssid } : {}),
          ...(password ? { password } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "Wi-Fi update failed.");
      } else {
        toast.success(json.message ?? "Wi-Fi update task submitted.");
        setConfirmWifi(false);
        setWifiPassword("");
        await openDeviceDetail(detail.device.id);
        await loadDevices();
        await loadOverview(false);
      }
    } catch {
      toast.error("Failed to send Wi-Fi update.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleDiagnostics = async () => {
    if (!detail) return;
    setActionBusy("diagnostics");
    try {
      const res = await fetch(`/api/acs/devices/${detail.device.id}/diagnostics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: diagScope }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "Diagnostics request failed.");
      } else {
        toast.success(json.message ?? "Diagnostics task submitted.");
        await openDeviceDetail(detail.device.id);
        await loadOverview(false);
      }
    } catch {
      toast.error("Failed to run diagnostics.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveProfile = async () => {
    if (!profileDraft) return;
    if (!profileDraft.vendor.trim()) {
      toast.error("Vendor name is required.");
      return;
    }
    setProfileSaving(true);
    try {
      const isEdit = Boolean(profileDraft.id);
      const res = await fetch("/api/acs/profiles", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { id: profileDraft.id } : {}),
          vendor: profileDraft.vendor.trim(),
          model_pattern: profileDraft.model_pattern.trim() || "*",
          data_model: profileDraft.data_model,
          supports_wifi: profileDraft.supports_wifi,
          supports_reboot: profileDraft.supports_reboot,
          supports_diagnostics: profileDraft.supports_diagnostics,
          supports_firmware_upgrade: profileDraft.supports_firmware_upgrade,
          notes: profileDraft.notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "Could not save vendor profile.");
        return;
      }
      toast.success(isEdit ? "Vendor profile updated." : "Vendor profile created.");
      setProfileDraft(null);
      await loadProfiles();
      await loadOverview(false);
    } catch {
      toast.error("Failed to save vendor profile.");
    } finally {
      setProfileSaving(false);
    }
  };

  const handleDeleteProfile = async (profile: AcsVendorProfile) => {
    if (!window.confirm(`Delete vendor profile "${profile.vendor} ${profile.model_pattern} (${profile.data_model})"?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/acs/profiles?id=${encodeURIComponent(profile.id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "Failed to delete profile.");
        return;
      }
      toast.success("Vendor profile deleted.");
      await loadProfiles();
      await loadOverview(false);
    } catch {
      toast.error("Failed to delete profile.");
    }
  };

  const filteredParameters = useMemo(() => {
    if (!detail) return [];
    const entries = Object.entries(detail.device.parameters ?? {});
    const q = paramSearch.trim().toLowerCase();
    const filtered = q
      ? entries.filter(([key, val]) => key.toLowerCase().includes(q) || String(val).toLowerCase().includes(q))
      : entries;
    return filtered.sort(([a], [b]) => a.localeCompare(b));
  }, [detail, paramSearch]);

  const counts = overview?.counts ?? {
    total: 0,
    online: 0,
    offline: 0,
    stale: 0,
    unknown: 0,
    compatible: 0,
    partial: 0,
    unsupported: 0,
    compatibilityUnknown: 0,
    linkedCustomers: 0,
  };

  const adapter = overview?.adapter;
  const effectiveBadge = adapter
    ? adapter.mode === "mock"
      ? ADAPTER_BADGE.mock
      : adapter.configured
        ? ADAPTER_BADGE.connected
        : ADAPTER_BADGE.not_configured
    : null;
  const checkBadge = overview?.connectionCheck ? ADAPTER_BADGE[overview.connectionCheck.state] : null;
  const activeGuide = GUIDE_CONTENT[guidePlatform];
  const acsUrlLabel = acsInformUrl ?? "[set GENIEACS_ACS_URL]"

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="TR-069 / ACS Management"
        description="Monitor the GenieACS fleet, auto-link clients, follow the OLT provisioning guide, and scan OLT ONUs for TR-069 enrollment."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void loadOverview(true)} disabled={checking}>
              {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
              Check Connection
            </Button>
            <Button variant="outline" size="sm" onClick={() => void refreshAll()} disabled={loading}>
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
              Refresh
            </Button>
            <Button size="sm" onClick={() => void handleSync()} disabled={syncing || Boolean(migrationRequired)}>
              {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
              Auto-Link Clients
            </Button>
          </>
        }
      />

      {migrationRequired ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <p className="font-semibold">Database migration required</p>
            <p className="text-xs leading-relaxed">
              The GenieACS tables are not yet present in Supabase. Run{" "}
              <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-500/20">
                {migrationRequired}
              </code>{" "}
              (after migration 001) in the Supabase SQL Editor, then click Refresh.
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Adapter status bar */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
              <Server className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  GenieACS NBI Adapter
                </span>
                {effectiveBadge ? <Badge variant={effectiveBadge.variant}>{effectiveBadge.label}</Badge> : null}
                {checkBadge ? <Badge variant={checkBadge.variant}>Check: {checkBadge.label}</Badge> : null}
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {adapter
                  ? `Requested: ${adapter.requestedMode} · Host: ${adapter.baseUrlHost ?? "not set (mock mode)"} · Auth: ${adapter.hasAuth ? "configured" : "none"} · Timeout: ${adapter.timeoutMs} ms`
                  : "Loading adapter status..."}
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-slate-500 dark:text-slate-400">
            <p>Last sync: {formatDateTime(overview?.lastSyncAt)}</p>
            <p>Vendor profiles: {overview?.profileCount ?? profiles.length}</p>
          </div>
        </CardContent>
      </Card>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="ACS Devices"
          value={counts.total}
          detail={`${counts.stale} stale · ${counts.unknown} unknown`}
          icon={Cpu}
          tone="blue"
        />
        <KpiCard
          label="Online / Offline"
          value={`${counts.online} / ${counts.offline}`}
          detail="Based on last TR-069 inform"
          icon={Wifi}
          tone={counts.offline > 0 ? "amber" : "emerald"}
        />
        <KpiCard
          label="TR-069 Compatible"
          value={counts.compatible}
          detail={`${counts.partial} partial · ${counts.unsupported} unsupported`}
          icon={CheckCircle2}
          tone="violet"
        />
        <KpiCard
          label="Linked Subscribers"
          value={counts.linkedCustomers}
          detail={counts.total > 0 ? `${Math.round((counts.linkedCustomers / counts.total) * 100)}% matched` : "No devices synced"}
          icon={Link2}
          tone="emerald"
        />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        {(
          [
            { id: "devices", label: "ONU Fleet & ACS Settings", icon: Cpu, count: counts.total },
            { id: "profiles", label: "Vendor Profiles", icon: SlidersHorizontal, count: profiles.length },
            { id: "activity", label: "Tasks & Events", icon: History, count: (overview?.recentActions.length ?? 0) + (overview?.recentEvents.length ?? 0) },
            { id: "guide", label: "OLT Profile Line & Setup Guide", icon: BookOpen, count: undefined },
            { id: "scan", label: "OLT TR-069 Auto-Scan", icon: ScanLine, count: undefined },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition",
                active
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white",
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
              {typeof item.count === "number" ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                    active ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
                  )}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB: DEVICES */}
      {tab === "devices" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Synced ACS Devices</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Serial, model, SSID, IP..."
                  className="h-9 w-56 pl-9"
                />
              </div>
              <Select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-36"
              >
                <option value="all">All statuses</option>
                <option value="online">Online</option>
                <option value="offline">Offline</option>
                <option value="stale">Stale</option>
                <option value="unknown">Unknown</option>
              </Select>
              <Select
                value={compatFilter}
                onChange={(e) => {
                  setCompatFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-40"
              >
                <option value="all">All compatibility</option>
                <option value="compatible">Compatible</option>
                <option value="partial">Partial</option>
                <option value="unsupported">Unsupported</option>
                <option value="unknown">Unknown</option>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-sm">
                <thead className="border-y border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
                  <tr>
                    <th className="px-4 py-3">Device / Serial</th>
                    <th className="px-4 py-3">Model</th>
                    <th className="px-4 py-3">ACS Status</th>
                    <th className="px-4 py-3">TR-069 Compat</th>
                    <th className="px-4 py-3">GPON Status</th>
                    <th className="px-4 py-3">Subscriber</th>
                    <th className="px-4 py-3">WAN / Wi-Fi</th>
                    <th className="px-4 py-3">Last Inform</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                        <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-blue-600" />
                        Loading ACS devices...
                      </td>
                    </tr>
                  ) : !devicesData || devicesData.devices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                        <Radio className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                        <p className="font-medium text-slate-700 dark:text-slate-200">No ACS devices synced yet</p>
                        <p className="mt-1 text-xs">
                          {migrationRequired
                            ? "Run the Phase 1 SQL migration first."
                            : "Click Sync Devices to pull devices from GenieACS (or mock mode)."}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    devicesData.devices.map((device) => {
                      const conn = CONNECTION_BADGE[device.connection_status] ?? CONNECTION_BADGE.unknown;
                      const compat = COMPAT_BADGE[device.compatibility_status] ?? COMPAT_BADGE.unknown;
                      return (
                        <tr
                          key={device.id}
                          className="transition hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                        >
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900 dark:text-white">{deviceTitle(device)}</p>
                            <p className="font-mono text-[11px] text-slate-500">{device.serial_number ?? device.acs_device_id}</p>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="info">{device.data_model ?? "Unknown"}</Badge>
                            {device.firmware_version ? (
                              <p className="mt-1 text-[11px] text-slate-500">FW {device.firmware_version}</p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={conn.variant}>{conn.label}</Badge>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={compat.variant}>{compat.label}</Badge>
                          </td>
                          <td className="px-4 py-3">
                            {device.gpon ? (
                              <div className="text-xs">
                                <span className="font-medium capitalize text-slate-700 dark:text-slate-200">
                                  {device.gpon.status ?? "unknown"}
                                </span>
                                <p className="text-[11px] text-slate-500">
                                  {device.gpon.rx_power !== null ? `RX ${device.gpon.rx_power.toFixed(2)} dBm` : "No RX data"}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">Not linked</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {device.customer ? (
                              <div className="text-xs">
                                <Link
                                  href="/admin/customers"
                                  className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                                >
                                  {device.customer.full_name ?? device.customer.pppoe_username ?? "Subscriber"}
                                </Link>
                                <p className="text-[11px] text-slate-500">{device.customer.pppoe_username ?? device.customer.account_number ?? "—"}</p>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">Unlinked</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <p className="font-mono text-slate-700 dark:text-slate-300">{device.wan_ip ?? "—"}</p>
                            <p className="text-slate-500">{device.wifi_ssid ?? "—"}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500">
                            {formatDateTime(device.last_inform)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void openDeviceDetail(device.id)}
                            >
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {devicesData && devicesData.totalPages > 1 ? (
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-slate-800">
                <span>
                  Page {devicesData.page} of {devicesData.totalPages} ({devicesData.total} devices)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= devicesData.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* TAB: VENDOR PROFILES */}
      {tab === "profiles" ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Define TR-098 / TR-181 capability profiles for mixed ONU/ONT brands (VSOL, Huawei, ZTE, FiberHome).
            </p>
            <Button
              size="sm"
              onClick={() => setProfileDraft({ ...EMPTY_PROFILE_DRAFT })}
              disabled={Boolean(migrationRequired)}
            >
              <Plus className="h-4 w-4" />
              Add Profile
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {profiles.map((profile) => (
              <Card key={profile.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {profile.vendor} <span className="font-normal text-slate-500">({profile.model_pattern})</span>
                      </h3>
                      <Badge variant="info" className="mt-1">
                        {profile.data_model}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() =>
                          setProfileDraft({
                            id: profile.id,
                            vendor: profile.vendor,
                            model_pattern: profile.model_pattern,
                            data_model: profile.data_model,
                            supports_wifi: profile.supports_wifi,
                            supports_reboot: profile.supports_reboot,
                            supports_diagnostics: profile.supports_diagnostics,
                            supports_firmware_upgrade: profile.supports_firmware_upgrade,
                            notes: profile.notes ?? "",
                          })
                        }
                        aria-label="Edit profile"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-rose-600 hover:text-rose-700"
                        onClick={() => void handleDeleteProfile(profile)}
                        aria-label="Delete profile"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <Badge variant={profile.supports_wifi ? "success" : "muted"}>Wi-Fi</Badge>
                    <Badge variant={profile.supports_reboot ? "success" : "muted"}>Reboot</Badge>
                    <Badge variant={profile.supports_diagnostics ? "success" : "muted"}>Diagnostics</Badge>
                    <Badge variant={profile.supports_firmware_upgrade ? "success" : "muted"}>Firmware</Badge>
                  </div>
                  {profile.notes ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{profile.notes}</p>
                  ) : null}
                  <p className="text-[11px] text-slate-400">
                    {profile.mappings?.length ?? 0} custom parameter mapping(s)
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
          {profiles.length === 0 && !loading ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-slate-500">
                {migrationRequired
                  ? "Run the Phase 1 migration to enable vendor profiles."
                  : "No vendor profiles found."}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* TAB: OLT PROVISIONING GUIDE */}
      {tab === "guide" ? (
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  ACS Inform URL
                </span>
                {acsInformUrl ? (
                  <code className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs text-slate-800 dark:bg-slate-900 dark:text-slate-100">
                    {acsInformUrl}
                  </code>
                ) : (
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    Not set. Add GENIEACS_ACS_URL to the server environment.
                  </span>
                )}
                <Button variant="outline" size="sm" onClick={() => void copyAcsUrl()} disabled={!acsInformUrl}>
                  {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy
                </Button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Periodic Inform Interval: <strong>60 to 300 seconds</strong> · Username / Password: leave
                blank unless GenieACS auth is enabled
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>OLT Compatibility Quick Matrix</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead className="border-y border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
                    <tr>
                      <th className="px-4 py-3">OLT Platform</th>
                      <th className="px-4 py-3">Protocol</th>
                      <th className="px-4 py-3">OLT Auto-Push TR-069</th>
                      <th className="px-4 py-3">Best Provisioning Method</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {PROVISIONING_MATRIX.map((row) => (
                      <tr key={row.platform}>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {row.platform}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">{row.protocol}</td>
                        <td className="px-4 py-3">
                          <Badge variant={row.autoPushSupported ? "success" : "muted"}>{row.autoPush}</Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">{row.method}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-wrap gap-2">
            {GUIDE_PLATFORMS.map((platform) => (
              <button
                key={platform.id}
                type="button"
                onClick={() => setGuidePlatform(platform.id)}
                className={cn(
                  "rounded-xl border px-3 py-2 text-xs font-semibold transition",
                  guidePlatform === platform.id
                    ? "border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-400/60 dark:bg-blue-500/10 dark:text-blue-300"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-900",
                )}
              >
                {platform.label}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-relaxed text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
            <strong>Full Auto-Provisioning (GPON OMCI):</strong> On VSOL GPON OLTs, creating a Line Profile
            and adding a TR069 entry inside the Service Profile automatically pushes the ACS URL to compatible
            ONUs (Huawei HG8041X6-10, HG8145V5, ZTE F660P, VSOL GPON) without visiting each subscriber.
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300">{activeGuide.intro}</p>

          <div className="grid gap-4 lg:grid-cols-2">
            {activeGuide.cards.map((card, index) => (
              <Card key={card.title}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    {card.title}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600 dark:text-slate-300">
                    {card.items.map((item) => (
                      <li key={item}>{item.replace("__ACS_URL__", acsUrlLabel)}</li>
                    ))}
                  </ol>
                </CardContent>
              </Card>
            ))}
          </div>

          {activeGuide.note ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
              {activeGuide.note}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB: OLT TR-069 AUTO-SCAN */}
      {tab === "scan" ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ScanLine className="h-4 w-4 text-blue-600" />
              OLT Login &amp; TR-069 Enrollment Scanner
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              The server logs in to the OLT over SNMP, lists all ONUs, and compares their serial numbers with
              the devices that report to GenieACS. A match means the ONU is enrolled in your ACS. The scan is
              read-only; it never changes OLT or ONU settings.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => void handleOltScan()} disabled={scanLoading}>
                {scanLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
                {scanLoading ? "Scanning OLT..." : "Scan OLT & ACS"}
              </Button>
              {acsInformUrl ? (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Expected ACS URL:{" "}
                  <code className="font-mono text-slate-700 dark:text-slate-200">{acsInformUrl}</code>
                </span>
              ) : null}
            </div>

            {scanError ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{scanError}</span>
              </div>
            ) : null}

            {scanResult ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ["ONUs on OLT", String(scanResult.totals.onus)],
                    ["Reporting to ACS", String(scanResult.totals.enrolled)],
                    ["Not enrolled", String(scanResult.totals.notEnrolled)],
                    ["Online on OLT", `${scanResult.totals.online} / ${scanResult.totals.offline} offline`],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40"
                    >
                      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
                      <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">{value}</p>
                    </div>
                  ))}
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
                  <table className="w-full min-w-[980px] text-left text-sm">
                    <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
                      <tr>
                        <th className="px-4 py-3">PON / ONU</th>
                        <th className="px-4 py-3">Serial / Subscriber</th>
                        <th className="px-4 py-3">OLT Status</th>
                        <th className="px-4 py-3">RX Power</th>
                        <th className="px-4 py-3">ACS Enrollment</th>
                        <th className="px-4 py-3">Last Inform</th>
                        <th className="px-4 py-3">Reported ACS URL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {scanResult.rows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                            The OLT returned no ONUs. Check the OLT connection and try again.
                          </td>
                        </tr>
                      ) : (
                        scanResult.rows.map((row) => (
                          <tr key={`${row.pon}:${row.onuId}:${row.serial}`}>
                            <td className="px-4 py-3 font-mono text-xs text-slate-700 dark:text-slate-200">
                              {row.pon ?? "—"} / {row.onuId ?? "—"}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs text-slate-900 dark:text-white">{row.serial ?? "—"}</p>
                              {row.customerName ? (
                                <p className="text-[11px] text-slate-500">{row.customerName}</p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={row.oltStatus === "online" ? "success" : row.oltStatus === "los" ? "danger" : "muted"}>
                                {row.oltStatus === "online" ? "Online" : row.oltStatus === "los" ? "LOS" : "Offline"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                              {row.rxPowerDbm !== null ? `${row.rxPowerDbm.toFixed(2)} dBm` : "—"}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={row.acsEnrolled ? "success" : "warning"}>
                                {row.acsEnrolled ? "Reporting to ACS" : "Not enrolled"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {formatDateTime(row.acsLastInform)}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {row.acsUrl ? (
                                <span className="break-all font-mono">{row.acsUrl}</span>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-slate-500">
                  Scanned {formatDateTime(scanResult.scannedAt)} from {scanResult.oltSource === "bridge" ? "the OLT bridge" : "SNMP"}
                  {scanResult.oltIp ? ` (${scanResult.oltIp})` : ""}. ONUs are matched to GenieACS by serial number.
                </p>
              </div>
            ) : !scanLoading ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click "Scan OLT & ACS" to list the ONUs and check which ones report to GenieACS.
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* TAB: ACTIVITY & TASKS */}
      {tab === "activity" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Recent Remote Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {!overview || overview.recentActions.length === 0 ? (
                <p className="text-sm text-slate-500">No remote actions submitted yet.</p>
              ) : (
                overview.recentActions.map((action) => (
                  <div
                    key={action.id}
                    className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {action.action_type} · {action.device_label ?? action.acs_device_id}
                      </span>
                      <div className="flex gap-1.5">
                        <Badge variant={SUBMISSION_BADGE[action.submission_status]}>
                          Submit: {action.submission_status}
                        </Badge>
                        <Badge variant={EXECUTION_BADGE[action.execution_status]}>
                          Exec: {action.execution_status}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-slate-500">
                      {formatDateTime(action.requested_at)}
                      {action.requested_by ? ` · by ${action.requested_by}` : ""}
                    </p>
                    {action.error_message ? (
                      <p className="mt-1 text-rose-600">{action.error_message}</p>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent Device Events</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {!overview || overview.recentEvents.length === 0 ? (
                <p className="text-sm text-slate-500">No ACS events recorded yet.</p>
              ) : (
                overview.recentEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {ev.event_type} · {ev.device_label ?? ev.acs_device_id}
                      </span>
                      <span className="text-slate-400">{formatDateTime(ev.occurred_at)}</span>
                    </div>
                    {ev.message ? <p className="mt-1 text-slate-600 dark:text-slate-300">{ev.message}</p> : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* PROFILE MODAL */}
      {profileDraft ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-950">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {profileDraft.id ? "Edit Vendor Profile" : "Add Vendor Profile"}
              </h3>
              <Button variant="ghost" size="icon" onClick={() => setProfileDraft(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Vendor</label>
                  <Input
                    value={profileDraft.vendor}
                    onChange={(e) => setProfileDraft({ ...profileDraft, vendor: e.target.value })}
                    placeholder="VSOL, Huawei, ZTE..."
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Model Pattern</label>
                  <Input
                    value={profileDraft.model_pattern}
                    onChange={(e) => setProfileDraft({ ...profileDraft, model_pattern: e.target.value })}
                    placeholder="*"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">TR-069 Data Model</label>
                <Select
                  value={profileDraft.data_model}
                  onChange={(e) =>
                    setProfileDraft({ ...profileDraft, data_model: e.target.value as AcsDataModel })
                  }
                >
                  <option value="TR-098">TR-098 (InternetGatewayDevice)</option>
                  <option value="TR-181">TR-181 (Device)</option>
                  <option value="hybrid">Hybrid</option>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                {(
                  [
                    ["supports_wifi", "Supports Wi-Fi"],
                    ["supports_reboot", "Supports Reboot"],
                    ["supports_diagnostics", "Supports Diagnostics"],
                    ["supports_firmware_upgrade", "Supports Firmware Upgrade"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800">
                    <input
                      type="checkbox"
                      checked={profileDraft[key]}
                      onChange={(e) => setProfileDraft({ ...profileDraft, [key]: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Notes</label>
                <Textarea
                  value={profileDraft.notes}
                  onChange={(e) => setProfileDraft({ ...profileDraft, notes: e.target.value })}
                  placeholder="Optional firmware compatibility notes"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setProfileDraft(null)}>
                Cancel
              </Button>
              <Button onClick={() => void handleSaveProfile()} disabled={profileSaving}>
                {profileSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save Profile
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* DEVICE DETAIL DRAWER */}
      {selectedDeviceId ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-sm">
          <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
                  {detail ? deviceTitle(detail.device) : "Device Details"}
                </h2>
                <p className="truncate font-mono text-[11px] text-slate-500">
                  {detail?.device.acs_device_id ?? selectedDeviceId}
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setSelectedDeviceId(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {detailLoading ? (
                <div className="flex items-center justify-center py-16 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-blue-600" />
                  Loading device details...
                </div>
              ) : detailError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {detailError}
                </div>
              ) : detail ? (
                <>
                  {/* Status badges */}
                  <div className="flex flex-wrap gap-2">
                    <Badge variant={CONNECTION_BADGE[detail.device.connection_status].variant}>
                      ACS: {CONNECTION_BADGE[detail.device.connection_status].label}
                    </Badge>
                    <Badge variant={COMPAT_BADGE[detail.device.compatibility_status].variant}>
                      Compatibility: {COMPAT_BADGE[detail.device.compatibility_status].label}
                    </Badge>
                    <Badge variant="info">{detail.discovered.dataModel ?? detail.device.data_model ?? "Unknown Model"}</Badge>
                    {detail.profile ? (
                      <Badge variant="muted">Profile: {detail.profile.vendor} ({detail.profile.model_pattern})</Badge>
                    ) : null}
                  </div>

                  {detail.taskRefreshError ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                      Could not refresh task results from GenieACS: {detail.taskRefreshError}
                    </div>
                  ) : null}

                  {/* Summary grid */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      ["Manufacturer", detail.device.manufacturer ?? "—"],
                      ["Model / Product Class", detail.device.model ?? detail.device.product_class ?? "—"],
                      ["Serial Number", detail.device.serial_number ?? "—"],
                      ["Firmware", detail.device.firmware_version ?? "—"],
                      ["WAN IP / Status", `${detail.device.wan_ip ?? "—"} (${detail.device.wan_status ?? "unknown"})`],
                      ["Wi-Fi SSID", detail.device.wifi_ssid ?? "—"],
                      ["Last Inform", formatDateTime(detail.device.last_inform)],
                      ["GPON ONU", detail.device.gpon ? `${detail.device.gpon.status ?? "unknown"} · RX ${detail.device.gpon.rx_power ?? "—"} dBm` : "Not linked"],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
                        <p className="text-[11px] font-medium text-slate-500">{label}</p>
                        <p className="mt-0.5 truncate text-sm font-semibold text-slate-900 dark:text-white">{value}</p>
                      </div>
                    ))}
                  </div>

                  {/* Remote Controls */}
                  <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                      <Activity className="h-4 w-4 text-blue-600" />
                      Remote Controls
                    </h3>

                    {/* Diagnostics */}
                    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-900/50">
                      <Select
                        value={diagScope}
                        onChange={(e) => setDiagScope(e.target.value as "full" | "wan" | "wifi")}
                        className="h-9 w-36"
                      >
                        <option value="full">Full scope</option>
                        <option value="wan">WAN only</option>
                        <option value="wifi">Wi-Fi only</option>
                      </Select>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDiagnostics()}
                        disabled={actionBusy !== null || (detail.profile !== null && !detail.profile.supports_diagnostics)}
                      >
                        {actionBusy === "diagnostics" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />}
                        Run Diagnostics
                      </Button>
                    </div>

                    {/* Wi-Fi Settings */}
                    <div className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-900/50">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Wi-Fi Settings</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input
                          value={wifiSsid}
                          onChange={(e) => setWifiSsid(e.target.value)}
                          placeholder="New SSID"
                          disabled={!detail.discovered.wifiPaths.ssidPath}
                        />
                        <Input
                          type="password"
                          value={wifiPassword}
                          onChange={(e) => setWifiPassword(e.target.value)}
                          placeholder="New password (min 8 chars)"
                          disabled={!detail.discovered.wifiPaths.passwordPath}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        SSID path: {detail.discovered.wifiPaths.ssidPath ?? "not discovered"} · Password path:{" "}
                        {detail.discovered.wifiPaths.passwordPath ?? "not discovered"}
                      </p>
                      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={confirmWifi}
                          onChange={(e) => setConfirmWifi(e.target.checked)}
                        />
                        Confirm disruptive Wi-Fi change (connected clients may disconnect)
                      </label>
                      <Button
                        size="sm"
                        onClick={() => void handleWifiUpdate()}
                        disabled={
                          actionBusy !== null ||
                          !confirmWifi ||
                          (detail.profile !== null && !detail.profile.supports_wifi)
                        }
                      >
                        {actionBusy === "wifi" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
                        Update Wi-Fi
                      </Button>
                    </div>

                    {/* Reboot */}
                    <div className="space-y-2 rounded-xl border border-rose-200/70 bg-rose-50/50 p-3 dark:border-rose-500/20 dark:bg-rose-500/5">
                      <label className="flex items-center gap-2 text-xs text-rose-800 dark:text-rose-200">
                        <input
                          type="checkbox"
                          checked={confirmReboot}
                          onChange={(e) => setConfirmReboot(e.target.checked)}
                        />
                        Confirm remote reboot (subscriber loses internet temporarily)
                      </label>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void handleReboot()}
                        disabled={
                          actionBusy !== null ||
                          !confirmReboot ||
                          (detail.profile !== null && !detail.profile.supports_reboot)
                        }
                      >
                        {actionBusy === "reboot" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                        Reboot Device
                      </Button>
                    </div>
                  </div>

                  {/* Discovered Parameters */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Parameters ({filteredParameters.length})
                      </h3>
                      <Input
                        value={paramSearch}
                        onChange={(e) => setParamSearch(e.target.value)}
                        placeholder="Filter parameters..."
                        className="h-8 w-52"
                      />
                    </div>
                    <div className="max-h-64 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredParameters.length === 0 ? (
                            <tr>
                              <td className="px-3 py-4 text-center text-slate-500">No parameters match.</td>
                            </tr>
                          ) : (
                            filteredParameters.map(([key, value]) => (
                              <tr key={key}>
                                <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                  {key}
                                </td>
                                <td className="px-3 py-2 font-mono text-[11px] text-slate-900 dark:text-white">
                                  {String(value)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Task history */}
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Task History ({detail.actions.length})
                    </h3>
                    {detail.actions.length === 0 ? (
                      <p className="text-xs text-slate-500">No remote tasks submitted for this device.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.actions.map((action) => (
                          <div key={action.id} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">{action.action_type}</span>
                              <div className="flex gap-1.5">
                                <Badge variant={SUBMISSION_BADGE[action.submission_status]}>
                                  Submit: {action.submission_status}
                                </Badge>
                                <Badge variant={EXECUTION_BADGE[action.execution_status]}>
                                  Exec: {action.execution_status}
                                </Badge>
                              </div>
                            </div>
                            <p className="mt-1 text-slate-500">
                              Requested {formatDateTime(action.requested_at)}
                              {action.completed_at ? ` · Completed ${formatDateTime(action.completed_at)}` : ""}
                            </p>
                            {action.error_message ? <p className="mt-1 text-rose-600">{action.error_message}</p> : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
