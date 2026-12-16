import type { ReactNode } from 'react';

const Icon = ({ size = 20, children }: { size?: number; children: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">{children}</svg>
);
export const PauseIcon = () => <Icon><path d="M5 3h3.4v14H5zM11.6 3H15v14h-3.4z" fill="currentColor" stroke="none" /></Icon>;
export const PlayIcon = () => <Icon><path d="M5 3l12 7-12 7z" fill="currentColor" stroke="none" /></Icon>;
export const SwapIcon = () => <Icon><path d="M3 7h13M12 3l4 4-4 4M17 13H4M8 9l-4 4 4 4" /></Icon>;
export const OptionsIcon = () => <Icon><path d="M10 2.5l7.5 4-7.5 4-7.5-4zM2.5 10.5l7.5 4 7.5-4M2.5 14l7.5 4 7.5-4" /></Icon>;
export const CloseIcon = () => <Icon><path d="M4 4l12 12M16 4L4 16" /></Icon>;
