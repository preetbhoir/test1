import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  AlertTriangle,
  Barcode,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, formatDateTime } from '../lib/formatters';
import type {
  AssetCondition,
  AssetDTO,
  AssetVerificationDTO,
  LookupsBundle,
  ScanSource,
} from '../shared/types';

interface NativeBarcodeDetector {
  detect: (
    source: HTMLVideoElement | HTMLCanvasElement
  ) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: {
      formats?: string[];
    }) => NativeBarcodeDetector;
  }
}

const CONDITION_LABELS: Record<AssetCondition, string> = {
  good: 'Good Condition',
  fair: 'Fair / Minor Wear',
  damaged: 'Damaged / Needs Repair',
  missing_label: 'Missing / Faded Label',
};

/**
 * Extracts an asset code from either a plain barcode scan ("AF-IT-001")
 * or a multi-line AssetFlow QR sticker payload ("Code: AF-IT-001\nFloor: ...").
 */
function parseScannedAssetCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const codeMatch = /^(?:code|asset\s*code|id)\s*[:#-]\s*(.+)$/i.exec(line);
    if (codeMatch?.[1]) {
      return codeMatch[1].trim();
    }
  }

  return lines[0] ?? trimmed;
}

function detectMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const mobileUa =
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/i.test(
      ua
    );
  const ipadDesktopMode =
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const smallTouchViewport =
    navigator.maxTouchPoints > 0 && window.innerWidth <= 1024;
  return mobileUa || ipadDesktopMode || coarsePointer || smallTouchViewport;
}

