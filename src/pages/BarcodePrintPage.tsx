import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Barcode,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  Play,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Usb,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  computeFittedTypography,
  DEFAULT_LABEL_CONFIG,
  downloadAssetLabelsPdf,
  downloadTsplForTscP210,
  formatExpiryLabel,
  formatUsbDeviceLabel,
  isWebUsbSupported,
  LABEL_SIZE_PRESETS,
  type LabelPrintConfig,
  printAssetLabelsBrowser,
  PRINTER_MODEL_LABEL,
  PRINTER_SERIAL_LABEL,
  type PrinterConnectionMode,
  printTsplOverUsb,
  renderLabelGraphic,
  requestUsbThermalPrinter,
  type UsbPrinterDeviceLike,
} from '../lib/barcodeLabels';
import { formatDate } from '../lib/formatters';
import type { AssetDTO, LookupsBundle } from '../shared/types';

export function BarcodePrintPage() {
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [lookups, setLookups] = useState<LookupsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warningNotice, setWarningNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [floorFilter, setFloorFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [activeOnly, setActiveOnly] = useState(true);

  // Explicit Asset Print Selection
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [focusedAssetId, setFocusedAssetId] = useState<number | null>(null);

  // Printer Selection State
  const [printerMode, setPrinterMode] =
    useState<PrinterConnectionMode>('system_dialog');
  const [usbDevice, setUsbDevice] = useState<UsbPrinterDeviceLike | null>(null);
  const [connectingUsb, setConnectingUsb] = useState(false);

  // Label & Printer settings (pre-configured for TCS P210 / TEA21464539)
  const [config, setConfig] = useState<LabelPrintConfig>(DEFAULT_LABEL_CONFIG);
  const [previewGraphicUrl, setPreviewGraphicUrl] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    'print' | 'test_print' | 'pdf' | 'test_pdf' | 'tspl' | null
  >(null);

  const webUsbAvailable = isWebUsbSupported();
  const isEmbeddedPreview =
    typeof window !== 'undefined' && window.self !== window.top;
  const standaloneUrl =
    typeof window !== 'undefined' ? window.location.href : '';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [assetData, lookupData] = await Promise.all([
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<LookupsBundle>('/api/lookups'),
      ]);
      setAssets(assetData);
      setLookups(lookupData);
      if (assetData.length > 0) {
        setFocusedAssetId((prev) => prev ?? assetData[0].id);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load assets for labels.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (
        activeOnly &&
        (a.discardFlag || a.status === 'disposed' || a.status === 'retired')
      ) {
        return false;
      }
      if (floorFilter !== 'all' && String(a.locationId) !== floorFilter) {
        return false;
      }
      if (
        departmentFilter !== 'all' &&
        String(a.departmentId) !== departmentFilter
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && String(a.categoryId) !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        a.assetCode.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.locationName.toLowerCase().includes(q) ||
        a.departmentName.toLowerCase().includes(q) ||
        a.categoryName.toLowerCase().includes(q)
      );
    });
  }, [
    assets,
    search,
    floorFilter,
    departmentFilter,
    categoryFilter,
    activeOnly,
  ]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedAssets = useMemo(
    () => assets.filter((a) => selectedIdSet.has(a.id)),
    [assets, selectedIdSet]
  );

  const previewAsset = useMemo(() => {
    if (focusedAssetId != null) {
      const exact = assets.find((a) => a.id === focusedAssetId);
      if (exact) return exact;
    }
    if (selectedAssets.length > 0) return selectedAssets[0];
    if (filteredAssets.length > 0) return filteredAssets[0];
    return assets[0] ?? null;
  }, [assets, focusedAssetId, selectedAssets, filteredAssets]);

  useEffect(() => {
    let cancelled = false;
    if (!previewAsset) {
      setPreviewGraphicUrl(null);
      return;
    }
    void renderLabelGraphic(previewAsset, config)
      .then((rendered) => {
        if (!cancelled) {
          setPreviewGraphicUrl(rendered.graphicDataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewGraphicUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [previewAsset, config.symbology, config.qrPayloadMode]);

  const allFilteredSelected =
    filteredAssets.length > 0 &&
    filteredAssets.every((a) => selectedIdSet.has(a.id));

  const toggleSelectOne = (asset: AssetDTO) => {
    setFocusedAssetId(asset.id);
    setError(null);
    setSelectedIds((prev) =>
      prev.includes(asset.id)
        ? prev.filter((id) => id !== asset.id)
        : [...prev, asset.id]
    );
  };

  const toggleSelectAllFiltered = () => {
    setError(null);
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredAssets.map((a) => a.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const a of filteredAssets) {
        next.add(a.id);
      }
      setSelectedIds(Array.from(next));
      if (filteredAssets[0]) setFocusedAssetId(filteredAssets[0].id);
    }
  };

  const handleSelectUsbPrinter = async () => {
    setConnectingUsb(true);
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);
    try {
      const device = await requestUsbThermalPrinter();
      setUsbDevice(device);
      setPrinterMode('usb_direct');
      setStatusMessage(
        `USB Printer selected: ${formatUsbDeviceLabel(device)}. Select your assets and click Print.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to select USB printer.'
      );
    } finally {
      setConnectingUsb(false);
    }
  };

  const handlePrint = async () => {
    if (selectedAssets.length === 0) {
      setError(
        'Please select which asset(s) you want to print from the list on the right first.'
      );
      return;
    }

    setBusyAction('print');
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);

    try {
      if (printerMode === 'usb_direct') {
        let targetDevice = usbDevice;
        if (!targetDevice) {
          targetDevice = await requestUsbThermalPrinter();
          setUsbDevice(targetDevice);
        }
        const printedCount = await printTsplOverUsb(
          targetDevice,
          selectedAssets,
          config
        );
        setStatusMessage(
          `Printed ${printedCount} label(s) directly to ${formatUsbDeviceLabel(targetDevice)}.`
        );
        return;
      }

      // System Printer Dialog mode (Windows / macOS installed TCS P210 driver)
      const result = await printAssetLabelsBrowser(selectedAssets, config);
      if (result.dialogLikelyOpened) {
        setStatusMessage(
          `Print dialog opened for ${result.labelCount} label(s) (${config.widthMm} × ${config.heightMm} mm). Select your TCS P210 printer with Scale 100% and Margins: None.`
        );
      } else {
        setWarningNotice(
          'Your browser blocked the print popup inside this embedded preview window. Click "Download 1:1 Label PDF" below (or open the app in a new browser tab) to choose your TCS P210 printer and print immediately.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to print labels.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (selectedAssets.length === 0) {
      setError(
        'Please select which asset(s) you want to print from the list on the right first.'
      );
      return;
    }
    setBusyAction('pdf');
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);
    try {
      const fileName = await downloadAssetLabelsPdf(selectedAssets, config);
      setStatusMessage(
        `Downloaded exact-size label PDF (${fileName}) for ${selectedAssets.length * config.copiesPerAsset} label(s). Open it, select your TCS P210 printer, and print at Actual Size (100%).`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate label PDF.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTspl = () => {
    if (selectedAssets.length === 0) {
      setError(
        'Please select which asset(s) you want to print from the list on the right first.'
      );
      return;
    }
    setBusyAction('tspl');
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);
    try {
      const fileName = downloadTsplForTscP210(selectedAssets, config);
      setStatusMessage(
        `Downloaded 203 DPI TSPL2 file (${fileName}) formatted for ${PRINTER_MODEL_LABEL} (S/N ${PRINTER_SERIAL_LABEL}).`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate TSPL file.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const getTestAsset = (): AssetDTO => {
    if (previewAsset) return previewAsset;
    const nowIso = new Date().toISOString();
    return {
      id: -1,
      assetCode: 'GGHS/TEST/01',
      description: 'Printer Calibration Test Label',
      categoryId: 0,
      categoryName: 'Test',
      categoryCode: 'TST',
      groupId: null,
      groupName: null,
      locationId: 0,
      locationName: '2nd Floor',
      locationCode: '2F',
      departmentId: 0,
      departmentName: '2Fl Computer Lab',
      departmentCode: 'CL2',
      assetUser: '',
      movement: null,
      purchaseDate: nowIso.slice(0, 10),
      discardFlag: false,
      cost: 0,
      useDate: nowIso.slice(0, 10),
      estimatedLifeYears: 5,
      expiryDate: '2028-01-04',
      quantity: 1,
      remarks: null,
      salvageValue: 0,
      depreciationMethod: 'straight_line',
      status: 'active',
      serialNumber: null,
      vendor: null,
      notes: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  };

  const handleTestPrint = async () => {
    const testAsset = getTestAsset();
    const singleCopyConfig: LabelPrintConfig = {
      ...config,
      copiesPerAsset: 1,
    };

    setBusyAction('test_print');
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);

    try {
      if (printerMode === 'usb_direct') {
        let targetDevice = usbDevice;
        if (!targetDevice) {
          targetDevice = await requestUsbThermalPrinter();
          setUsbDevice(targetDevice);
        }
        await printTsplOverUsb(targetDevice, [testAsset], singleCopyConfig);
        setStatusMessage(
          `Test label (${testAsset.assetCode}) sent directly to ${formatUsbDeviceLabel(targetDevice)}. Check alignment & scan the code on your sticker.`
        );
        return;
      }

      const result = await printAssetLabelsBrowser(
        [testAsset],
        singleCopyConfig
      );
      if (result.dialogLikelyOpened) {
        setStatusMessage(
          `Test Print dialog opened for 1 label (${testAsset.assetCode} · ${config.widthMm} × ${config.heightMm} mm). Select your TCS P210 printer, set Scale to 100%, and Margins to None.`
        );
      } else {
        setWarningNotice(
          'Browser print dialog is blocked inside this embedded preview panel. Click "Open Full Tab" inside the Printer box to print directly to your TCS P210, or click "Download Test PDF" to print immediately.'
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to run test print.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTestPdf = async () => {
    const testAsset = getTestAsset();
    const singleCopyConfig: LabelPrintConfig = {
      ...config,
      copiesPerAsset: 1,
    };
    setBusyAction('test_pdf');
    setError(null);
    setWarningNotice(null);
    setStatusMessage(null);
    try {
      const fileName = await downloadAssetLabelsPdf(
        [testAsset],
        singleCopyConfig
      );
      setStatusMessage(
        `Downloaded 1-label test PDF (${fileName} for ${testAsset.assetCode}). Open it on your laptop, pick TCS P210 in Print, and print at Actual Size (100%).`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to build test PDF.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const totalLabelsToPrint = selectedAssets.length * config.copiesPerAsset;

  const activePresetId =
    LABEL_SIZE_PRESETS.find(
      (p) => p.widthMm === config.widthMm && p.heightMm === config.heightMm
    )?.id ?? 'custom';

  const isPreviewSelected =
    previewAsset != null && selectedIdSet.has(previewAsset.id);

  const previewTypography = useMemo(() => {
    if (!previewAsset) return null;
    return computeFittedTypography(
      {
        codeText: previewAsset.assetCode.trim(),
        floorText: previewAsset.locationName.trim() || '—',
        expiryText: formatExpiryLabel(previewAsset),
        departmentText: previewAsset.departmentName.trim() || '—',
      },
      config
    );
  }, [previewAsset, config]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Barcode &amp; Asset Sticker Printing
          </h2>
          <p className="text-sm text-slate-500">
            Select your printer and the exact assets to print — tuned for{' '}
            <span className="font-medium text-slate-700">
              {PRINTER_MODEL_LABEL}
            </span>{' '}
            <span className="font-mono text-xs text-slate-500">
              (S/N: {PRINTER_SERIAL_LABEL})
            </span>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh Assets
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

      {warningNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{warningNotice}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isEmbeddedPreview && standaloneUrl && (
              <a
                href={standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Full Tab
              </a>
            )}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void (selectedAssets.length > 0
                  ? handleDownloadPdf()
                  : handleDownloadTestPdf())
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              {selectedAssets.length > 0
                ? 'Download 1:1 PDF Now'
                : 'Download Test PDF'}
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Live Sticker Preview, Printer Selection & Print Actions */}
        <div className="space-y-6 xl:col-span-5">
          {/* Live Thermal Sticker Preview & Printer Controls */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-4 flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Label Preview &amp; Printer
                </h3>
                <p className="text-xs text-slate-500">
                  {config.widthMm} × {config.heightMm} mm ·{' '}
                  {selectedAssets.length === 0
                    ? 'Select asset(s) to print'
                    : `${selectedAssets.length} asset${selectedAssets.length === 1 ? '' : 's'} queued (${totalLabelsToPrint} label${totalLabelsToPrint === 1 ? '' : 's'})`}
                </p>
              </div>
              {previewAsset && (
                <button
                  type="button"
                  onClick={() => toggleSelectOne(previewAsset)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isPreviewSelected
                      ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                      : 'border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  }`}
                >
                  {isPreviewSelected ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Selected
                    </>
                  ) : (
                    '+ Select for Print'
                  )}
                </button>
              )}
            </div>

            {/* Dark backing mat just like a real thermal label roll */}
            <div className="flex flex-col items-center justify-center rounded-xl bg-slate-900 px-5 py-6">
              {!previewAsset || !previewTypography ? (
                <div className="text-xs text-slate-400">
                  No asset available to preview.
                </div>
              ) : (() => {
                const { metrics } = previewTypography;
                // 10 SVG units = 1 mm; 1 pt = 0.352778 mm = 3.5278 SVG units
                const U = 10;
                const PT_U = 3.5278;
                const svgW = metrics.widthMm * U;
                const svgH = metrics.heightMm * U;
                const padX = metrics.padXMm * U;
                const padY = metrics.padYMm * U;
                const innerW = metrics.innerWidthMm * U;

                const codeFs = previewTypography.codeFontPt * PT_U;
                const floorFs = previewTypography.floorFontPt * PT_U;
                const expiryFs = previewTypography.expiryFontPt * PT_U;
                const deptFs = previewTypography.deptFontPt * PT_U;

                const codeY = padY + codeFs * 0.92;
                const qrSize = metrics.qrSizeMm * U;
                const midGap = metrics.midGapMm * U;
                const deptBottomOffset = 1.3 * metrics.scale * U;
                const bottomAreaH = config.showDepartment
                  ? deptFs + deptBottomOffset + 0.8 * U
                  : 0.8 * U;
                const midTop = codeY + 0.65 * metrics.scale * U;
                const midAvailH = Math.max(
                  qrSize,
                  svgH - padY - bottomAreaH - midTop
                );
                const qrY = midTop + Math.max(0, (midAvailH - qrSize) * 0.22);
                const qrX = padX;
                const metaX = qrX + qrSize + midGap;
                const metaCenterY = qrY + qrSize / 2;

                const barH = metrics.barHeightMm * U;
                const barY = midTop;
                const barRowY = barY + barH + Math.max(2.6, 2.8 * metrics.scale) * U;
                const deptY = svgH - padY - deptBottomOffset;
                const cornerR = Math.min(20, Math.round(metrics.heightMm * 0.7));

                return (
                  <>
                    <div className="w-full max-w-[320px] shadow-xl">
                      <svg
                        viewBox={`0 0 ${svgW} ${svgH}`}
                        className="block h-auto w-full rounded-lg"
                        role="img"
                        aria-label={`Thermal sticker preview ${metrics.widthMm} by ${metrics.heightMm} mm for ${previewAsset.assetCode}`}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={svgW}
                          height={svgH}
                          rx={cornerR}
                          ry={cornerR}
                          fill="#ffffff"
                        />

                        {/* Top Center: Asset Code */}
                        <text
                          x={svgW / 2}
                          y={codeY}
                          textAnchor="middle"
                          fill="#000000"
                          fontFamily="Arial, Helvetica, sans-serif"
                          fontWeight="800"
                          fontSize={codeFs}
                        >
                          {previewAsset.assetCode}
                        </text>

                        {config.symbology === 'qr' ? (
                          <>
                            {previewGraphicUrl ? (
                              <image
                                href={previewGraphicUrl}
                                x={qrX}
                                y={qrY}
                                width={qrSize}
                                height={qrSize}
                                preserveAspectRatio="xMidYMid meet"
                              />
                            ) : (
                              <rect
                                x={qrX}
                                y={qrY}
                                width={qrSize}
                                height={qrSize}
                                fill="#f1f5f9"
                                stroke="#cbd5e1"
                                strokeWidth={1}
                              />
                            )}

                            {config.showFloor && config.showExpiry ? (
                              <>
                                <text
                                  x={metaX}
                                  y={metaCenterY - 0.5 * metrics.scale * U}
                                  fill="#000000"
                                  fontFamily="Arial, Helvetica, sans-serif"
                                  fontWeight="700"
                                  fontSize={floorFs}
                                >
                                  {previewAsset.locationName}
                                </text>
                                <text
                                  x={metaX}
                                  y={metaCenterY + 2.6 * metrics.scale * U}
                                  fill="#1e293b"
                                  fontFamily="Arial, Helvetica, sans-serif"
                                  fontWeight="600"
                                  fontSize={expiryFs}
                                >
                                  {formatExpiryLabel(previewAsset)}
                                </text>
                              </>
                            ) : config.showFloor ? (
                              <text
                                x={metaX}
                                y={metaCenterY + 1.0 * metrics.scale * U}
                                fill="#000000"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="700"
                                fontSize={floorFs}
                              >
                                {previewAsset.locationName}
                              </text>
                            ) : config.showExpiry ? (
                              <text
                                x={metaX}
                                y={metaCenterY + 1.0 * metrics.scale * U}
                                fill="#1e293b"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="600"
                                fontSize={expiryFs}
                              >
                                {formatExpiryLabel(previewAsset)}
                              </text>
                            ) : null}

                            {config.showDepartment && (
                              <text
                                x={padX}
                                y={deptY}
                                fill="#000000"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="700"
                                fontSize={deptFs}
                              >
                                {previewAsset.departmentName}
                              </text>
                            )}
                          </>
                        ) : (
                          <>
                            {previewGraphicUrl ? (
                              <image
                                href={previewGraphicUrl}
                                x={padX}
                                y={barY}
                                width={innerW}
                                height={barH}
                                preserveAspectRatio="none"
                              />
                            ) : (
                              <rect
                                x={padX}
                                y={barY}
                                width={innerW}
                                height={barH}
                                fill="#f1f5f9"
                                stroke="#cbd5e1"
                                strokeWidth={1}
                              />
                            )}
                            {config.showFloor && (
                              <text
                                x={padX}
                                y={barRowY}
                                fill="#000000"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="700"
                                fontSize={floorFs}
                              >
                                {previewAsset.locationName}
                              </text>
                            )}
                            {config.showExpiry && (
                              <text
                                x={svgW - padX}
                                y={barRowY}
                                textAnchor="end"
                                fill="#1e293b"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="600"
                                fontSize={expiryFs}
                              >
                                {formatExpiryLabel(previewAsset)}
                              </text>
                            )}
                            {config.showDepartment && (
                              <text
                                x={padX}
                                y={deptY}
                                fill="#000000"
                                fontFamily="Arial, Helvetica, sans-serif"
                                fontWeight="700"
                                fontSize={deptFs}
                              >
                                {previewAsset.departmentName}
                              </text>
                            )}
                          </>
                        )}
                      </svg>
                    </div>
                    <p className="mt-3 text-center text-[11px] text-slate-300 font-mono">
                      {metrics.widthMm} × {metrics.heightMm} mm · Auto-fit fonts: Code{' '}
                      {previewTypography.codeFontPt}pt · Floor{' '}
                      {previewTypography.floorFontPt}pt · Exp{' '}
                      {previewTypography.expiryFontPt}pt · Dept{' '}
                      {previewTypography.deptFontPt}pt
                    </p>
                  </>
                );
              })()}
            </div>

            {/* Step 1: Select Printer Connection */}
            <div className="mt-4 space-y-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    1. Select Printer ({PRINTER_MODEL_LABEL})
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setPrinterMode('system_dialog')}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      printerMode === 'system_dialog'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Printer className="h-4 w-4 shrink-0 text-indigo-600" />
                    <div className="min-w-0">
                      <div className="truncate">Laptop Printer Dialog</div>
                      <div className="text-[10px] font-normal text-slate-500">
                        Pick TCS P210 in OS popup
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPrinterMode('usb_direct');
                      if (!usbDevice && webUsbAvailable) {
                        void handleSelectUsbPrinter();
                      }
                    }}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      printerMode === 'usb_direct'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Usb className="h-4 w-4 shrink-0 text-emerald-600" />
                    <div className="min-w-0">
                      <div className="truncate">Direct USB Printer</div>
                      <div className="text-[10px] font-normal text-slate-500">
                        {usbDevice ? 'USB Connected' : 'Pick connected USB'}
                      </div>
                    </div>
                  </button>
                </div>

                {printerMode === 'usb_direct' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      {usbDevice ? (
                        <span className="font-medium text-emerald-700">
                          Connected: {formatUsbDeviceLabel(usbDevice)}
                        </span>
                      ) : (
                        <span className="text-slate-500">
                          {isEmbeddedPreview
                            ? 'Open in a full Chrome/Edge tab to pick your connected USB printer.'
                            : webUsbAvailable
                              ? 'No USB printer selected yet.'
                              : 'WebUSB unavailable in this browser — use Laptop Printer Dialog or PDF.'}
                        </span>
                      )}
                    </div>
                    {isEmbeddedPreview && standaloneUrl ? (
                      <a
                        href={standaloneUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open Full Tab
                      </a>
                    ) : (
                      webUsbAvailable && (
                        <button
                          type="button"
                          disabled={connectingUsb}
                          onClick={() => void handleSelectUsbPrinter()}
                          className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          {connectingUsb
                            ? 'Searching...'
                            : usbDevice
                              ? 'Change USB Printer'
                              : 'Select USB Printer'}
                        </button>
                      )
                    )}
                  </div>
                )}

                {/* Quick 1-Label Printer Test Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
                  <span className="text-[11px] text-slate-600">
                    Test printer with 1 sticker (
                    <span className="font-mono font-semibold text-slate-800">
                      {previewAsset?.assetCode ?? 'GGHS/TEST/01'}
                    </span>
                    ):
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleTestPrint()}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      {busyAction === 'test_print'
                        ? 'Testing...'
                        : 'Test Print (1 Label)'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDownloadTestPdf()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Download className="h-3 w-3 text-indigo-600" />
                      {busyAction === 'test_pdf' ? '...' : 'Test PDF'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Step 2: Selected Assets Queue Summary */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    2. Selected Assets to Print ({selectedAssets.length})
                  </span>
                  {selectedAssets.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="text-[11px] font-medium text-rose-600 hover:text-rose-800"
                    >
                      Clear All
                    </button>
                  )}
                </div>
                {selectedAssets.length === 0 ? (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Check the asset(s) you want to print in the table on the right, or click{' '}
                    <strong>+ Select for Print</strong> above.
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                    {selectedAssets.slice(0, 12).map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-800"
                      >
                        {a.assetCode}
                        <button
                          type="button"
                          aria-label={`Remove ${a.assetCode} from print queue`}
                          onClick={() => toggleSelectOne(a)}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {selectedAssets.length > 12 && (
                      <span className="self-center text-[11px] font-medium text-slate-500">
                        +{selectedAssets.length - 12} more
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Primary Print Button */}
              <button
                type="button"
                disabled={busyAction !== null || selectedAssets.length === 0}
                onClick={() => void handlePrint()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {busyAction === 'print'
                  ? printerMode === 'usb_direct'
                    ? 'Sending to USB Printer...'
                    : 'Opening Printer Dialog...'
                  : selectedAssets.length === 0
                    ? 'Select Asset(s) to Print'
                    : printerMode === 'usb_direct'
                      ? `Print ${totalLabelsToPrint} Label${totalLabelsToPrint === 1 ? '' : 's'} via USB`
                      : `Print ${totalLabelsToPrint} Label${totalLabelsToPrint === 1 ? '' : 's'} (Choose Printer)`}
              </button>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busyAction !== null || selectedAssets.length === 0}
                  onClick={() => void handleDownloadPdf()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-600" />
                  {busyAction === 'pdf'
                    ? 'Building PDF...'
                    : 'Download 1:1 Label PDF'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null || selectedAssets.length === 0}
                  onClick={handleDownloadTspl}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileCode2 className="h-3.5 w-3.5 text-emerald-600" />
                  Download TSPL (.prn)
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                If your laptop browser is inside an embedded preview, use{' '}
                <strong>Download 1:1 Label PDF</strong> and print from the PDF viewer with your{' '}
                <strong>TCS P210</strong> selected at <strong>Actual Size (100%)</strong>.
              </p>
            </div>
          </div>

          {/* Printer & Sticker Configuration */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
              <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Label Format &amp; TCS P210 Settings
              </h3>
            </div>

            <div className="space-y-4">
              {/* Code Type */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Scannable Code Style
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((c) => ({ ...c, symbology: 'qr' }))
                    }
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      config.symbology === 'qr'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <QrCode className="h-4 w-4" />
                    QR Code (Photo Style)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((c) => ({ ...c, symbology: 'code128' }))
                    }
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      config.symbology === 'code128'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Barcode className="h-4 w-4" />
                    Code-128 Barcode
                  </button>
                </div>
              </div>

              {/* QR Payload Mode */}
              {config.symbology === 'qr' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    QR Scan Data
                  </label>
                  <select
                    value={config.qrPayloadMode}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        qrPayloadMode: e.target.value as
                          | 'code_only'
                          | 'full_details',
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                  >
                    <option value="code_only">
                      Asset Code only (e.g. GGHS/MON/59 — best for quick search scan)
                    </option>
                    <option value="full_details">
                      Full details (Asset Code, Floor, Department &amp; Expiry Date)
                    </option>
                  </select>
                </div>
              )}

              {/* Sticker Size Presets */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Thermal Sticker Size
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {LABEL_SIZE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({
                          ...c,
                          widthMm: preset.widthMm,
                          heightMm: preset.heightMm,
                        }))
                      }
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        activePresetId === preset.id
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold">
                        {preset.label}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {preset.note}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Dimensions & Roll Layout */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Width (mm)
                  </label>
                  <input
                    type="number"
                    min={25}
                    max={104}
                    value={config.widthMm}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        widthMm: Math.max(
                          25,
                          Math.min(104, Number(e.target.value) || 38)
                        ),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Height (mm)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={100}
                    value={config.heightMm}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        heightMm: Math.max(
                          15,
                          Math.min(100, Number(e.target.value) || 25)
                        ),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Copies / Asset
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={config.copiesPerAsset}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        copiesPerAsset: Math.max(
                          1,
                          Math.min(20, Number(e.target.value) || 1)
                        ),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Roll Layout (TCS P210)
                  </label>
                  <select
                    value={config.columns}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        columns: Number(e.target.value) === 2 ? 2 : 1,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value={1}>1-Up (Single label across)</option>
                    <option value={2}>2-Up (2 labels side-by-side)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    TSPL Darkness (1–15)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    value={config.density}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        density: Math.max(
                          1,
                          Math.min(15, Number(e.target.value) || 10)
                        ),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Fields Printed */}
              <div className="border-t border-slate-100 pt-3">
                <div className="mb-2 text-xs font-medium text-slate-700">
                  Fields Shown on Sticker
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={config.showFloor}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, showFloor: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    Floor Location
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={config.showExpiry}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          showExpiry: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    Expiry Date
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={config.showDepartment}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          showDepartment: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    Department
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Asset Picker & Batch Selection */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white xl:col-span-7">
          <div className="space-y-3 border-b border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Select Assets to Print ({selectedAssets.length} selected)
                </h3>
                <p className="text-xs text-slate-500">
                  Check the exact assets you want to print (or filter by Floor / Department and select all).
                </p>
              </div>
              {selectedAssets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                >
                  Clear Selection
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative sm:col-span-2 lg:col-span-1">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search asset code..."
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <select
                aria-label="Filter by Floor"
                value={floorFilter}
                onChange={(e) => setFloorFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Floors</option>
                {lookups?.locations.map((l) => (
                  <option key={l.id} value={String(l.id)}>
                    {l.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by Department"
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Departments</option>
                {lookups?.departments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by Category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Categories</option>
                {lookups?.categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={activeOnly}
                  onChange={(e) => setActiveOnly(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                />
                Operational assets only (hide discarded)
              </label>
              <span className="tabular-nums text-slate-500">
                Showing {filteredAssets.length} of {assets.length} assets
              </span>
            </div>
          </div>

          <div className="max-h-[640px] flex-1 overflow-auto">
            {loading ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-10 animate-pulse rounded bg-slate-100"
                  />
                ))}
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                No matching assets found.
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="w-10 px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Select all filtered assets"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAllFiltered}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                      />
                    </th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      Asset Code
                    </th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      Floor Location
                    </th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      Department
                    </th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      Expiry Date
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAssets.map((asset) => {
                    const isChecked = selectedIdSet.has(asset.id);
                    const isFocused = previewAsset?.id === asset.id;
                    return (
                      <tr
                        key={asset.id}
                        onClick={() => setFocusedAssetId(asset.id)}
                        className={`cursor-pointer transition-colors ${
                          isFocused
                            ? 'bg-indigo-50/70'
                            : isChecked
                              ? 'bg-emerald-50/40 hover:bg-indigo-50/40'
                              : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td
                          className="px-3 py-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${asset.assetCode}`}
                            checked={isChecked}
                            onChange={() => toggleSelectOne(asset)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                          />
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono font-semibold text-indigo-700">
                            {asset.assetCode}
                          </div>
                          {asset.description && (
                            <div className="max-w-[170px] truncate text-[11px] text-slate-500">
                              {asset.description}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          {asset.locationName}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          <div className="max-w-[180px] truncate">
                            {asset.departmentName}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {asset.expiryDate ? formatDate(asset.expiryDate) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
