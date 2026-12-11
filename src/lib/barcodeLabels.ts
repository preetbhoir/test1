import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { formatDate } from './formatters';
import type { AssetDTO } from '../shared/types';

export type BarcodeSymbology = 'qr' | 'code128';
export type QrPayloadMode = 'code_only' | 'full_details';
export type PrinterConnectionMode = 'system_dialog' | 'usb_direct';

export interface LabelPrintConfig {
  widthMm: number;
  heightMm: number;
  columns: 1 | 2;
  columnGapMm: number;
  verticalGapMm: number;
  symbology: BarcodeSymbology;
  qrPayloadMode: QrPayloadMode;
  copiesPerAsset: number;
  density: number; // TSPL 1-15
  showExpiry: boolean;
  showFloor: boolean;
  showDepartment: boolean;
}

export interface LabelSizePreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  note: string;
}

export interface ComputedLabelMetrics {
  widthMm: number;
  heightMm: number;
  padXMm: number;
  padYMm: number;
  innerWidthMm: number;
  innerHeightMm: number;
  scale: number;
  codeFontPt: number;
  floorFontPt: number;
  expiryFontPt: number;
  deptFontPt: number;
  qrSizeMm: number;
  midGapMm: number;
  barHeightMm: number;
}

export interface FittedLabelTypography {
  metrics: ComputedLabelMetrics;
  codeFontPt: number;
  floorFontPt: number;
  expiryFontPt: number;
  deptFontPt: number;
}

export const PRINTER_MODEL_LABEL = 'TCS / TSC P210 (203 DPI)';
export const PRINTER_SERIAL_LABEL = 'TEA21464539';

export const LABEL_SIZE_PRESETS: LabelSizePreset[] = [
  {
    id: '38x25',
    label: '38 × 25 mm',
    widthMm: 38,
    heightMm: 25,
    note: 'Default thermal sticker',
  },
  {
    id: '50x25',
    label: '50 × 25 mm',
    widthMm: 50,
    heightMm: 25,
    note: '2" × 1" wide roll',
  },
  {
    id: '50x35',
    label: '50 × 35 mm',
    widthMm: 50,
    heightMm: 35,
    note: 'Medium asset sticker',
  },
  {
    id: '60x40',
    label: '60 × 40 mm',
    widthMm: 60,
    heightMm: 40,
    note: 'Large asset sticker',
  },
];

export const DEFAULT_LABEL_CONFIG: LabelPrintConfig = {
  widthMm: 38,
  heightMm: 25,
  columns: 1,
  columnGapMm: 2,
  verticalGapMm: 3,
  symbology: 'qr',
  qrPayloadMode: 'code_only',
  copiesPerAsset: 1,
  density: 10,
  showExpiry: true,
  showFloor: true,
  showDepartment: true,
};

export interface RenderedLabelGraphic {
  asset: AssetDTO;
  codeText: string;
  expiryText: string;
  floorText: string;
  departmentText: string;
  graphicDataUrl: string;
}

const PT_TO_MM = 0.352778;
const PX_TO_MM = 25.4 / 96;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes proportional typography and barcode geometry calibrated to 38×25 mm
 * as the baseline (scale = 1.0) and scaling smoothly upward for larger sticker sizes.
 */
export function computeLabelMetrics(
  widthMm: number,
  heightMm: number
): ComputedLabelMetrics {
  const safeW = clamp(Number(widthMm) || 38, 25, 104);
  const safeH = clamp(Number(heightMm) || 25, 15, 100);

  const scaleW = safeW / 38;
  const scaleH = safeH / 25;
  const scale = clamp(Math.min(scaleW, scaleH), 0.72, 2.5);
  // Allow modest extra horizontal readability on wide-short labels (e.g. 50×25)
  const textScale = clamp(scale * 0.75 + scaleW * 0.25, 0.72, 2.4);

  const padXMm = Number(clamp(1.6 * Math.min(1.8, scaleW), 1.2, 3.6).toFixed(2));
  const padYMm = Number(clamp(1.2 * Math.min(1.8, scaleH), 1.0, 3.2).toFixed(2));
  const innerWidthMm = Math.max(12, safeW - padXMm * 2);
  const innerHeightMm = Math.max(10, safeH - padYMm * 2);

  const codeFontPt = Number(clamp(9.4 * textScale, 7.0, 20.0).toFixed(1));
  const floorFontPt = Number(clamp(8.0 * textScale, 6.2, 16.5).toFixed(1));
  const expiryFontPt = Number(clamp(6.2 * textScale, 5.2, 12.5).toFixed(1));
  const deptFontPt = Number(clamp(6.6 * textScale, 5.2, 13.5).toFixed(1));

  // QR code slightly compact so it sits higher with generous breathing room above Department
  const maxQrByHeight = Math.max(7.5, safeH * 0.39);
  const maxQrByWidth = Math.max(7.5, safeW * 0.3);
  const qrSizeMm = Number(
    clamp(Math.min(maxQrByHeight, maxQrByWidth), 7.8, 25).toFixed(1)
  );
  const midGapMm = Number(clamp(1.6 * scale, 1.2, 3.6).toFixed(1));
  const barHeightMm = Number(clamp(safeH * 0.34, 6.5, 24).toFixed(1));

  return {
    widthMm: safeW,
    heightMm: safeH,
    padXMm,
    padYMm,
    innerWidthMm,
    innerHeightMm,
    scale,
    codeFontPt,
    floorFontPt,
    expiryFontPt,
    deptFontPt,
    qrSizeMm,
    midGapMm,
    barHeightMm,
  };
}

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;

