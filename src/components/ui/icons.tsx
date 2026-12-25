import type { SVGProps } from "react";

/** Line icons on a 24px grid, drawn with currentColor. Decorative by default. */
function Icon({
  size = 20,
  children,
  ...rest
}: SVGProps<SVGSVGElement> & { size?: number | undefined }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

type P = { size?: number | undefined };

export const PlusIcon = ({ size }: P) => (
  <Icon size={size} strokeWidth={2.2}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const CheckIcon = ({ size }: P) => (
  <Icon size={size} strokeWidth={2.4}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const TrashIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </Icon>
);

export const PencilIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />
    <path d="m13.5 6.5 4 4" />
  </Icon>
);

export const CartIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.4-1.1L21 8H6.2" />
    <circle cx="9.5" cy="19.5" r="1.2" />
    <circle cx="17" cy="19.5" r="1.2" />
  </Icon>
);

export const BoltIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
  </Icon>
);

export const CupIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Z" />
    <path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16" />
    <path d="M8 3.5c0 1.2 1 1.3 1 2.5M12 3.5c0 1.2 1 1.3 1 2.5" />
  </Icon>
);

export const WifiIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a4.8 4.8 0 0 1 6.4 0" />
    <circle cx="12" cy="19.2" r="0.6" fill="currentColor" />
  </Icon>
);

/** Waiting: a change not yet sent. */
export const ClockIcon = ({ size }: P) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

/** No connection. */
export const OfflineIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M5.5 12.5a9.5 9.5 0 0 1 4.2-2.3M14.6 10.3a9.5 9.5 0 0 1 3.9 2.2M2.5 9a14 14 0 0 1 4-2.6M11 5.1a14 14 0 0 1 10.5 3.9M8.8 16a4.8 4.8 0 0 1 6.4 0" />
    <circle cx="12" cy="19.2" r="0.6" fill="currentColor" />
    <path d="m3.5 3.5 17 17" />
  </Icon>
);
