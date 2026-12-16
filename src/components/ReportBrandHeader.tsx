import React, { useState } from 'react';
import {
  CompanyBrandProfile,
  IMPACTO_BRAND,
  LogoMotif,
} from '../utils/companyBranding';

interface AirlineVectorEmblemProps {
  profile: CompanyBrandProfile;
  className?: string;
}

export function AirlineVectorEmblem({
  profile,
  className = 'w-11 h-11',
}: AirlineVectorEmblemProps) {
  const renderMotif = (motif: LogoMotif) => {
    switch (motif) {
      case 'WING_CREST':
      case 'TAIL_MODERN':
        return (
          <>
            <path
              d="M7 31C18 29 29 22 37 9C31 23 22 31 11 35Z"
              fill={profile.accentHex}
            />
            <path d="M14 28L24 9H31L23 28Z" fill="#FFFFFF" />
          </>
        );
      case 'GLOBE_GOLD':
        return (
          <>
            <circle
              cx="22"
              cy="22"
              r="12"
              fill="none"
              stroke={profile.accentHex}
              strokeWidth="2.2"
            />
            <ellipse
              cx="22"
              cy="22"
              rx="6.5"
              ry="12"
              fill="none"
              stroke={profile.accentHex}
              strokeWidth="1.8"
            />
            <line
              x1="10"
              y1="22"
              x2="34"
              y2="22"
              stroke={profile.accentHex}
              strokeWidth="1.8"
            />
            <path d="M13 28L31 16L27 28Z" fill="#FFFFFF" />
          </>
        );
      case 'SPEED_STRIPES':
        return (
          <>
            <path d="M8 16L33 10L36 13L10 19Z" fill={profile.accentHex} />
            <path d="M8 23L33 17L36 20L10 26Z" fill={profile.accentHex} />
            <path d="M8 30L33 24L36 27L10 33Z" fill={profile.accentHex} />
            <text
              x="22"
              y="26"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="800"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {profile.shortCode}
            </text>
          </>
        );
      case 'ORBIT_RING':
        return (
          <>
            <ellipse
              cx="22"
              cy="22"
              rx="14"
              ry="6.5"
              transform="rotate(-20 22 22)"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.2"
            />
            <circle cx="31" cy="14" r="3.5" fill={profile.accentHex} />
            <text
              x="22"
              y="25"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="10"
              fontWeight="800"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {profile.shortCode}
            </text>
          </>
        );
      case 'TAEGEUK':
        return (
          <>
            <circle cx="22" cy="22" r="12.5" fill="#FFFFFF" />
            <path d="M11.5 22A10.5 10.5 0 0 1 32.5 22Z" fill={profile.accentHex} />
            <path d="M11.5 22A10.5 10.5 0 0 0 32.5 22Z" fill={profile.primaryHex} />
            <circle cx="16.75" cy="22" r="5.25" fill={profile.accentHex} />
            <circle cx="27.25" cy="22" r="5.25" fill={profile.primaryHex} />
          </>
        );
      case 'WING_SHIELD':
      case 'IMPACTO':
      default:
        return (
          <path d="M11 30L22 10L33 30L22 25Z" fill="#FFFFFF" />
        );
    }
  };

  return (
    <svg
      viewBox="0 0 44 44"
      className={className}
      role="img"
      aria-label={`Logo ${profile.displayName}`}
    >
      <rect
        x="1"
        y="1"
        width="42"
        height="42"
        rx="10"
        fill={profile.primaryHex}
      />
      {renderMotif(profile.motif)}
    </svg>
  );
}

interface ReportBrandHeaderProps {
  profile: CompanyBrandProfile;
  reportTitle: string;
  monthLabel: string;
  baseLabel: string;
  metrics: Array<{ label: string; value: string; highlight?: boolean }>;
  activeLayoutLabel: string;
}

export function ReportBrandHeader({
  profile,
  reportTitle,
  monthLabel,
  baseLabel,
  metrics,
  activeLayoutLabel,
}: ReportBrandHeaderProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className="rounded-xl border overflow-hidden bg-white"
      style={{ borderColor: profile.borderHex }}
    >
      {/* Top corporate color bar */}
      <div
        className="h-2 w-full flex"
        style={{ backgroundColor: profile.primaryHex }}
      >
        <div
          className="h-full w-1/4"
          style={{ backgroundColor: profile.accentHex }}
        />
      </div>

      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        {/* Left: IMPACTO MNT Brand Lockup */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-12 h-12 rounded-xl border border-slate-200 bg-white flex items-center justify-center p-1 shrink-0 overflow-hidden">
            {!imgFailed ? (
              <img
                src={IMPACTO_BRAND.emblemUrl}
                alt="Logo IMPACTO MNT"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <svg viewBox="0 0 44 44" className="w-9 h-9" aria-hidden="true">
                <path d="M22 6L38 36H6Z" fill="#0F4C81" />
                <path d="M22 15L31 33H13Z" fill="#FFFFFF" />
              </svg>
            )}
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-tight text-[#0F4C81]">
              {IMPACTO_BRAND.name}
            </div>
            <div className="text-[11px] font-medium text-slate-500">
              {IMPACTO_BRAND.subtitle}
            </div>
            <div className="text-[11px] font-mono text-slate-600 mt-0.5">
              Base: <strong className="text-slate-900">{baseLabel}</strong> · Ref:{' '}
              <strong className="text-slate-900">{monthLabel}</strong>
            </div>
          </div>
        </div>

        {/* Center: Official Spreadsheet Title & Active Template Indicator */}
        <div className="lg:text-center space-y-1 min-w-0">
          <div
            className="text-sm sm:text-base font-extrabold tracking-tight uppercase break-words"
            style={{ color: profile.primaryHex }}
          >
            {reportTitle}
          </div>
          <div className="flex flex-wrap items-center lg:justify-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
            <span className="font-semibold" style={{ color: profile.secondaryHex }}>
              {activeLayoutLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>Padrão visual e colunas alinhados à planilha oficial</span>
          </div>
        </div>

        {/* Right: Client Airline Identity Lockup */}
        <div
          className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl border shrink-0"
          style={{
            backgroundColor: profile.tintHex,
            borderColor: profile.borderHex,
          }}
        >
          <AirlineVectorEmblem profile={profile} className="w-11 h-11 shrink-0" />
          <div className="min-w-0">
            <div
              className="text-[10px] font-mono font-bold uppercase tracking-wider"
              style={{ color: profile.accentHex }}
            >
              Operador · {profile.shortCode}
            </div>
            <div
              className="text-sm font-extrabold truncate max-w-[200px]"
              style={{ color: profile.primaryHex }}
            >
              {profile.displayName}
            </div>
            <div className="text-[11px] text-slate-600 truncate max-w-[200px]">
              {profile.tagline}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom KPI Strip matching Excel header summary cells */}
      <div
        className="px-4 sm:px-5 py-2.5 border-t grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs"
        style={{
          backgroundColor: profile.tintHex,
          borderColor: profile.borderHex,
        }}
      >
        {metrics.map((m) => (
          <div
            key={m.label}
            className="bg-white/90 border rounded-lg px-3 py-1.5"
            style={{ borderColor: profile.borderHex }}
          >
            <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
              {m.label}
            </div>
            <div
              className="font-mono font-bold tabular-nums text-sm mt-0.5"
              style={{ color: m.highlight ? profile.primaryHex : '#0F172A' }}
            >
              {m.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
