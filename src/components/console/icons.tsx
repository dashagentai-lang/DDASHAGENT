export type IconName =
  | "overview"
  | "agents"
  | "mandates"
  | "approvals"
  | "audit"
  | "kill"
  | "playground"
  | "shield"
  | "shieldCheck"
  | "building"
  | "chevronDown"
  | "chevronRight"
  | "check"
  | "checkCircle"
  | "arrowRight"
  | "trendUp"
  | "clock"
  | "alert"
  | "pause"
  | "lock"
  | "copy"
  | "refresh"
  | "plus"
  | "x"
  | "download"
  | "play"
  | "key"
  | "edit"
  | "trash"
  | "send"
  | "info";

export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      className="brand__mark"
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ag-brand-gradient"
          x1="6"
          y1="3"
          x2="38"
          y2="41"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#4F46E5" />
          <stop offset="1" stopColor="#312E81" />
        </linearGradient>
      </defs>
      <path
        d="M22 2.8 39 12.4v19.2L22 41.2 5 31.6V12.4L22 2.8Z"
        fill="url(#ag-brand-gradient)"
      />
      <path
        d="M22 2.8 39 12.4v19.2L22 41.2 5 31.6V12.4L22 2.8Z"
        stroke="#C7D2FE"
        strokeOpacity="0.45"
        strokeWidth="1"
      />
      <path
        d="M22 10.5 31.2 14.3v6.3c0 5.5-3.5 9.8-9.2 11.8-5.7-2-9.2-6.3-9.2-11.8v-6.3L22 10.5Z"
        fill="#FFFFFF"
        fillOpacity="0.15"
        stroke="#FFFFFF"
        strokeOpacity="0.9"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="m17.8 21.7 3 3 5.6-6.2"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Icon({
  name,
  size = 18,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  let content;

  switch (name) {
    case "overview":
      content = (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      );
      break;
    case "agents":
      content = (
        <>
          <rect x="4" y="8" width="16" height="11" rx="2.5" />
          <path d="M12 4.6V8" />
          <circle cx="12" cy="3.4" r="1" />
          <circle cx="9" cy="12.6" r="0.85" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12.6" r="0.85" fill="currentColor" stroke="none" />
          <path d="M9.4 15.8h5.2" />
        </>
      );
      break;
    case "mandates":
      content = (
        <>
          <path d="M7 3h8l3.5 3.5V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
          <path d="M15 3v3.5h3.5" />
          <path d="m9 14.5 2.1 2.1 4-4.4" />
        </>
      );
      break;
    case "approvals":
      content = (
        <>
          <circle cx="9" cy="7.2" r="3.2" />
          <path d="M3 20v-1.4a4.2 4.2 0 0 1 4.2-4.2h3.6" />
          <path d="m15.5 14.6 2.1 2.1 3.9-4.3" />
        </>
      );
      break;
    case "audit":
      content = (
        <>
          <rect x="5.5" y="3" width="13.5" height="18" rx="2" />
          <path d="M9.5 3v18" />
          <path d="M12.5 8h3.5M12.5 12h3.5" />
          <path d="M3 7h2.5M3 12h2.5M3 17h2.5" />
        </>
      );
      break;
    case "kill":
      content = (
        <>
          <path d="M12 2.8v8.7" />
          <path d="M18.1 6.2a8.3 8.3 0 1 1-12.2 0" />
        </>
      );
      break;
    case "playground":
      content = (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="m7 9.5 3 2.5-3 2.5" />
          <path d="M12.5 15h4" />
        </>
      );
      break;
    case "shield":
      content = <path d="M12 3 19 6v5.4c0 4.5-2.8 8.2-7 9.7-4.2-1.5-7-5.2-7-9.7V6l7-3Z" />;
      break;
    case "shieldCheck":
      content = (
        <>
          <path d="M12 3 19 6v5.4c0 4.5-2.8 8.2-7 9.7-4.2-1.5-7-5.2-7-9.7V6l7-3Z" />
          <path d="m9 11.9 2.1 2.1 4.1-4.5" />
        </>
      );
      break;
    case "building":
      content = (
        <>
          <path d="M3.5 21h17" />
          <path d="M5.5 21V8.2L12 4l6.5 4.2V21" />
          <path d="M9.5 21v-5h5v5" />
          <path d="M9.5 11.2h.01M12 11.2h.01M14.5 11.2h.01" />
        </>
      );
      break;
    case "chevronDown":
      content = <path d="m6 9 6 6 6-6" />;
      break;
    case "chevronRight":
      content = <path d="m9 6 6 6-6 6" />;
      break;
    case "check":
      content = <path d="m5 12.5 4.3 4.3L19 7.2" />;
      break;
    case "checkCircle":
      content = (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m8.2 12.3 2.5 2.5 5.1-5.4" />
        </>
      );
      break;
    case "arrowRight":
      content = (
        <>
          <path d="M4 12h15" />
          <path d="m13 6 6 6-6 6" />
        </>
      );
      break;
    case "trendUp":
      content = (
        <>
          <path d="m3 17 6-6 4 4 7-8" />
          <path d="M14 7h6v6" />
        </>
      );
      break;
    case "clock":
      content = (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.2 2" />
        </>
      );
      break;
    case "alert":
      content = (
        <>
          <path d="M12 3.6 21.3 19.8H2.7L12 3.6Z" />
          <path d="M12 9.3v4.2" />
          <path d="M12 16.6h.01" />
        </>
      );
      break;
    case "pause":
      content = (
        <>
          <rect x="6" y="4.5" width="4" height="15" rx="1.2" />
          <rect x="14" y="4.5" width="4" height="15" rx="1.2" />
        </>
      );
      break;
    case "lock":
      content = (
        <>
          <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
          <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
        </>
      );
      break;
    case "copy":
      content = (
        <>
          <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
          <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
        </>
      );
      break;
    case "refresh":
      content = (
        <>
          <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" />
          <path d="M4 4v4h4" />
          <path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" />
          <path d="M20 20v-4h-4" />
        </>
      );
      break;
    case "plus":
      content = (
        <>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </>
      );
      break;
    case "x":
      content = (
        <>
          <path d="m6 6 12 12" />
          <path d="m18 6-12 12" />
        </>
      );
      break;
    case "download":
      content = (
        <>
          <path d="M12 4v11" />
          <path d="m7.5 11 4.5 4.5 4.5-4.5" />
          <path d="M4 20h16" />
        </>
      );
      break;
    case "play":
      content = <path d="m7 4.8 12 7.2-12 7.2V4.8Z" />;
      break;
    case "key":
      content = (
        <>
          <circle cx="8" cy="15" r="3.8" />
          <path d="m10.8 12.2 8.2-8.2" />
          <path d="m15.5 7.5 2.5 2.5" />
          <path d="m13 10 2 2" />
        </>
      );
      break;
    case "edit":
      content = (
        <>
          <path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20Z" />
          <path d="m12.8 7 4.2 4.2" />
        </>
      );
      break;
    case "trash":
      content = (
        <>
          <path d="M4 7h16" />
          <path d="M9 7V4.5h6V7" />
          <path d="M6.5 7 7.5 20h9L17.5 7" />
          <path d="M10 11v5M14 11v5" />
        </>
      );
      break;
    case "send":
      content = (
        <>
          <path d="M21 3 3 10.5l6.5 2.2L18 5.5l-4.7 9.8 2.2 5.2L21 3Z" />
        </>
      );
      break;
    case "info":
      content = (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <path d="M12 7.7h.01" />
        </>
      );
      break;
  }

  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {content}
    </svg>
  );
}