function measureTextWidthMm(
  text: string,
  fontPt: number,
  bold: boolean
): number {
  if (!text) return 0;
  if (typeof document !== 'undefined') {
    if (!cachedMeasureCtx) {
      const c = document.createElement('canvas');
      cachedMeasureCtx = c.getContext('2d');
    }
    if (cachedMeasureCtx) {
      const fontPx = fontPt * (96 / 72);
      cachedMeasureCtx.font = `${bold ? '700' : '600'} ${fontPx}px Arial, Helvetica, sans-serif`;
      return cachedMeasureCtx.measureText(text).width * PX_TO_MM;
    }
  }
  // Fallback estimate if offscreen canvas unavailable
  return text.length * fontPt * PT_TO_MM * (bold ? 0.62 : 0.56);
}

/**
 * Dynamically shrinks font size (never enlarges above basePt) so long codes, floors,
 * expiry dates, or departments always fit cleanly inside the sticker width.
 */
export function fitFontPtToMm(
  text: string,
  maxWidthMm: number,
  basePt: number,
  minPt: number,
  bold: boolean
): number {
  const safeMax = Math.max(6, maxWidthMm);
  let pt = basePt;
  while (pt > minPt && measureTextWidthMm(text, pt, bold) > safeMax) {
    pt = Number((pt - 0.3).toFixed(1));
  }
  return Math.max(minPt, pt);
}

export function computeFittedTypography(
  item: {
    codeText: string;
    floorText: string;
    expiryText: string;
    departmentText: string;
  },
  config: LabelPrintConfig
): FittedLabelTypography {
  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const codeFontPt = fitFontPtToMm(
    item.codeText,
    metrics.innerWidthMm,
    metrics.codeFontPt,
    5.8,
    true
  );

  let floorMaxW = metrics.innerWidthMm;
  let expiryMaxW = metrics.innerWidthMm;
  let baseFloorPt = metrics.floorFontPt;
  let baseExpiryPt = metrics.expiryFontPt;

  if (config.symbology === 'qr') {
    const rightColW = Math.max(
      8,
      metrics.innerWidthMm - metrics.qrSizeMm - metrics.midGapMm
    );
    floorMaxW = rightColW;
    expiryMaxW = rightColW;
  } else {
    floorMaxW = config.showExpiry
      ? metrics.innerWidthMm * 0.52
      : metrics.innerWidthMm;
    expiryMaxW = config.showFloor
      ? metrics.innerWidthMm * 0.45
      : metrics.innerWidthMm;
    baseFloorPt = Number((metrics.floorFontPt * 0.88).toFixed(1));
    baseExpiryPt = Number((metrics.expiryFontPt * 0.94).toFixed(1));
  }

  const floorFontPt = fitFontPtToMm(
    item.floorText,
    floorMaxW,
    baseFloorPt,
    5.0,
    true
  );
  const expiryFontPt = fitFontPtToMm(
    item.expiryText,
    expiryMaxW,
    baseExpiryPt,
    4.6,
    false
  );
  const deptFontPt = fitFontPtToMm(
    item.departmentText,
    metrics.innerWidthMm,
    config.symbology === 'qr'
      ? metrics.deptFontPt
      : Number((metrics.deptFontPt * 0.92).toFixed(1)),
    5.0,
    true
  );

  return {
    metrics,
    codeFontPt,
    floorFontPt,
    expiryFontPt,
    deptFontPt,
  };
}

// Minimal WebUSB type definitions for direct USB thermal printer selection
interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface UsbAlternateInterfaceLike {
  interfaceClass: number;
  alternateSetting: number;
  endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
  interfaceNumber: number;
  alternates: UsbAlternateInterfaceLike[];
}

interface UsbConfigurationLike {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
}

export interface UsbPrinterDeviceLike {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: UsbConfigurationLike | null;
  configurations: UsbConfigurationLike[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  transferOut(
    endpointNumber: number,
    data: BufferSource
  ): Promise<{ status: string; bytesWritten: number }>;
}

interface WebUsbNavigator extends Navigator {
  usb?: {
    requestDevice(options: {
      filters: Array<{ vendorId?: number; classCode?: number }>;
    }): Promise<UsbPrinterDeviceLike>;
    getDevices(): Promise<UsbPrinterDeviceLike[]>;
  };
}

export function isWebUsbSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean((navigator as WebUsbNavigator).usb)
  );
}

export function formatUsbDeviceLabel(device: UsbPrinterDeviceLike): string {
  const name = [device.manufacturerName, device.productName]
    .filter(Boolean)
    .join(' ')
    .trim();
  const serial = device.serialNumber ? ` (S/N: ${device.serialNumber})` : '';
  return `${name || `USB Printer (${device.vendorId.toString(16)}:${device.productId.toString(16)})`}${serial}`;
}

