interface AppBrandIconProps {
  slug: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'h-6 w-6 rounded-lg',
  md: 'h-10 w-10 rounded-xl',
  lg: 'h-11 w-11 rounded-2xl',
};

const SVG_SIZES = {
  sm: 'h-3.5 w-3.5',
  md: 'h-5.5 w-5.5',
  lg: 'h-6 w-6',
};

const FALLBACK_GRADIENTS = [
  'from-blue-500 to-indigo-600',
  'from-teal-500 to-emerald-600',
  'from-violet-500 to-purple-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-pink-600',
  'from-cyan-500 to-sky-600',
];

function getFallbackGradient(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_GRADIENTS[hash % FALLBACK_GRADIENTS.length];
}

function getInitials(slug: string, name?: string): string {
  const source = (name || slug).trim();
  const parts = source.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function AppBrandIcon({ slug, name, size = 'md' }: AppBrandIconProps) {
  const key = slug.toLowerCase().trim();
  const boxCls = SIZE_CLASSES[size];
  const svgCls = SVG_SIZES[size];
  const baseTile = `flex shrink-0 items-center justify-center border border-slate-900/10 shadow-sm dark:border-white/12 ${boxCls}`;

  switch (key) {
    case 'gmail':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#4285F4" d="M3 7.5V17a2 2 0 0 0 2 2h2V11.2L3 8.1z" />
            <path fill="#34A853" d="M21 7.5V17a2 2 0 0 1-2 2h-2V11.2l4-3.1z" />
            <path fill="#FBBC04" d="M17 6.3V11.2l4-3.1V6.8a1.8 1.8 0 0 0-2.9-1.4z" />
            <path fill="#EA4335" d="M7 11.2V6.3l5 3.8 5-3.8v4.9l-5 3.9z" />
            <path fill="#C5221F" d="M3 6.8v1.3l4 3.1V6.3L5.9 5.4A1.8 1.8 0 0 0 3 6.8z" />
          </svg>
        </div>
      );

    case 'googlecalendar':
    case 'google_calendar':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <rect x="4" y="4" width="16" height="16" rx="2.5" fill="#fff" stroke="#4285F4" strokeWidth="2.2" />
            <path fill="#4285F4" d="M4 6.5A2.5 2.5 0 0 1 6.5 4H17a3 3 0 0 1 3 3v1H4z" />
            <path fill="#EA4335" d="M16 17h3a1 1 0 0 0 1-1v-2h-4z" />
            <path fill="#FBBC04" d="M16 14h4v-4h-4z" />
            <path fill="#34A853" d="M8 17h8v3H8z" opacity="0" />
            <text
              x="12"
              y="15.8"
              textAnchor="middle"
              fontSize="8.5"
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
              fill="#1967D2"
            >
              31
            </text>
          </svg>
        </div>
      );

    case 'googledocs':
    case 'google_docs':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#4285F4" d="M6 2.5h8l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1.5-1.5z" />
            <path fill="#A1C2FA" d="M14 2.5l5 5h-4a1 1 0 0 1-1-1z" />
            <rect x="8" y="11" width="8" height="1.4" rx="0.7" fill="#fff" />
            <rect x="8" y="14" width="8" height="1.4" rx="0.7" fill="#fff" />
            <rect x="8" y="17" width="5.2" height="1.4" rx="0.7" fill="#fff" />
          </svg>
        </div>
      );

    case 'googledrive':
    case 'google_drive':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#00AC47" d="M8.8 3.5L2.5 14.5l3.1 5.4 6.3-11z" />
            <path fill="#0066DA" d="M5.6 19.9h12.8l3.1-5.4H8.7z" />
            <path fill="#FFBA00" d="M15.2 3.5H8.8l6.3 11h6.4z" />
            <path fill="#EA4335" d="M18.4 19.9l3.1-5.4-3.1-5.4-3.1 5.4z" opacity="0.92" />
          </svg>
        </div>
      );

    case 'googlesheets':
    case 'google_sheets':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#0F9D58" d="M6.5 2.5H14l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1.5-1.5z" />
            <path fill="#87CEAC" d="M14 2.5l5 5h-4a1 1 0 0 1-1-1z" />
            <rect x="8" y="10.8" width="8" height="7" rx="0.8" fill="none" stroke="#fff" strokeWidth="1.3" />
            <line x1="8" y1="14.3" x2="16" y2="14.3" stroke="#fff" strokeWidth="1.2" />
            <line x1="12" y1="10.8" x2="12" y2="17.8" stroke="#fff" strokeWidth="1.2" />
          </svg>
        </div>
      );

    case 'googlebigquery':
    case 'google_bigquery':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <circle cx="10.8" cy="10.8" r="6.8" fill="none" stroke="#4285F4" strokeWidth="2.4" />
            <line x1="15.8" y1="15.8" x2="20.4" y2="20.4" stroke="#669DF6" strokeWidth="2.6" strokeLinecap="round" />
            <rect x="7.6" y="11" width="1.6" height="3.2" rx="0.4" fill="#AECBFA" />
            <rect x="10.1" y="8.4" width="1.6" height="5.8" rx="0.4" fill="#4285F4" />
            <rect x="12.6" y="10" width="1.6" height="4.2" rx="0.4" fill="#AECBFA" />
          </svg>
        </div>
      );

    case 'google_search_console':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="#E8F0FE" stroke="#4285F4" strokeWidth="1.6" />
            <path fill="#4285F4" d="M3 7a2.5 2.5 0 0 1 2.5-2.5h13A2.5 2.5 0 0 1 21 7v1.5H3z" />
            <rect x="6.5" y="13" width="2.4" height="4" rx="0.5" fill="#34A853" />
            <rect x="10.8" y="10.8" width="2.4" height="6.2" rx="0.5" fill="#FBBC04" />
            <rect x="15.1" y="12" width="2.4" height="5" rx="0.5" fill="#EA4335" />
          </svg>
        </div>
      );

    case 'google_stitch':
    case 'stitch':
      return (
        <div className={`${baseTile} bg-gradient-to-br from-blue-600 to-indigo-700`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls} fill="none">
            <path d="M5 12l4.5-4.5L14 12l-4.5 4.5L5 12z" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            <path d="M10 12l4.5-4.5L19 12l-4.5 4.5L10 12z" stroke="#93C5FD" strokeWidth="2" strokeLinejoin="round" />
          </svg>
        </div>
      );

    case 'github':
      return (
        <div className={`${baseTile} bg-[#181717] dark:bg-white`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={`${svgCls} fill-white dark:fill-[#181717]`}>
            <path d="M12 2.2a9.8 9.8 0 0 0-3.1 19.1c.5.1.7-.2.7-.5v-1.8c-2.7.6-3.3-1.2-3.3-1.2-.4-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.2-4.5-1.1-4.5-4.9 0-1.1.4-2 1-2.7-.1-.2-.4-1.2.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 4.9 0c1.9-1.3 2.7-1 2.7-1 .5 1.4.2 2.4.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.3 4.7-4.5 4.9.4.3.7.9.7 1.8v2.7c0 .3.2.6.7.5A9.8 9.8 0 0 0 12 2.2z" />
          </svg>
        </div>
      );

    case 'notion':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path
              className="fill-[#191919] dark:fill-white"
              d="M5.4 4.2L16.7 3.3c1-.1 1.3.1 2 .6l2 1.4c.3.2.4.4.4.7v12.8c0 .9-.3 1.4-1.4 1.5L7.6 21c-.8.1-1.2-.1-1.6-.6l-2.3-3c-.4-.5-.5-.9-.5-1.5V5.7c0-.8.4-1.4 1.3-1.5zM7 6.8l1.6 1.3v10.2l11.2-.7V7.4L18.2 6zM9.8 9.4h2.1l3.6 5.6V9.3h1.8v8.4h-1.9l-3.8-5.9v6H9.8z"
            />
          </svg>
        </div>
      );

    case 'linkedin':
      return (
        <div className={`${baseTile} bg-[#0A66C2]`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls} fill="#fff">
            <path d="M6.9 8.6A1.6 1.6 0 1 0 6.9 5.4a1.6 1.6 0 0 0 0 3.2zM5.5 10h2.8v8.5H5.5zm4.6 0h2.7v1.2h.1a3 3 0 0 1 2.7-1.5c2.8 0 3.4 1.8 3.4 4.2v4.6h-2.8v-4.1c0-1 0-2.2-1.4-2.2s-1.6 1-1.6 2.1v4.2h-3z" />
          </svg>
        </div>
      );

    case 'youtube':
      return (
        <div className={`${baseTile} bg-[#FF0000]`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#fff" d="M9.8 8.3v7.4l6.2-3.7z" />
          </svg>
        </div>
      );

    case 'elevenlabs':
      return (
        <div className={`${baseTile} bg-slate-950 dark:bg-white`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={`${svgCls} fill-white dark:fill-slate-950`}>
            <rect x="7.5" y="5" width="3.2" height="14" rx="0.5" />
            <rect x="13.3" y="5" width="3.2" height="14" rx="0.5" />
          </svg>
        </div>
      );

    case 'retellai':
      return (
        <div className={`${baseTile} bg-gradient-to-br from-emerald-600 to-teal-800`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls} fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
            <line x1="6" y1="10" x2="6" y2="14" />
            <line x1="10" y1="6.5" x2="10" y2="17.5" />
            <line x1="14" y1="8.5" x2="14" y2="15.5" />
            <line x1="18" y1="10.5" x2="18" y2="13.5" />
          </svg>
        </div>
      );

    case 'slack':
      return (
        <div className={`${baseTile} bg-white dark:bg-slate-900`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#E01E5A" d="M6.2 14.3a1.9 1.9 0 1 1-1.9-1.9h1.9zm.9 0a1.9 1.9 0 0 1 3.8 0v4.8a1.9 1.9 0 1 1-3.8 0z" />
            <path fill="#36C5F0" d="M9 6.2a1.9 1.9 0 1 1 1.9-1.9v1.9zm0 .9a1.9 1.9 0 0 1 0 3.8H4.3a1.9 1.9 0 1 1 0-3.8z" />
            <path fill="#2EB67D" d="M17.8 9.7a1.9 1.9 0 1 1 1.9 1.9h-1.9zm-.9 0a1.9 1.9 0 0 1-3.8 0V4.9a1.9 1.9 0 1 1 3.8 0z" />
            <path fill="#ECB22E" d="M15 17.8a1.9 1.9 0 1 1-1.9 1.9v-1.9zm0-.9a1.9 1.9 0 0 1 0-3.8h4.7a1.9 1.9 0 1 1 0 3.8z" />
          </svg>
        </div>
      );

    case 'linear':
      return (
        <div className={`${baseTile} bg-[#5E6AD2]`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls} fill="#fff">
            <path d="M4.2 13.7l6.1 6.1a8.5 8.5 0 0 1-6.1-6.1zm-.2-2.6l8.9 8.9c.5-.1 1-.2 1.5-.4L4.4 9.6c-.2.5-.3 1-.4 1.5zm1.3-3.5l11.1 11.1c.4-.2.8-.5 1.2-.8L6.1 6.4c-.3.4-.6.8-.8 1.2zm2.6-2.5l11 11a8.5 8.5 0 0 0-11-11z" />
          </svg>
        </div>
      );

    case 'figma':
      return (
        <div className={`${baseTile} bg-[#1E1E1E]`} aria-hidden="true">
          <svg viewBox="0 0 24 24" className={svgCls}>
            <path fill="#F24E1E" d="M8.5 3.5h3.5v5.6H8.5a2.8 2.8 0 0 1 0-5.6z" />
            <path fill="#FF7262" d="M12 3.5h3.5a2.8 2.8 0 0 1 0 5.6H12z" />
            <path fill="#A259FF" d="M8.5 9.1H12v5.6H8.5a2.8 2.8 0 0 1 0-5.6z" />
            <circle cx="14.8" cy="11.9" r="2.8" fill="#1ABCFE" />
            <path fill="#0ACF83" d="M8.5 14.7H12v2.8a2.8 2.8 0 1 1-3.5-2.8z" />
          </svg>
        </div>
      );

    default:
      return (
        <div
          className={`${baseTile} bg-gradient-to-br ${getFallbackGradient(key)} text-xs font-bold text-white`}
          aria-hidden="true"
        >
          {getInitials(slug, name)}
        </div>
      );
  }
}
