import impactoEmblemUrl from '../assets/images/impacto_mnt_logo_1797431623532.jpg';

export type CompanyReportLayoutKey =
  | 'UNIFICADO'
  | 'EUROATLANTIC'
  | 'ATLAS'
  | 'KALITTA'
  | 'ORBITAL_WAMOS'
  | 'KOREAN_AVION';

export type LogoMotif =
  | 'IMPACTO'
  | 'WING_CREST'
  | 'GLOBE_GOLD'
  | 'SPEED_STRIPES'
  | 'ORBIT_RING'
  | 'TAEGEUK'
  | 'WING_SHIELD'
  | 'TAIL_MODERN';

export interface CompanyBrandProfile {
  key: string;
  layoutKey: CompanyReportLayoutKey;
  layoutLabel: string;
  displayName: string;
  shortCode: string;
  tagline: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  tintHex: string;
  borderHex: string;
  textOnPrimaryHex: string;
  primaryRgb: [number, number, number];
  secondaryRgb: [number, number, number];
  accentRgb: [number, number, number];
  tintRgb: [number, number, number];
  motif: LogoMotif;
  buildReportTitle: (baseFilter: string, isAllCompanies: boolean) => string;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function hexToArgb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase()}`;
}

export const IMPACTO_BRAND = {
  name: 'IMPACTO MNT',
  subtitle: 'Manutenção Aeronáutica & Engenharia',
  emblemUrl: impactoEmblemUrl,
  primaryHex: '#0F4C81',
  secondaryHex: '#0F172A',
  accentHex: '#0284C7',
  tintHex: '#F0F6FC',
  primaryRgb: [15, 76, 129] as [number, number, number],
  accentRgb: [2, 132, 199] as [number, number, number],
};

function makeProfile(
  cfg: Omit<
    CompanyBrandProfile,
    'primaryRgb' | 'secondaryRgb' | 'accentRgb' | 'tintRgb'
  >
): CompanyBrandProfile {
  return {
    ...cfg,
    primaryRgb: hexToRgbTuple(cfg.primaryHex),
    secondaryRgb: hexToRgbTuple(cfg.secondaryHex),
    accentRgb: hexToRgbTuple(cfg.accentHex),
    tintRgb: hexToRgbTuple(cfg.tintHex),
  };
}

export const ALL_OPERATORS_PROFILE = makeProfile({
  key: 'TODAS',
  layoutKey: 'UNIFICADO',
  layoutLabel: 'Modelo Unificado (Todos Operadores)',
  displayName: 'TODOS OPERADORES',
  shortCode: 'MNT',
  tagline: 'Faturamento Consolidado Multi-Operador',
  primaryHex: '#0F4C81',
  secondaryHex: '#0F172A',
  accentHex: '#0284C7',
  tintHex: '#F0F6FC',
  borderHex: '#BFDBFE',
  textOnPrimaryHex: '#FFFFFF',
  motif: 'IMPACTO',
  buildReportTitle: (baseFilter) => {
    const baseTxt = baseFilter === 'TODAS' ? 'TODAS BASES' : baseFilter.toUpperCase();
    return `RELATÓRIO MENSAL DE COBRANÇA - ${baseTxt} "TODOS OPERADORES"`;
  },
});

const KNOWN_PROFILES: Array<{ match: RegExp; profile: CompanyBrandProfile }> = [
  {
    match: /euroatlantic|\bmmz\b/i,
    profile: makeProfile({
      key: 'EUROATLANTIC',
      layoutKey: 'EUROATLANTIC',
      layoutLabel: 'Modelo EuroAtlantic (MMZ)',
      displayName: 'euroAtlantic airways',
      shortCode: 'MMZ',
      tagline: 'Line Maintenance Billing Report',
      primaryHex: '#00338D',
      secondaryHex: '#001E5A',
      accentHex: '#C59B27',
      tintHex: '#EEF4FF',
      borderHex: '#BDD2FA',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'WING_CREST',
      buildReportTitle: (baseFilter) => {
        const baseTxt = baseFilter === 'TODAS' ? 'VCP/GRU' : baseFilter.toUpperCase();
        return `RELATÓRIO PARA COBRANÇA - ${baseTxt} "EUROATLANTIC"`;
      },
    }),
  },
  {
    match: /atlas|\bgti\b/i,
    profile: makeProfile({
      key: 'ATLAS',
      layoutKey: 'ATLAS',
      layoutLabel: 'Modelo Atlas Air (GTI)',
      displayName: 'ATLAS AIR',
      shortCode: 'GTI',
      tagline: 'Cargo & Charter Line Maintenance',
      primaryHex: '#002D62',
      secondaryHex: '#091A36',
      accentHex: '#D4AF37',
      tintHex: '#EFF4FA',
      borderHex: '#BFD0E8',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'GLOBE_GOLD',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "ATLAS AIR"',
    }),
  },
  {
    match: /kalitta|\bcks\b/i,
    profile: makeProfile({
      key: 'KALITTA',
      layoutKey: 'KALITTA',
      layoutLabel: 'Modelo Kalitta Air (CKS)',
      displayName: 'KALITTA AIR',
      shortCode: 'CKS',
      tagline: 'Heavy Freighter Line Support',
      primaryHex: '#B91C1C',
      secondaryHex: '#1E293B',
      accentHex: '#F59E0B',
      tintHex: '#FEF2F2',
      borderHex: '#FECACA',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'SPEED_STRIPES',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "KALITTA AIR"',
    }),
  },
  {
    match: /orbital|wamos|\bwfs\b/i,
    profile: makeProfile({
      key: 'ORBITAL_WAMOS',
      layoutKey: 'ORBITAL_WAMOS',
      layoutLabel: 'Modelo WFS Orbital / Wamos',
      displayName: 'WFS ORBITAL · WAMOS',
      shortCode: 'WFS',
      tagline: 'Ground & Line Maintenance Control',
      primaryHex: '#0F3D5E',
      secondaryHex: '#7C2D12',
      accentHex: '#EA580C',
      tintHex: '#FFF7ED',
      borderHex: '#FED7AA',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'ORBIT_RING',
      buildReportTitle: (baseFilter) => {
        const baseTxt = baseFilter === 'TODAS' ? 'GRU' : baseFilter.toUpperCase();
        return `RELATÓRIO COBRANÇA - ${baseTxt} "ORBITAL / WAMOS"`;
      },
    }),
  },
  {
    match: /korean|\bkal\b/i,
    profile: makeProfile({
      key: 'KOREAN',
      layoutKey: 'KOREAN_AVION',
      layoutLabel: 'Modelo Korean Air (KAL)',
      displayName: 'KOREAN AIR',
      shortCode: 'KAL',
      tagline: 'Line Maintenance Attendance Sheet',
      primaryHex: '#0064B0',
      secondaryHex: '#003B6F',
      accentHex: '#DC2626',
      tintHex: '#F0F8FF',
      borderHex: '#BAE0FD',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'TAEGEUK',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "KOREAN AIR"',
    }),
  },
  {
    match: /avion|\bnvd\b/i,
    profile: makeProfile({
      key: 'AVION',
      layoutKey: 'KOREAN_AVION',
      layoutLabel: 'Modelo Avion Express (NVD)',
      displayName: 'AVION EXPRESS',
      shortCode: 'NVD',
      tagline: 'ACMI & Line Support Billing',
      primaryHex: '#C8102E',
      secondaryHex: '#1F2937',
      accentHex: '#0F172A',
      tintHex: '#FFF1F2',
      borderHex: '#FECDD3',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'WING_SHIELD',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "AVION"',
    }),
  },
  {
    match: /modern|\bmwm\b/i,
    profile: makeProfile({
      key: 'MODERN',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo Modern Logistics',
      displayName: 'MODERN LOGISTICS',
      shortCode: 'MWM',
      tagline: 'Cargo Line Maintenance',
      primaryHex: '#065F46',
      secondaryHex: '#064E3B',
      accentHex: '#F59E0B',
      tintHex: '#ECFDF5',
      borderHex: '#A7F3D0',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'TAIL_MODERN',
      buildReportTitle: () => 'RELATÓRIO DE COBRANÇA "MODERN"',
    }),
  },
  {
    match: /american|\baal\b/i,
    profile: makeProfile({
      key: 'AMERICAN',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo American Airlines',
      displayName: 'AMERICAN AIRLINES',
      shortCode: 'AAL',
      tagline: 'Line Maintenance Operations',
      primaryHex: '#1D4ED8',
      secondaryHex: '#0F172A',
      accentHex: '#DC2626',
      tintHex: '#EFF6FF',
      borderHex: '#BFDBFE',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'SPEED_STRIPES',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "AMERICAN AIRLINES"',
    }),
  },
  {
    match: /azul|\bazu\b/i,
    profile: makeProfile({
      key: 'AZUL',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo Azul Linhas Aéreas',
      displayName: 'AZUL LINHAS AÉREAS',
      shortCode: 'AZU',
      tagline: 'Manutenção de Linha',
      primaryHex: '#0033A0',
      secondaryHex: '#002060',
      accentHex: '#00A3E0',
      tintHex: '#EFF8FF',
      borderHex: '#BAE6FD',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'WING_CREST',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "AZUL"',
    }),
  },
  {
    match: /delta|\bdal\b/i,
    profile: makeProfile({
      key: 'DELTA',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo Delta Air Lines',
      displayName: 'DELTA AIR LINES',
      shortCode: 'DAL',
      tagline: 'TechOps Line Support',
      primaryHex: '#003366',
      secondaryHex: '#0B1D36',
      accentHex: '#C8102E',
      tintHex: '#F1F5F9',
      borderHex: '#CBD5E1',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'WING_SHIELD',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "DELTA AIR LINES"',
    }),
  },
  {
    match: /united|\bual\b/i,
    profile: makeProfile({
      key: 'UNITED',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo United Airlines',
      displayName: 'UNITED AIRLINES',
      shortCode: 'UAL',
      tagline: 'Line Maintenance Support',
      primaryHex: '#002244',
      secondaryHex: '#001529',
      accentHex: '#0284C7',
      tintHex: '#F0F9FF',
      borderHex: '#BAE6FD',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'GLOBE_GOLD',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "UNITED AIRLINES"',
    }),
  },
  {
    match: /cma|\bcgm\b/i,
    profile: makeProfile({
      key: 'CMA_CGM',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo CMA CGM Air Cargo',
      displayName: 'CMA CGM AIR CARGO',
      shortCode: 'CMA',
      tagline: 'Freighter Line Maintenance',
      primaryHex: '#0E2244',
      secondaryHex: '#09152B',
      accentHex: '#E11D48',
      tintHex: '#F1F5F9',
      borderHex: '#CBD5E1',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'SPEED_STRIPES',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "CMA CGM"',
    }),
  },
  {
    match: /aeromexico|\bamx\b/i,
    profile: makeProfile({
      key: 'AEROMEXICO',
      layoutKey: 'UNIFICADO',
      layoutLabel: 'Modelo Aeromexico',
      displayName: 'AEROMEXICO',
      shortCode: 'AMX',
      tagline: 'Line Maintenance Support',
      primaryHex: '#0B2343',
      secondaryHex: '#07172E',
      accentHex: '#D97706',
      tintHex: '#F8FAFC',
      borderHex: '#CBD5E1',
      textOnPrimaryHex: '#FFFFFF',
      motif: 'WING_CREST',
      buildReportTitle: () => 'RELATÓRIO PARA COBRANÇA "AEROMEXICO"',
    }),
  },
];

export function resolveCompanyBrandProfile(
  companyNameOrFilter: string,
  companyCode?: string
): CompanyBrandProfile {
  const normalized = (companyNameOrFilter || '').trim();
  if (!normalized || normalized.toUpperCase() === 'TODAS') {
    return ALL_OPERATORS_PROFILE;
  }

  const combined = `${normalized} ${companyCode || ''}`.trim();
  for (const item of KNOWN_PROFILES) {
    if (item.match.test(combined)) {
      return item.profile;
    }
  }

  const shortCode =
    (companyCode || '').trim().toUpperCase().slice(0, 4) ||
    normalized
      .replace(/[^a-zA-Z]/g, '')
      .toUpperCase()
      .slice(0, 3) ||
    'CIA';

  return makeProfile({
    key: normalized.toUpperCase(),
    layoutKey: 'UNIFICADO',
    layoutLabel: `Padrão ${normalized}`,
    displayName: normalized.toUpperCase(),
    shortCode,
    tagline: 'Relatório Mensal de Manutenção',
    primaryHex: '#1E3A5F',
    secondaryHex: '#0F172A',
    accentHex: '#0284C7',
    tintHex: '#F1F5F9',
    borderHex: '#CBD5E1',
    textOnPrimaryHex: '#FFFFFF',
    motif: 'WING_CREST',
    buildReportTitle: (baseFilter) => {
      const baseTxt = baseFilter === 'TODAS' ? '' : ` - ${baseFilter.toUpperCase()}`;
      return `RELATÓRIO PARA COBRANÇA${baseTxt} "${normalized.toUpperCase()}"`;
    },
  });
}

let cachedImpactoLogoPromise: Promise<string> | null = null;
const cachedCompanyLogoMap = new Map<string, string>();

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawFallbackImpactoEmblem(ctx: CanvasRenderingContext2D, size: number) {
  ctx.save();
  ctx.fillStyle = '#0F4C81';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.12);
  ctx.lineTo(size * 0.88, size * 0.82);
  ctx.lineTo(size * 0.12, size * 0.82);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.34);
  ctx.lineTo(size * 0.72, size * 0.74);
  ctx.lineTo(size * 0.28, size * 0.74);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(size * 0.44, size * 0.56, size * 0.22, -Math.PI * 0.65, Math.PI * 0.45);
  ctx.stroke();
  ctx.restore();
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Generates a high-resolution PNG data URL (520x132) of IMPACTO MNT's emblem + wordmark
 * on a crisp white card background for seamless embedding in PDF and ExcelJS.
 */
export function getImpactoLogoPngDataUrl(): Promise<string> {
  if (cachedImpactoLogoPromise) return cachedImpactoLogoPromise;

  cachedImpactoLogoPromise = (async () => {
    const width = 540;
    const height = 140;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    // Clean white card with subtle hairline frame
    ctx.fillStyle = '#FFFFFF';
    drawRoundRect(ctx, 2, 2, width - 4, height - 4, 16);
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Left accent stripe
    ctx.fillStyle = IMPACTO_BRAND.primaryHex;
    drawRoundRect(ctx, 14, 18, 8, height - 36, 4);
    ctx.fill();

    // Draw generated IMPACTO MNT emblem image
    try {
      const emblem = await loadHtmlImage(impactoEmblemUrl);
      ctx.drawImage(emblem, 32, 18, 104, 104);
    } catch {
      ctx.save();
      ctx.translate(32, 18);
      drawFallbackImpactoEmblem(ctx, 104);
      ctx.restore();
    }

    // Typography lockup
    ctx.fillStyle = '#0F4C81';
    ctx.font = '800 36px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('IMPACTO MNT', 150, 68);

    ctx.fillStyle = '#0284C7';
    ctx.fillRect(150, 78, 92, 3);

    ctx.fillStyle = '#475569';
    ctx.font = '600 17px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('MANUTENÇÃO AERONÁUTICA', 150, 106);

    return canvas.toDataURL('image/png');
  })();

  return cachedImpactoLogoPromise;
}

/**
 * Generates a high-resolution PNG data URL (540x140) with each client airline's
 * authentic visual crest/motif, colors, IATA/ICAO code and crisp wordmark for PDF & ExcelJS.
 */
export function getCompanyLogoPngDataUrl(profile: CompanyBrandProfile): string {
  const cacheKey = `${profile.key}:${profile.shortCode}:${profile.displayName}`;
  const existing = cachedCompanyLogoMap.get(cacheKey);
  if (existing) return existing;

  const width = 540;
  const height = 140;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Crisp white badge container bordered in company accent
  ctx.fillStyle = '#FFFFFF';
  drawRoundRect(ctx, 2, 2, width - 4, height - 4, 16);
  ctx.fill();
  ctx.strokeStyle = profile.borderHex;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Brand top/right color bar
  ctx.fillStyle = profile.primaryHex;
  drawRoundRect(ctx, 16, 16, 108, 108, 18);
  ctx.fill();

  // Motif inside the left emblem tile
  ctx.save();
  const cx = 70;
  const cy = 70;
  if (profile.motif === 'WING_CREST' || profile.motif === 'TAIL_MODERN') {
    // Sweeping golden/sky wing arc + tail fin
    ctx.fillStyle = profile.accentHex;
    ctx.beginPath();
    ctx.moveTo(28, 92);
    ctx.quadraticCurveTo(68, 86, 110, 34);
    ctx.quadraticCurveTo(82, 80, 42, 104);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(46, 86);
    ctx.lineTo(74, 34);
    ctx.lineTo(94, 34);
    ctx.lineTo(74, 86);
    ctx.closePath();
    ctx.fill();
  } else if (profile.motif === 'GLOBE_GOLD') {
    ctx.strokeStyle = profile.accentHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx, cy, 18, 34, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(36, cy);
    ctx.lineTo(104, cy);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(42, 82);
    ctx.lineTo(98, 52);
    ctx.lineTo(86, 84);
    ctx.closePath();
    ctx.fill();
  } else if (profile.motif === 'SPEED_STRIPES') {
    ctx.fillStyle = profile.accentHex;
    for (let i = 0; i < 3; i++) {
      const yOff = 40 + i * 22;
      ctx.beginPath();
      ctx.moveTo(30, yOff + 10);
      ctx.lineTo(98, yOff - 10);
      ctx.lineTo(108, yOff);
      ctx.lineTo(36, yOff + 20);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 24px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(profile.shortCode, cx, 78);
  } else if (profile.motif === 'ORBIT_RING') {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 38, 18, -0.35, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = profile.accentHex;
    ctx.beginPath();
    ctx.arc(cx + 22, cy - 16, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 22px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(profile.shortCode, cx, 77);
  } else if (profile.motif === 'TAEGEUK') {
    // Stylized sky/crimson aviation swirl
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = profile.accentHex;
    ctx.beginPath();
    ctx.arc(cx, cy, 28, Math.PI, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = profile.primaryHex;
    ctx.beginPath();
    ctx.arc(cx, cy, 28, 0, Math.PI);
    ctx.fill();

    ctx.fillStyle = profile.accentHex;
    ctx.beginPath();
    ctx.arc(cx - 14, cy, 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = profile.primaryHex;
    ctx.beginPath();
    ctx.arc(cx + 14, cy, 14, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // WING_SHIELD / IMPACTO fallback
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(34, 88);
    ctx.lineTo(70, 32);
    ctx.lineTo(106, 88);
    ctx.lineTo(70, 74);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Right typography lockup
  const textX = 142;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Small IATA/ICAO pill-free label line
  ctx.fillStyle = profile.accentHex;
  ctx.font = '700 15px "IBM Plex Mono", monospace';
  ctx.fillText(`OPERADOR · ${profile.shortCode}`, textX, 40);

  // Company Display Name (auto-fit font size)
  const title = profile.displayName;
  let fontSize = title.length > 18 ? 25 : title.length > 13 ? 29 : 33;
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
  while (ctx.measureText(title).width > width - textX - 24 && fontSize > 18) {
    fontSize -= 2;
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
  }
  ctx.fillStyle = profile.primaryHex;
  ctx.fillText(title, textX, 79);

  // Tagline
  ctx.fillStyle = '#475569';
  ctx.font = '600 15px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText(profile.tagline, textX, 110);

  // Right vertical accent strip
  ctx.fillStyle = profile.accentHex;
  drawRoundRect(ctx, width - 18, 22, 6, height - 44, 3);
  ctx.fill();

  const url = canvas.toDataURL('image/png');
  cachedCompanyLogoMap.set(cacheKey, url);
  return url;
}

export function formatMonthUpperPt(monthFilter: string, fallbackLabel?: string): string {
  if (!monthFilter || !/^\d{4}-\d{2}$/.test(monthFilter)) {
    return (fallbackLabel || 'GERAL').toUpperCase();
  }
  const [year, mon] = monthFilter.split('-');
  const months = [
    'JANEIRO',
    'FEVEREIRO',
    'MARÇO',
    'ABRIL',
    'MAIO',
    'JUNHO',
    'JULHO',
    'AGOSTO',
    'SETEMBRO',
    'OUTUBRO',
    'NOVEMBRO',
    'DEZEMBRO',
  ];
  const idx = Math.max(0, Math.min(11, Number(mon) - 1));
  return `${months[idx]} / ${year}`;
}