export async function requestUsbThermalPrinter(): Promise<UsbPrinterDeviceLike> {
  const nav = navigator as WebUsbNavigator;
  if (!nav.usb) {
    throw new Error(
      'Direct USB printer selection requires Chrome or Edge over HTTPS. Use System Printer Dialog or Download 1:1 Label PDF instead.'
    );
  }
  try {
    const device = await nav.usb.requestDevice({
      filters: [{ classCode: 7 }, { vendorId: 0x1203 }],
    });
    return device;
  } catch (err) {
    if (err instanceof Error && err.name === 'NotFoundError') {
      throw new Error(
        'No USB printer was selected. Make sure your TCS P210 is powered on and connected via USB.'
      );
    }
    if (err instanceof Error && err.name === 'SecurityError') {
      throw new Error(
        'Direct USB access is blocked inside an embedded preview frame. Open the app directly in Chrome/Edge or use System Printer Dialog / Download 1:1 Label PDF.'
      );
    }
    throw new Error(
      err instanceof Error ? err.message : 'Could not connect to USB printer.'
    );
  }
}

export function buildBarcodePayload(
  asset: AssetDTO,
  config: LabelPrintConfig
): string {
  if (config.symbology === 'code128' || config.qrPayloadMode === 'code_only') {
    return asset.assetCode.trim();
  }
  const parts = [
    `Code: ${asset.assetCode.trim()}`,
    `Floor: ${asset.locationName.trim()}`,
    `Dept: ${asset.departmentName.trim()}`,
    `Exp: ${asset.expiryDate ? formatDate(asset.expiryDate) : 'N/A'}`,
  ];
  return parts.join('\n');
}

export function formatExpiryLabel(asset: AssetDTO): string {
  return asset.expiryDate ? `Exp: ${formatDate(asset.expiryDate)}` : 'Exp: N/A';
}

