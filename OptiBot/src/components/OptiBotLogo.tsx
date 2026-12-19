import React from "react";

interface OptiBotLogoProps {
  className?: string;
}

export const OptiBotLogo: React.FC<OptiBotLogoProps> = ({ className = "w-7 h-7" }) => {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="4" width="28" height="20" rx="4" fill="#15803D" />
      <rect x="5" y="7" width="22" height="14" rx="2" fill="#FFFFFF" />
      <rect x="8.5" y="10.5" width="7" height="7" rx="1.25" fill="#15803D" />
      <rect x="17.5" y="10.5" width="6" height="2.75" rx="1" fill="#94A3B8" />
      <rect x="17.5" y="14.75" width="6" height="2.75" rx="1" fill="#CBD5E1" />
      <path d="M12 24H20L21.5 28H10.5L12 24Z" fill="#0F172A" />
    </svg>
  );
};