export function ScanVerifyPage() {
  const { isAdmin, hasPermission } = useAuth();
  const canRelocate =
    isAdmin ||
    hasPermission('canManageTransfers') ||
    hasPermission('canEditAsset');

  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [lookups, setLookups] = useState<LookupsBundle | null>(null);
  const [verifications, setVerifications] = useState<AssetVerificationDTO[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Active audit context (where the auditor is physically standing)
  const [selectedLocationId, setSelectedLocationId] = useState<string>('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('');

  // Scan & lookup state
  const [scanInput, setScanInput] = useState('');
  const [scanSource, setScanSource] = useState<ScanSource>('scanner');
  const [scannedAsset, setScannedAsset] = useState<AssetDTO | null>(null);
  const [scanLookupError, setScanLookupError] = useState<string | null>(null);
  const [lastRawScan, setLastRawScan] = useState<string | null>(null);

  // Verification submission fields
  const [condition, setCondition] = useState<AssetCondition>('good');
  const [notes, setNotes] = useState('');
  const [updateAssetLocation, setUpdateAssetLocation] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Device-aware scanner state (PC/Laptop = Barcode Scanner, Mobile = Back Camera)
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(() =>
    detectMobileDevice()
  );
  const [barcodeScannerActive, setBarcodeScannerActive] = useState<boolean>(
    () => !detectMobileDevice()
  );
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const wedgeBufferRef = useRef<{ chars: string; lastKeyTime: number }>({
    chars: '',
    lastKeyTime: 0,
  });

  // Lower table view tab
  const [activeListTab, setActiveListTab] = useState<'checklist' | 'history'>(
    'checklist'
  );
  const [checklistSearch, setChecklistSearch] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [assetData, lookupData, verificationData] = await Promise.all([
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<LookupsBundle>('/api/lookups'),
        apiRequest<AssetVerificationDTO[]>('/api/verifications'),
      ]);
      setAssets(assetData);
      setLookups(lookupData);
      setVerifications(verificationData);
      setSelectedLocationId((prev) => {
        if (prev && lookupData.locations.some((l) => String(l.id) === prev)) {
          return prev;
        }
        return lookupData.locations[0] ? String(lookupData.locations[0].id) : '';
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load assets for verification.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const stopCamera = useCallback(() => {
    if (scanLoopRef.current !== null) {
      window.cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    const syncDeviceType = () => {
      const mobile = detectMobileDevice();
      setIsMobileDevice(mobile);
      if (!mobile) {
        stopCamera();
      }
    };
    window.addEventListener('resize', syncDeviceType);
    return () => {
      window.removeEventListener('resize', syncDeviceType);
      stopCamera();
    };
  }, [stopCamera]);

  const activeAssets = useMemo(
    () =>
      assets.filter(
        (a) => !a.discardFlag && a.status !== 'disposed' && a.status !== 'retired'
      ),
    [assets]
  );

  const selectedLocation = useMemo(
    () =>
      lookups?.locations.find((l) => String(l.id) === selectedLocationId) ??
      null,
    [lookups, selectedLocationId]
  );

  const selectedDepartment = useMemo(
    () =>
      lookups?.departments.find((d) => String(d.id) === selectedDepartmentId) ??
      null,
    [lookups, selectedDepartmentId]
  );

  const resolveScannedAsset = useCallback(
    (rawValue: string, source: ScanSource) => {
      const parsedCode = parseScannedAssetCode(rawValue);
      setLastRawScan(parsedCode);
      setScanLookupError(null);
      setStatusMessage(null);
      setUpdateAssetLocation(false);
      setCondition('good');
      setNotes('');

      if (!parsedCode) {
        setScannedAsset(null);
        setScanLookupError('Enter or scan an asset code to inspect.');
        return;
      }

      const normalized = parsedCode.toLowerCase();
      const matched =
        assets.find((a) => a.assetCode.toLowerCase() === normalized) ??
        assets.find(
          (a) =>
            a.serialNumber && a.serialNumber.trim().toLowerCase() === normalized
        ) ??
        null;

      if (!matched) {
        setScannedAsset(null);
        setScanLookupError(
          `No registered asset matched "${parsedCode}". Check the sticker code or Asset Register.`
        );
        return;
      }

      setScannedAsset(matched);
      setScanSource(source);
      setScanInput(matched.assetCode);
    },
    [assets]
  );

  // Global USB / Bluetooth HID barcode scanner listener for PC & Laptop
  useEffect(() => {
    if (isMobileDevice || !barcodeScannerActive) {
      wedgeBufferRef.current = { chars: '', lastKeyTime: 0 };
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      const isOtherField =
        target !== scanInputRef.current &&
        (tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          target?.isContentEditable);

      // Don't hijack typing inside notes/search inputs or when scan input itself handles form submit
      if (isOtherField || target === scanInputRef.current) {
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const now = Date.now();
      const buf = wedgeBufferRef.current;

      // Reset buffer if pause between keystrokes exceeds handheld scanner burst cadence
      if (now - buf.lastKeyTime > 120) {
        buf.chars = '';
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        if (buf.chars.trim().length >= 2) {
          event.preventDefault();
          const scannedCode = buf.chars.trim();
          buf.chars = '';
          buf.lastKeyTime = 0;
          resolveScannedAsset(scannedCode, 'scanner');
        }
        return;
      }

      if (event.key.length === 1) {
        buf.chars += event.key;
        buf.lastKeyTime = now;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileDevice, barcodeScannerActive, resolveScannedAsset]);

  const startBackCamera = useCallback(async () => {
    setCameraError(null);
    setScanLookupError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        'Mobile back camera access is unavailable in this browser. Enter the asset code manually below.'
      );
      return;
    }

    const requestRearStream = async (): Promise<MediaStream> => {
      // 1. Prefer strict rear/back camera on phones and tablets
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { exact: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        // 2. Fallback: look up rear camera deviceId explicitly if labeled
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const rearCamera = devices.find(
            (d) =>
              d.kind === 'videoinput' &&
              /back|rear|environment/i.test(d.label)
          );
          if (rearCamera?.deviceId) {
            return await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: rearCamera.deviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          }
        } catch {
          // Continue to ideal environment fallback
        }

        // 3. Final fallback: ideal environment facing camera
        return navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      }
    };

    try {
      const stream = await requestRearStream();
      // Enable continuous autofocus on supported mobile rear cameras
      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
        void videoTrack
          .applyConstraints({
            advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
          })
          .catch(() => {});
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Back camera permission was denied or no rear camera was detected.';
      setCameraError(
        `Unable to open mobile back camera (${message}). Check browser camera permissions or enter the asset code below.`
      );
      stopCamera();
    }
  }, [stopCamera]);

  useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) {
      return;
    }

    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});

    let detector: NativeBarcodeDetector | null = null;
    if (typeof window !== 'undefined' && window.BarcodeDetector) {
      try {
        detector = new window.BarcodeDetector({
          formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8'],
        });
      } catch {
        detector = null;
      }
    }

    let cancelled = false;
    let lastAttempt = 0;

    const tick = async (timestamp: number) => {
      if (cancelled) return;

      if (
        timestamp - lastAttempt >= 180 &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        lastAttempt = timestamp;
        let detectedValue: string | null = null;

        if (detector) {
          try {
            const barcodes = await detector.detect(video);
            if (barcodes.length > 0 && barcodes[0]?.rawValue) {
              detectedValue = barcodes[0].rawValue;
            }
          } catch {
            // Fall through to canvas QR decode
          }
        }

        if (!detectedValue && canvasRef.current) {
          const canvas = canvasRef.current;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(
              0,
              0,
              canvas.width,
              canvas.height
            );
            const qrResult = jsQR(
              imageData.data,
              imageData.width,
              imageData.height,
              { inversionAttempts: 'dontInvert' }
            );
            if (qrResult?.data) {
              detectedValue = qrResult.data;
            }
          }
        }

        if (detectedValue && !cancelled) {
          resolveScannedAsset(detectedValue, 'camera');
          stopCamera();
          return;
        }
      }

      if (!cancelled) {
        scanLoopRef.current = window.requestAnimationFrame((t) => {
          void tick(t);
        });
      }
    };

    scanLoopRef.current = window.requestAnimationFrame((t) => {
      void tick(t);
    });

    return () => {
      cancelled = true;
      if (scanLoopRef.current !== null) {
        window.cancelAnimationFrame(scanLoopRef.current);
        scanLoopRef.current = null;
      }
    };
  }, [cameraActive, resolveScannedAsset, stopCamera]);

  const handleManualLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    resolveScannedAsset(scanInput, 'scanner');
  };

  // Determine whether scanned asset matches the current selected physical location/department
  const locationMatches = useMemo(() => {
    if (!scannedAsset || !selectedLocationId) return false;
    const locMatch = String(scannedAsset.locationId) === selectedLocationId;
    const deptMatch =
      !selectedDepartmentId ||
      String(scannedAsset.departmentId) === selectedDepartmentId;
    return locMatch && deptMatch;
  }, [scannedAsset, selectedLocationId, selectedDepartmentId]);

  const handleConfirmVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedAsset || !selectedLocationId) return;

    setSubmitting(true);
    setError(null);
    setStatusMessage(null);

    try {
      const created = await apiRequest<AssetVerificationDTO>(
        '/api/verifications',
        {
          method: 'POST',
          body: JSON.stringify({
            assetId: scannedAsset.id,
            verifiedLocationId: Number(selectedLocationId),
            verifiedDepartmentId: selectedDepartmentId
              ? Number(selectedDepartmentId)
              : null,
            condition,
            scannedVia: scanSource,
            notes: notes.trim() || null,
            updateAssetLocation:
              !locationMatches && canRelocate && updateAssetLocation,
          }),
        }
      );

      setStatusMessage(
        created.status === 'verified'
          ? `Verified ${created.assetCode} at ${created.verifiedLocationName}.`
          : created.locationUpdated
            ? `Verified ${created.assetCode} and updated its registered location to ${created.verifiedLocationName}.`
            : `Recorded location mismatch for ${created.assetCode} (registered at ${created.expectedLocationName}, scanned at ${created.verifiedLocationName}).`
      );

      setScannedAsset(null);
      setScanInput('');
      setNotes('');
      setCondition('good');
      setUpdateAssetLocation(false);
      await loadData();
      scanInputRef.current?.focus();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to save asset verification.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Map latest verification record per assetId
  const latestVerificationByAsset = useMemo(() => {
    const map = new Map<number, AssetVerificationDTO>();
    for (const v of verifications) {
      if (!map.has(v.assetId)) {
        map.set(v.assetId, v);
      }
    }
    return map;
  }, [verifications]);

  // Assets expected at the currently selected location (and optional department)
  const expectedAssetsAtLocation = useMemo(() => {
    if (!selectedLocationId) return [];
    return activeAssets.filter((a) => {
      if (String(a.locationId) !== selectedLocationId) return false;
      if (
        selectedDepartmentId &&
        String(a.departmentId) !== selectedDepartmentId
      ) {
        return false;
      }
      return true;
    });
  }, [activeAssets, selectedLocationId, selectedDepartmentId]);

  const filteredChecklistAssets = useMemo(() => {
    const q = checklistSearch.trim().toLowerCase();
    if (!q) return expectedAssetsAtLocation;
    return expectedAssetsAtLocation.filter(
      (a) =>
        a.assetCode.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.departmentName.toLowerCase().includes(q) ||
        a.assetUser.toLowerCase().includes(q)
    );
  }, [expectedAssetsAtLocation, checklistSearch]);

  const locationStats = useMemo(() => {
    const expectedCount = expectedAssetsAtLocation.length;
    let verifiedCount = 0;

    for (const asset of expectedAssetsAtLocation) {
      const latest = latestVerificationByAsset.get(asset.id);
      if (
        latest &&
        String(latest.verifiedLocationId) === selectedLocationId &&
        (latest.status === 'verified' || latest.locationUpdated)
      ) {
        verifiedCount += 1;
      }
    }

    const mismatchCount = verifications.filter(
      (v) =>
        String(v.verifiedLocationId) === selectedLocationId &&
        v.status === 'location_mismatch' &&
        !v.locationUpdated
    ).length;

    const pendingCount = Math.max(0, expectedCount - verifiedCount);
    const completionPct =
      expectedCount > 0 ? Math.round((verifiedCount / expectedCount) * 100) : 0;

    return {
      expectedCount,
      verifiedCount,
      mismatchCount,
      pendingCount,
      completionPct,
    };
  }, [
    expectedAssetsAtLocation,
    latestVerificationByAsset,
    selectedLocationId,
    verifications,
  ]);

  const quickSuggestions = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q || scannedAsset?.assetCode.toLowerCase() === q) return [];
    return assets
      .filter(
        (a) =>
          a.assetCode.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q) ||
          (a.serialNumber && a.serialNumber.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [assets, scanInput, scannedAsset]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Scan &amp; Verify Asset Location
          </h2>
          <p className="text-sm text-slate-500">
            Scan QR codes or barcodes with your camera or handheld scanner to confirm physical location, flag mismatches, and log audit verifications.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Active Audit Location Bar & KPIs */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
            <div>
              <label
                htmlFor="audit-location"
                className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700"
              >
                <MapPin className="h-3.5 w-3.5 text-indigo-600" />
                Current Physical Location *
              </label>
              <select
                id="audit-location"
                value={selectedLocationId}
                onChange={(e) => {
                  setSelectedLocationId(e.target.value);
                  setUpdateAssetLocation(false);
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              >
                {lookups?.locations.map((loc) => (
                  <option key={loc.id} value={String(loc.id)}>
                    {loc.name} ({loc.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="audit-department"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Department Filter (Optional)
              </label>
              <select
                id="audit-department"
                value={selectedDepartmentId}
                onChange={(e) => {
                  setSelectedDepartmentId(e.target.value);
                  setUpdateAssetLocation(false);
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              >
                <option value="">All Departments at Location</option>
                {lookups?.departments.map((dept) => (
                  <option key={dept.id} value={String(dept.id)}>
                    {dept.name} ({dept.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-xs font-medium text-slate-500">
              Location Audit Progress
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold text-indigo-700 tabular-nums">
              {locationStats.completionPct}%
              <span className="ml-1.5 text-xs font-normal text-slate-500">
                ({locationStats.verifiedCount}/{locationStats.expectedCount})
              </span>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-3 sm:px-4">
            <div className="text-xs font-medium text-slate-500">
              Expected at Location
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums sm:text-2xl">
              {locationStats.expectedCount}
            </div>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-3 sm:px-4">
            <div className="text-xs font-medium text-emerald-700">
              Verified Present
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-emerald-800 tabular-nums sm:text-2xl">
              {locationStats.verifiedCount}
            </div>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-3 sm:px-4">
            <div className="text-xs font-medium text-amber-800">
              Location Mismatches
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-amber-900 tabular-nums sm:text-2xl">
              {locationStats.mismatchCount}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-3 sm:px-4">
            <div className="text-xs font-medium text-slate-500">
              Pending Verification
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-slate-800 tabular-nums sm:text-2xl">
              {locationStats.pendingCount}
            </div>
          </div>
        </div>
      </div>

      {/* Main Two-Column Scanner + Verification Panel */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 xl:grid-cols-12">
        {/* Left: Scanner Input & Camera Feed */}
        <div className="space-y-5 xl:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ScanLine className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Scan Sticker or Enter Asset Code
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isMobileDevice) {
                    if (cameraActive) {
                      stopCamera();
                    } else {
                      void startBackCamera();
                    }
                  } else {
                    const nextActive = !barcodeScannerActive;
                    setBarcodeScannerActive(nextActive);
                    setCameraError(null);
                    if (nextActive) {
                      window.setTimeout(() => {
                        scanInputRef.current?.focus();
                        scanInputRef.current?.select();
                      }, 0);
                    }
                  }
                }}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  isMobileDevice
                    ? cameraActive
                      ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                    : barcodeScannerActive
                      ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
              >
                {isMobileDevice ? (
                  cameraActive ? (
                    <>
                      <CameraOff className="h-4 w-4" />
                      Stop Back Camera
                    </>
                  ) : (
                    <>
                      <Camera className="h-4 w-4" />
                      Back Camera Scan
                    </>
                  )
                ) : barcodeScannerActive ? (
                  <>
                    <Barcode className="h-4 w-4" />
                    Barcode Scanner Ready
                  </>
                ) : (
                  <>
                    <Barcode className="h-4 w-4" />
                    Start Barcode Scanner
                  </>
                )}
              </button>
            </div>

            {!isMobileDevice && barcodeScannerActive && (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
                <div className="flex items-center gap-2">
                  <Barcode className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>
                    <strong>PC / Laptop Barcode Scanner active</strong> — scan any asset barcode or QR label with your USB/Bluetooth scanner.
                  </span>
                </div>
              </div>
            )}

            {isMobileDevice && cameraError && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{cameraError}</span>
              </div>
            )}

            {isMobileDevice && cameraActive && (
              <div className="mb-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                <div className="relative aspect-[4/3] w-full sm:aspect-video">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-44 w-60 rounded-xl border-2 border-sky-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]" />
                  </div>
                </div>
                <canvas ref={canvasRef} className="hidden" />
                <div className="bg-slate-900 px-3 py-2 text-center text-xs text-slate-300">
                  Mobile back camera active — aim at the asset QR code or Code128 barcode sticker
                </div>
              </div>
            )}

            <form onSubmit={handleManualLookupSubmit} className="space-y-3">
              <div>
                <label
                  htmlFor="scan-code-input"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {isMobileDevice
                    ? 'Asset Code or Manual Entry'
                    : 'USB / Bluetooth Barcode Scanner Input'}
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      ref={scanInputRef}
                      id="scan-code-input"
                      type="text"
                      value={scanInput}
                      onChange={(e) => setScanInput(e.target.value)}
                      placeholder={
                        isMobileDevice
                          ? 'Tap Back Camera Scan or enter code'
                          : 'Scan with barcode scanner or type e.g. AF-IT-001'
                      }
                      autoComplete="off"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[44px] rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Lookup
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {isMobileDevice
                    ? 'Uses your mobile rear camera to read AssetFlow QR codes and barcodes, or type an asset code / serial number.'
                    : 'Configured for PC/Laptop USB & Bluetooth barcode scanners (auto-captures scans and submits on Enter).'}
                </p>
              </div>

              {quickSuggestions.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-1.5">
                  <div className="px-2 py-1 text-[11px] font-semibold text-slate-500">
                    Matching Assets
                  </div>
                  <div className="divide-y divide-slate-200/70">
                    {quickSuggestions.map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          resolveScannedAsset(asset.assetCode, 'manual')
                        }
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-white"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-indigo-700">
                            {asset.assetCode}
                          </span>
                          <span className="ml-2 truncate text-slate-700">
                            {asset.description}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-slate-500">
                          {asset.locationName}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {scanLookupError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{scanLookupError}</span>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Right: Scanned Asset Verification Result & Confirmation */}
        <div className="xl:col-span-7">
          <div className="h-full rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Asset Location Verification
                </h3>
              </div>
              {lastRawScan && scannedAsset && (
                <span className="font-mono text-xs text-slate-500">
                  Scanned: {lastRawScan}
                </span>
              )}
            </div>

            {!scannedAsset ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center">
                <ScanLine className="mb-3 h-8 w-8 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800">
                  Ready to scan and verify
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Scan an asset barcode/QR label using the camera or USB scanner, type an asset code, or pick an item from the Location Checklist below to verify its physical presence and location.
                </p>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleConfirmVerify(e)}
                className="space-y-4"
              >
                {/* Location Match / Mismatch Banner */}
                {locationMatches ? (
                  <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-emerald-900">
                        Location Verified — Matches Asset Register
                      </div>
                      <p className="mt-0.5 text-xs text-emerald-800">
                        <span className="font-mono font-semibold">
                          {scannedAsset.assetCode}
                        </span>{' '}
                        is registered at{' '}
                        <strong>{scannedAsset.locationName}</strong> (
                        {scannedAsset.departmentName}).
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-amber-950">
                        Location Mismatch Detected
                      </div>
                      <p className="mt-0.5 text-xs text-amber-900">
                        Registered at{' '}
                        <strong>{scannedAsset.locationName}</strong> (
                        {scannedAsset.departmentName}), but scanned at{' '}
                        <strong>
                          {selectedLocation?.name ?? 'Selected Location'}
                        </strong>
                        {selectedDepartment
                          ? ` (${selectedDepartment.name})`
                          : ''}
                        .
                      </p>
                    </div>
                  </div>
                )}

                {/* Asset Metadata Grid */}
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">
                      Asset Code &amp; Description
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-indigo-700">
                      {scannedAsset.assetCode}
                    </div>
                    <div className="text-xs font-medium text-slate-900">
                      {scannedAsset.description}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">
                      Registered Location &amp; Department
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-900">
                      {scannedAsset.locationName}
                    </div>
                    <div className="text-xs text-slate-600">
                      {scannedAsset.departmentName} · {scannedAsset.categoryName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">
                      Custodian / User
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-slate-800">
                      {scannedAsset.assetUser || 'Unassigned'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">
                      Serial No. &amp; Expiry
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-800">
                      {scannedAsset.serialNumber || '—'} · Exp:{' '}
                      {scannedAsset.expiryDate
                        ? formatDate(scannedAsset.expiryDate)
                        : 'N/A'}
                    </div>
                  </div>
                </div>

                {/* Condition & Remarks */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="verify-condition"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Physical Condition
                    </label>
                    <select
                      id="verify-condition"
                      value={condition}
                      onChange={(e) =>
                        setCondition(e.target.value as AssetCondition)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="good">{CONDITION_LABELS.good}</option>
                      <option value="fair">{CONDITION_LABELS.fair}</option>
                      <option value="damaged">
                        {CONDITION_LABELS.damaged}
                      </option>
                      <option value="missing_label">
                        {CONDITION_LABELS.missing_label}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="verify-notes"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Audit Notes (Optional)
                    </label>
                    <input
                      id="verify-notes"
                      type="text"
                      maxLength={500}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Verified in rack B2, sticker intact"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                </div>

                {!locationMatches && canRelocate && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs text-indigo-950">
                    <input
                      type="checkbox"
                      checked={updateAssetLocation}
                      onChange={(e) => setUpdateAssetLocation(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      <strong>Update asset location now:</strong> Move{' '}
                      <span className="font-mono font-semibold">
                        {scannedAsset.assetCode}
                      </span>{' '}
                      to <strong>{selectedLocation?.name}</strong>
                      {selectedDepartment ? ` (${selectedDepartment.name})` : ''}{' '}
                      and automatically record an audit transfer entry.
                    </span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setScannedAsset(null);
                      setScanInput('');
                      setUpdateAssetLocation(false);
                      scanInputRef.current?.focus();
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !selectedLocationId}
                    className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50 ${
                      locationMatches || updateAssetLocation
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    {submitting
                      ? 'Saving...'
                      : !locationMatches && updateAssetLocation
                        ? 'Verify & Relocate Asset'
                        : locationMatches
                          ? 'Confirm & Verify Asset'
                          : 'Log Location Mismatch'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Tabs: Location Checklist & Recent Verification Log */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveListTab('checklist')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeListTab === 'checklist'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Location Checklist ({expectedAssetsAtLocation.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveListTab('history')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeListTab === 'history'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Verification History ({verifications.length})
            </button>
          </div>

          {activeListTab === 'checklist' && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={checklistSearch}
                onChange={(e) => setChecklistSearch(e.target.value)}
                placeholder="Filter checklist..."
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800"
              />
            </div>
          )}
        </div>

        {activeListTab === 'checklist' ? (
          filteredChecklistAssets.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No active assets are registered at{' '}
              <strong>{selectedLocation?.name ?? 'this location'}</strong>.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-3 whitespace-nowrap">Asset Code</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Custodian</th>
                    <th className="px-4 py-3 whitespace-nowrap">Status</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredChecklistAssets.map((asset) => {
                    const latest = latestVerificationByAsset.get(asset.id);
                    const isVerifiedHere = Boolean(
                      latest &&
                        String(latest.verifiedLocationId) ===
                          selectedLocationId &&
                        (latest.status === 'verified' || latest.locationUpdated)
                    );
                    return (
                      <tr key={asset.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700 whitespace-nowrap">
                          {asset.assetCode}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-900">
                          {asset.description}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {asset.departmentName}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {asset.assetUser || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {isVerifiedHere ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              Verified
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              resolveScannedAsset(asset.assetCode, 'manual');
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            {isVerifiedHere ? 'Re-verify' : 'Verify'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : verifications.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No asset verifications recorded yet. Scan an asset above to record the first verification.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 whitespace-nowrap">Timestamp</th>
                  <th className="px-4 py-3 whitespace-nowrap">Asset</th>
                  <th className="px-4 py-3">Registered Location</th>
                  <th className="px-4 py-3">Verified Location</th>
                  <th className="px-4 py-3 whitespace-nowrap">Result</th>
                  <th className="px-4 py-3 whitespace-nowrap">Condition</th>
                  <th className="px-4 py-3 whitespace-nowrap">Verified By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {verifications.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(v.verifiedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-indigo-700">
                        {v.assetCode}
                      </div>
                      <div className="max-w-[200px] truncate text-xs text-slate-600">
                        {v.assetDescription}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {v.expectedLocationName}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-900">
                      {v.verifiedLocationName}
                      {v.locationUpdated && (
                        <span className="ml-1.5 text-[11px] font-normal text-indigo-600">
                          (Relocated)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {v.status === 'verified' ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          Matched
                        </span>
                      ) : v.locationUpdated ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                          Relocated
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3 w-3" />
                          Mismatch
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {CONDITION_LABELS[v.condition]}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {v.verifiedByEmail ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