export async function generateQrDataUrl(
  text: string,
  sizePx = 280
): Promise<string> {
  return QRCode.toDataURL(text, {
    width: sizePx,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
}

export function generateCode128DataUrl(text: string): string {
  const canvas = document.createElement('canvas');
  const safeCode = text.replace(/[^\x20-\x7E]/g, '') || 'ASSET';
  JsBarcode(canvas, safeCode, {
    format: 'CODE128',
    displayValue: false,
    margin: 2,
    width: 2,
    height: 70,
    background: '#ffffff',
    lineColor: '#000000',
  });
  return canvas.toDataURL('image/png');
}

export async function renderLabelGraphic(
  asset: AssetDTO,
  config: LabelPrintConfig
): Promise<RenderedLabelGraphic> {
  const payload = buildBarcodePayload(asset, config);
  const graphicDataUrl =
    config.symbology === 'qr'
      ? await generateQrDataUrl(payload, 300)
      : generateCode128DataUrl(payload);

  return {
    asset,
    codeText: asset.assetCode.trim(),
    expiryText: formatExpiryLabel(asset),
    floorText: asset.locationName.trim() || '—',
    departmentText: asset.departmentName.trim() || '—',
    graphicDataUrl,
  };
}

function expandWithCopies<T>(items: T[], copies: number): T[] {
  const safeCopies = Math.max(1, Math.min(20, Math.round(copies || 1)));
  const out: T[] = [];
  for (const item of items) {
    for (let i = 0; i < safeCopies; i += 1) {
      out.push(item);
    }
  }
  return out;
}

function buildSingleLabelElement(
  item: RenderedLabelGraphic,
  config: LabelPrintConfig
): HTMLDivElement {
  const fitted = computeFittedTypography(item, config);
  const { metrics } = fitted;

  const label = document.createElement('div');
  label.className = 'af-print-label';
  label.style.width = `${metrics.widthMm}mm`;
  label.style.height = `${metrics.heightMm}mm`;
  const bottomPadMm = Number((metrics.padYMm + 1.0 * metrics.scale).toFixed(2));
  label.style.padding = `${metrics.padYMm}mm ${metrics.padXMm}mm ${bottomPadMm}mm ${metrics.padXMm}mm`;

  const codeTop = document.createElement('div');
  codeTop.className = 'af-print-code-top';
  codeTop.style.fontSize = `${fitted.codeFontPt.toFixed(1)}pt`;
  codeTop.textContent = item.codeText;
  label.appendChild(codeTop);

  if (config.symbology === 'qr') {
    const midQr = document.createElement('div');
    midQr.className = 'af-print-mid-qr';
    midQr.style.gap = `${metrics.midGapMm}mm`;
    midQr.style.marginBottom = `${(0.7 * metrics.scale).toFixed(2)}mm`;

    const img = document.createElement('img');
    img.className = 'af-print-qr-img';
    img.src = item.graphicDataUrl;
    img.alt = '';
    img.style.width = `${metrics.qrSizeMm}mm`;
    img.style.height = `${metrics.qrSizeMm}mm`;
    midQr.appendChild(img);

    const meta = document.createElement('div');
    meta.className = 'af-print-mid-meta';

    if (config.showFloor) {
      const floorEl = document.createElement('div');
      floorEl.className = 'af-print-floor';
      floorEl.style.fontSize = `${fitted.floorFontPt.toFixed(1)}pt`;
      floorEl.textContent = item.floorText;
      meta.appendChild(floorEl);
    }
    if (config.showExpiry) {
      const expEl = document.createElement('div');
      expEl.className = 'af-print-expiry';
      expEl.style.fontSize = `${fitted.expiryFontPt.toFixed(1)}pt`;
      expEl.textContent = item.expiryText;
      meta.appendChild(expEl);
    }

    midQr.appendChild(meta);
    label.appendChild(midQr);

    if (config.showDepartment) {
      const deptEl = document.createElement('div');
      deptEl.className = 'af-print-dept';
      deptEl.style.fontSize = `${fitted.deptFontPt.toFixed(1)}pt`;
      deptEl.textContent = item.departmentText;
      label.appendChild(deptEl);
    }
  } else {
    const midBar = document.createElement('div');
    midBar.className = 'af-print-mid-bar';

    const img = document.createElement('img');
    img.className = 'af-print-bar-img';
    img.src = item.graphicDataUrl;
    img.alt = '';
    img.style.height = `${metrics.barHeightMm}mm`;
    midBar.appendChild(img);
    label.appendChild(midBar);

    const footer = document.createElement('div');
    footer.className = 'af-print-bar-footer';

    const row = document.createElement('div');
    row.className = 'af-print-bar-row';

    const floorSpan = document.createElement('span');
    floorSpan.className = 'af-print-floor-inline';
    floorSpan.style.fontSize = `${fitted.floorFontPt.toFixed(1)}pt`;
    floorSpan.textContent = config.showFloor ? item.floorText : '';
    row.appendChild(floorSpan);

    if (config.showExpiry) {
      const expSpan = document.createElement('span');
      expSpan.className = 'af-print-expiry-inline';
      expSpan.style.fontSize = `${fitted.expiryFontPt.toFixed(1)}pt`;
      expSpan.textContent = item.expiryText;
      row.appendChild(expSpan);
    }
    footer.appendChild(row);

    if (config.showDepartment) {
      const deptEl = document.createElement('div');
      deptEl.className = 'af-print-dept';
      deptEl.style.fontSize = `${fitted.deptFontPt.toFixed(1)}pt`;
      deptEl.textContent = item.departmentText;
      footer.appendChild(deptEl);
    }
    label.appendChild(footer);
  }

  return label;
}

export interface BrowserPrintResult {
  dialogLikelyOpened: boolean;
  labelCount: number;
}

/**
 * Prints exact-millimeter monochrome thermal labels using direct window.print()
 * and a dedicated @media print container calibrated for 38×25mm and larger sizes.
 */
export async function printAssetLabelsBrowser(
  assets: AssetDTO[],
  config: LabelPrintConfig
): Promise<BrowserPrintResult> {
  if (assets.length === 0) {
    throw new Error('Select at least one asset to print.');
  }

  const rendered = await Promise.all(
    assets.map((asset) => renderLabelGraphic(asset, config))
  );
  const expanded = expandWithCopies(rendered, config.copiesPerAsset);

  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const pageWidthMm =
    config.columns === 2
      ? metrics.widthMm * 2 + config.columnGapMm
      : metrics.widthMm;
  const pageHeightMm = metrics.heightMm;

  document.getElementById('assetflow-print-sheet')?.remove();
  document.getElementById('assetflow-print-style')?.remove();

  const styleEl = document.createElement('style');
  styleEl.id = 'assetflow-print-style';
  styleEl.textContent = `
    @page {
      size: ${pageWidthMm}mm ${pageHeightMm}mm;
      margin: 0;
    }
    #assetflow-print-sheet {
      display: none;
    }
    @media print {
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        width: ${pageWidthMm}mm !important;
      }
      body > *:not(#assetflow-print-sheet) {
        display: none !important;
      }
      #assetflow-print-sheet {
        display: block !important;
        position: static !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
        font-family: Arial, Helvetica, sans-serif !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      #assetflow-print-sheet * {
        box-sizing: border-box !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .af-print-page-row {
        display: flex !important;
        flex-direction: row !important;
        align-items: stretch !important;
        page-break-after: always !important;
        break-after: page !important;
        overflow: hidden !important;
      }
      .af-print-page-row:last-child {
        page-break-after: auto !important;
        break-after: auto !important;
      }
      .af-print-label {
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        background: #ffffff !important;
        color: #000000 !important;
        overflow: hidden !important;
      }
      .af-print-code-top {
        text-align: center !important;
        font-weight: 800 !important;
        letter-spacing: 0.015em !important;
        line-height: 1.08 !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      .af-print-mid-qr {
        display: flex !important;
        flex-direction: row !important;
        align-items: center !important;
        margin: 0.3mm 0 !important;
      }
      .af-print-qr-img {
        display: block !important;
        flex-shrink: 0 !important;
        image-rendering: pixelated !important;
      }
      .af-print-mid-meta {
        display: flex !important;
        flex-direction: column !important;
        justify-content: center !important;
        min-width: 0 !important;
        flex: 1 !important;
        gap: 0.6mm !important;
      }
      .af-print-floor {
        font-weight: 700 !important;
        line-height: 1.12 !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      .af-print-expiry {
        font-weight: 600 !important;
        line-height: 1.12 !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      .af-print-dept {
        font-weight: 700 !important;
        line-height: 1.12 !important;
        text-align: left !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      .af-print-mid-bar {
        display: flex !important;
        justify-content: center !important;
        align-items: center !important;
        margin: 0.3mm 0 !important;
      }
      .af-print-bar-img {
        max-width: 100% !important;
        object-fit: contain !important;
        display: block !important;
      }
      .af-print-bar-footer {
        display: flex !important;
        flex-direction: column !important;
        gap: 0.4mm !important;
      }
      .af-print-bar-row {
        display: flex !important;
        justify-content: space-between !important;
        align-items: baseline !important;
        gap: 1.2mm !important;
      }
      .af-print-floor-inline {
        font-weight: 700 !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      .af-print-expiry-inline {
        font-weight: 600 !important;
        white-space: nowrap !important;
        flex-shrink: 0 !important;
      }
    }
  `;

  const sheetEl = document.createElement('div');
  sheetEl.id = 'assetflow-print-sheet';

  if (config.columns === 2) {
    for (let i = 0; i < expanded.length; i += 2) {
      const rowEl = document.createElement('div');
      rowEl.className = 'af-print-page-row';
      rowEl.style.width = `${pageWidthMm}mm`;
      rowEl.style.height = `${pageHeightMm}mm`;
      rowEl.style.gap = `${config.columnGapMm}mm`;
      rowEl.appendChild(buildSingleLabelElement(expanded[i], config));
      if (expanded[i + 1]) {
        rowEl.appendChild(buildSingleLabelElement(expanded[i + 1], config));
      } else {
        const blank = document.createElement('div');
        blank.className = 'af-print-label';
        blank.style.width = `${metrics.widthMm}mm`;
        blank.style.height = `${metrics.heightMm}mm`;
        rowEl.appendChild(blank);
      }
      sheetEl.appendChild(rowEl);
    }
  } else {
    for (const item of expanded) {
      const rowEl = document.createElement('div');
      rowEl.className = 'af-print-page-row';
      rowEl.style.width = `${pageWidthMm}mm`;
      rowEl.style.height = `${pageHeightMm}mm`;
      rowEl.appendChild(buildSingleLabelElement(item, config));
      sheetEl.appendChild(rowEl);
    }
  }

  document.head.appendChild(styleEl);
  document.body.appendChild(sheetEl);

  const imgs = Array.from(sheetEl.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) =>
      typeof img.decode === 'function'
        ? img.decode().catch(() => undefined)
        : Promise.resolve()
    )
  );

  await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));

  const cleanup = () => {
    sheetEl.remove();
    styleEl.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  const startedAt = Date.now();
  window.print();
  const elapsedMs = Date.now() - startedAt;

  window.setTimeout(cleanup, 1500);

  return {
    dialogLikelyOpened: elapsedMs >= 60,
    labelCount: expanded.length,
  };
}

function fitPdfTextToWidth(
  doc: jsPDF,
  text: string,
  maxWidthMm: number,
  initialFontPt: number,
  minFontPt = 4.6
): { text: string; fontSize: number } {
  let fontSize = initialFontPt;
  doc.setFontSize(fontSize);
  while (doc.getTextWidth(text) > maxWidthMm && fontSize > minFontPt) {
    fontSize = Number((fontSize - 0.3).toFixed(1));
    doc.setFontSize(fontSize);
  }
  let display = text;
  if (doc.getTextWidth(display) > maxWidthMm) {
    while (display.length > 3 && doc.getTextWidth(`${display}…`) > maxWidthMm) {
      display = display.slice(0, -1);
    }
    display = `${display}…`;
  }
  return { text: display, fontSize };
}

function drawLabelOnPdf(
  doc: jsPDF,
  item: RenderedLabelGraphic,
  offsetX: number,
  config: LabelPrintConfig
): void {
  const fitted = computeFittedTypography(item, config);
  const { metrics } = fitted;
  const { widthMm: w, heightMm: h, padXMm: padX, padYMm: padY, innerWidthMm: innerW } =
    metrics;

  doc.setTextColor(0, 0, 0);

  // Top Center: Asset Code
  doc.setFont('helvetica', 'bold');
  const codeFit = fitPdfTextToWidth(
    doc,
    item.codeText,
    innerW,
    fitted.codeFontPt,
    5.6
  );
  doc.setFontSize(codeFit.fontSize);
  const codeBaselineY = padY + codeFit.fontSize * 0.34;
  doc.text(codeFit.text, offsetX + w / 2, codeBaselineY, { align: 'center' });

  if (config.symbology === 'qr') {
    const qrSize = metrics.qrSizeMm;
    const deptBottomOffset = 1.3 * metrics.scale;
    const bottomAreaH = config.showDepartment
      ? fitted.deptFontPt * PT_TO_MM + deptBottomOffset + 0.8
      : 0.8;
    const midTop = codeBaselineY + 0.65 * metrics.scale;
    const midAvailH = Math.max(qrSize, h - padY - bottomAreaH - midTop);
    const qrY = midTop + Math.max(0, (midAvailH - qrSize) * 0.22);
    const qrX = offsetX + padX;

    doc.addImage(item.graphicDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

    const metaX = qrX + qrSize + metrics.midGapMm;
    const metaMaxW = Math.max(8, offsetX + w - padX - metaX);
    const metaCenterY = qrY + qrSize / 2;

    if (config.showFloor && config.showExpiry) {
      doc.setFont('helvetica', 'bold');
      const floorFit = fitPdfTextToWidth(
        doc,
        item.floorText,
        metaMaxW,
        fitted.floorFontPt,
        4.8
      );
      doc.setFontSize(floorFit.fontSize);
      doc.text(floorFit.text, metaX, metaCenterY - 0.5 * metrics.scale);

      doc.setFont('helvetica', 'normal');
      const expFit = fitPdfTextToWidth(
        doc,
        item.expiryText,
        metaMaxW,
        fitted.expiryFontPt,
        4.5
      );
      doc.setFontSize(expFit.fontSize);
      doc.text(expFit.text, metaX, metaCenterY + 2.6 * metrics.scale);
    } else if (config.showFloor) {
      doc.setFont('helvetica', 'bold');
      const floorFit = fitPdfTextToWidth(
        doc,
        item.floorText,
        metaMaxW,
        fitted.floorFontPt,
        4.8
      );
      doc.setFontSize(floorFit.fontSize);
      doc.text(floorFit.text, metaX, metaCenterY + 1.0 * metrics.scale);
    } else if (config.showExpiry) {
      doc.setFont('helvetica', 'normal');
      const expFit = fitPdfTextToWidth(
        doc,
        item.expiryText,
        metaMaxW,
        fitted.expiryFontPt,
        4.5
      );
      doc.setFontSize(expFit.fontSize);
      doc.text(expFit.text, metaX, metaCenterY + 1.0 * metrics.scale);
    }

    if (config.showDepartment) {
      doc.setFont('helvetica', 'bold');
      const deptFit = fitPdfTextToWidth(
        doc,
        item.departmentText,
        innerW,
        fitted.deptFontPt,
        4.5
      );
      doc.setFontSize(deptFit.fontSize);
      doc.text(deptFit.text, offsetX + padX, h - padY - deptBottomOffset);
    }
  } else {
    const barY = codeBaselineY + 0.9 * metrics.scale;
    const barH = metrics.barHeightMm;
    doc.addImage(item.graphicDataUrl, 'PNG', offsetX + padX, barY, innerW, barH);

    const rowY = barY + barH + Math.max(2.6, 2.8 * metrics.scale);
    if (config.showFloor) {
      doc.setFont('helvetica', 'bold');
      const floorFit = fitPdfTextToWidth(
        doc,
        item.floorText,
        config.showExpiry ? innerW * 0.52 : innerW,
        fitted.floorFontPt,
        4.8
      );
      doc.setFontSize(floorFit.fontSize);
      doc.text(floorFit.text, offsetX + padX, rowY);
    }
    if (config.showExpiry) {
      doc.setFont('helvetica', 'normal');
      const expFit = fitPdfTextToWidth(
        doc,
        item.expiryText,
        config.showFloor ? innerW * 0.45 : innerW,
        fitted.expiryFontPt,
        4.5
      );
      doc.setFontSize(expFit.fontSize);
      doc.text(expFit.text, offsetX + w - padX, rowY, { align: 'right' });
    }
    if (config.showDepartment) {
      doc.setFont('helvetica', 'bold');
      const deptFit = fitPdfTextToWidth(
        doc,
        item.departmentText,
        innerW,
        fitted.deptFontPt,
        4.5
      );
      doc.setFontSize(deptFit.fontSize);
      doc.text(deptFit.text, offsetX + padX, h - padY - 1.3 * metrics.scale);
    }
  }
}

/**
 * Generates an exact-millimeter PDF ready for 100% Actual Size printing on TCS / TSC P210.
 */
export async function downloadAssetLabelsPdf(
  assets: AssetDTO[],
  config: LabelPrintConfig
): Promise<string> {
  if (assets.length === 0) {
    throw new Error('Select at least one asset to generate PDF.');
  }

  const rendered = await Promise.all(
    assets.map((asset) => renderLabelGraphic(asset, config))
  );
  const expanded = expandWithCopies(rendered, config.copiesPerAsset);

  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const pageWidthMm =
    config.columns === 2
      ? metrics.widthMm * 2 + config.columnGapMm
      : metrics.widthMm;
  const pageHeightMm = metrics.heightMm;

  const orientation = pageWidthMm >= pageHeightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [pageWidthMm, pageHeightMm],
    compress: true,
  });

  if (config.columns === 2) {
    for (let i = 0; i < expanded.length; i += 2) {
      if (i > 0) {
        doc.addPage([pageWidthMm, pageHeightMm], orientation);
      }
      drawLabelOnPdf(doc, expanded[i], 0, config);
      if (expanded[i + 1]) {
        drawLabelOnPdf(
          doc,
          expanded[i + 1],
          metrics.widthMm + config.columnGapMm,
          config
        );
      }
    }
  } else {
    expanded.forEach((item, idx) => {
      if (idx > 0) {
        doc.addPage([pageWidthMm, pageHeightMm], orientation);
      }
      drawLabelOnPdf(doc, item, 0, config);
    });
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `assetflow-labels-${metrics.widthMm}x${metrics.heightMm}mm-${stamp}.pdf`;
  doc.save(fileName);
  return fileName;
}

function sanitizeTsplText(value: string, maxLen = 36): string {
  const clean = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}.`;
}

function buildSingleTsplCommands(
  asset: AssetDTO,
  offsetXDots: number,
  config: LabelPrintConfig
): string[] {
  // TSC P210 / TE210 = 203 DPI => 8 dots per mm
  const DOTS_PER_MM = 8;
  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const wDots = Math.round(metrics.widthMm * DOTS_PER_MM);
  const hDots = Math.round(metrics.heightMm * DOTS_PER_MM);
  const padX = Math.round(metrics.padXMm * DOTS_PER_MM);
  const padY = Math.round(metrics.padYMm * DOTS_PER_MM);

  // Select TSPL built-in bitmap fonts proportional to paper size
  // Font "1" = 8x12, Font "2" = 12x20, Font "3" = 16x24, Font "4" = 24x32
  const isSmall = metrics.widthMm <= 42 || metrics.heightMm <= 27;
  const isLarge = metrics.widthMm >= 58 && metrics.heightMm >= 38;

  const codeFont = isLarge ? '4' : isSmall ? '2' : '3';
  const codeCharW = isLarge ? 24 : isSmall ? 12 : 16;
  const codeMaxChars = Math.max(8, Math.floor((wDots - padX * 2) / codeCharW));
  const code = sanitizeTsplText(asset.assetCode, codeMaxChars);

  const floorFont = isLarge ? '3' : isSmall ? '2' : '3';
  const expiryFont = isLarge ? '2' : isSmall ? '1' : '2';
  const deptFont = isLarge ? '2' : isSmall ? '1' : '2';
  const deptCharW = isLarge ? 12 : isSmall ? 8 : 12;
  const deptMaxChars = Math.max(10, Math.floor((wDots - padX * 2) / deptCharW));

  const payload = sanitizeTsplText(
    buildBarcodePayload(asset, config).replace(/\n/g, ' | '),
    120
  );

  const lines: string[] = [];

  // Top Center Asset Code (alignment=2 centers horizontally around centerX in TSPL2)
  const centerX = offsetXDots + Math.round(wDots / 2);
  lines.push(`TEXT ${centerX},${padY},"${codeFont}",0,1,1,2,"${code}"`);

  const codeH = isLarge ? 34 : isSmall ? 22 : 28;

  if (config.symbology === 'qr') {
    const cellWidth = isLarge ? 5 : isSmall ? 3 : 4;
    const qrApproxDots = cellWidth * 25;
    const qrY = padY + codeH + (isSmall ? 4 : 6);
    const qrX = offsetXDots + padX;
    lines.push(`QRCODE ${qrX},${qrY},M,${cellWidth},A,0,M2,"${payload}"`);

    const rightX = qrX + qrApproxDots + Math.round(metrics.midGapMm * DOTS_PER_MM);
    const rightAvailDots = Math.max(48, offsetXDots + wDots - padX - rightX);
    const floorCharW = floorFont === '3' ? 16 : 12;
    const expCharW = expiryFont === '2' ? 12 : 8;

    const floor = sanitizeTsplText(
      asset.locationName,
      Math.max(6, Math.floor(rightAvailDots / floorCharW))
    );
    const expiry = sanitizeTsplText(
      formatExpiryLabel(asset),
      Math.max(8, Math.floor(rightAvailDots / expCharW))
    );
    const dept = sanitizeTsplText(asset.departmentName, deptMaxChars);

    if (config.showFloor) {
      lines.push(
        `TEXT ${rightX},${qrY + (isSmall ? 8 : 12)},"${floorFont}",0,1,1,"${floor}"`
      );
    }
    if (config.showExpiry) {
      const expOffset = config.showFloor ? (isSmall ? 36 : 44) : 16;
      lines.push(
        `TEXT ${rightX},${qrY + expOffset},"${expiryFont}",0,1,1,"${expiry}"`
      );
    }
    if (config.showDepartment) {
      const deptH = isSmall ? 14 : 22;
      const deptY = Math.max(
        qrY + qrApproxDots + 4,
        hDots - padY - deptH - (isSmall ? 10 : 12)
      );
      lines.push(
        `TEXT ${offsetXDots + padX},${deptY},"${deptFont}",0,1,1,"${dept}"`
      );
    }
  } else {
    const barY = padY + codeH + 6;
    const barH = Math.round(metrics.barHeightMm * DOTS_PER_MM);
    const narrow = isSmall ? 1 : 2;
    const wide = isSmall ? 2 : 3;
    lines.push(
      `BARCODE ${offsetXDots + padX},${barY},"128",${barH},0,0,${narrow},${wide},"${code}"`
    );
    const metaY = barY + barH + (isSmall ? 6 : 10);
    const floor = sanitizeTsplText(asset.locationName, isSmall ? 12 : 18);
    const expiry = sanitizeTsplText(formatExpiryLabel(asset), 18);
    const dept = sanitizeTsplText(asset.departmentName, deptMaxChars);

    const metaLine = [
      config.showFloor ? floor : '',
      config.showExpiry ? expiry : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (metaLine) {
      lines.push(
        `TEXT ${offsetXDots + padX},${metaY},"${expiryFont}",0,1,1,"${metaLine}"`
      );
    }
    if (config.showDepartment) {
      const deptY = Math.min(hDots - padY - 22, metaY + (isSmall ? 18 : 26));
      lines.push(
        `TEXT ${offsetXDots + padX},${deptY},"${deptFont}",0,1,1,"${dept}"`
      );
    }
  }

  return lines;
}

export function buildTsplJobString(
  assets: AssetDTO[],
  config: LabelPrintConfig
): string {
  const DOTS_PER_MM = 8;
  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const pageWidthMm =
    config.columns === 2
      ? metrics.widthMm * 2 + config.columnGapMm
      : metrics.widthMm;
  const expanded = expandWithCopies(assets, config.copiesPerAsset);
  const density = Math.max(1, Math.min(15, Math.round(config.density || 10)));

  const commands: string[] = [
    `; AssetFlow TSPL2 Thermal Label Job`,
    `; Printer: ${PRINTER_MODEL_LABEL} | S/N: ${PRINTER_SERIAL_LABEL}`,
    `SIZE ${pageWidthMm} mm, ${metrics.heightMm} mm`,
    `GAP ${config.verticalGapMm} mm, 0 mm`,
    `DENSITY ${density}`,
    `SPEED 3`,
    `DIRECTION 1`,
    `REFERENCE 0,0`,
    `CODEPAGE UTF-8`,
  ];

  if (config.columns === 2) {
    const rightOffsetDots = Math.round(
      (metrics.widthMm + config.columnGapMm) * DOTS_PER_MM
    );
    for (let i = 0; i < expanded.length; i += 2) {
      commands.push('CLS');
      commands.push(...buildSingleTsplCommands(expanded[i], 0, config));
      if (expanded[i + 1]) {
        commands.push(
          ...buildSingleTsplCommands(expanded[i + 1], rightOffsetDots, config)
        );
      }
      commands.push('PRINT 1,1');
    }
  } else {
    for (const asset of expanded) {
      commands.push('CLS');
      commands.push(...buildSingleTsplCommands(asset, 0, config));
      commands.push('PRINT 1,1');
    }
  }

  return `${commands.join('\r\n')}\r\n`;
}

/**
 * Sends raw 203 DPI TSPL2 label commands directly over USB to a connected TCS / TSC P210 printer.
 */
export async function printTsplOverUsb(
  device: UsbPrinterDeviceLike,
  assets: AssetDTO[],
  config: LabelPrintConfig
): Promise<number> {
  if (assets.length === 0) {
    throw new Error('Select at least one asset to print.');
  }

  const tspl = buildTsplJobString(assets, config);
  const payloadBytes = new TextEncoder().encode(tspl);

  let claimedInterface: number | null = null;
  try {
    if (!device.opened) {
      await device.open();
    }
    if (!device.configuration && device.configurations.length > 0) {
      await device.selectConfiguration(
        device.configurations[0].configurationValue
      );
    }

    const activeConfig = device.configuration;
    if (!activeConfig) {
      throw new Error('USB printer has no active configuration.');
    }

    let outEndpointNumber: number | null = null;
    let targetInterfaceNumber: number | null = null;

    for (const iface of activeConfig.interfaces) {
      for (const alt of iface.alternates) {
        const outEp = alt.endpoints.find(
          (ep) => ep.direction === 'out' && ep.type === 'bulk'
        );
        if (outEp) {
          targetInterfaceNumber = iface.interfaceNumber;
          outEndpointNumber = outEp.endpointNumber;
          break;
        }
      }
      if (outEndpointNumber !== null) break;
    }

    if (targetInterfaceNumber === null || outEndpointNumber === null) {
      throw new Error(
        'Could not locate a USB print output endpoint on the selected printer.'
      );
    }

    await device.claimInterface(targetInterfaceNumber);
    claimedInterface = targetInterfaceNumber;

    const CHUNK_SIZE = 4096;
    for (let offset = 0; offset < payloadBytes.length; offset += CHUNK_SIZE) {
      const chunk = payloadBytes.slice(offset, offset + CHUNK_SIZE);
      const res = await device.transferOut(outEndpointNumber, chunk);
      if (res.status !== 'ok') {
        throw new Error(`USB printer transfer returned status "${res.status}".`);
      }
    }

    return (
      assets.length *
      Math.max(1, Math.min(20, Math.round(config.copiesPerAsset || 1)))
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (
      rawMsg.toLowerCase().includes('claim') ||
      rawMsg.toLowerCase().includes('access denied') ||
      rawMsg.toLowerCase().includes('unable to claim')
    ) {
      throw new Error(
        'Your laptop OS driver is currently holding the USB port for the TCS P210. Switch to "Laptop Printer Dialog" or click "Download 1:1 Label PDF" to print through the installed TCS P210 driver.'
      );
    }
    throw new Error(rawMsg || 'Failed to send labels to USB printer.');
  } finally {
    if (claimedInterface !== null) {
      await device.releaseInterface(claimedInterface).catch(() => undefined);
    }
  }
}

/**
 * Generates a native 203 DPI TSPL2 (.prn) print job for TCS / TSC P210 (S/N TEA21464539).
 */
export function downloadTsplForTscP210(
  assets: AssetDTO[],
  config: LabelPrintConfig
): string {
  if (assets.length === 0) {
    throw new Error('Select at least one asset to generate TSPL file.');
  }

  const metrics = computeLabelMetrics(config.widthMm, config.heightMm);
  const tspl = buildTsplJobString(assets, config);
  const blob = new Blob([tspl], {
    type: 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `tsc-p210-labels-${metrics.widthMm}x${metrics.heightMm}mm-${stamp}.prn`;
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return fileName;
}
