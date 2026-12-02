/* Iconos del portal de comercios. Decorativos por defecto (aria-hidden); el texto visible los nombra. */
import type { SVGProps } from "react";

const base: SVGProps<SVGSVGElement> = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false };

export const ScanIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M7 12h10" /></svg>;
export const KeyboardIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" /></svg>;
export const CheckIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
export const CloseIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const AlertIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M12 4 3 20h18L12 4Z" /><path d="M12 10v4M12 17.5h.01" /></svg>;
export const ClockIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const ListIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>;
export const UserIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><circle cx="12" cy="8" r="4" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg>;
export const StoreIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M4 10v9h16v-9M3 6l1.5-2h15L21 6v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V6ZM10 19v-5h4v5" /></svg>;
export const EyeIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></svg>;
export const EyeOffIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M3 3l18 18M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.3 7.4A16.500 16.500 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-1M9.900 9.900a3 3 0 0 0 4.200 4.200" /></svg>;
export const WifiOffIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M3 3l18 18M8.5 8.800A11 11 0 0 0 3 12M12 6a15 15 0 0 1 9 3M5.500 15.500a9 9 0 0 1 5-2.300M16 14a7 7 0 0 1 3 2M12 19h.01" /></svg>;
export const SwitchCameraIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M4 8h3l2-2h6l2 2h3v11H4V8Z" /><path d="M9.5 13a2.700 2.700 0 0 1 4.600-1.400M14.500 13a2.700 2.700 0 0 1-4.600 1.400M13.500 10.500v1.400h-1.400M10.500 15.500v-1.400h1.400" /></svg>;
export const LogoutIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M15 8l4 4-4 4M19 12H9" /></svg>;
export const SpinnerIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><path d="M12 3a9 9 0 1 0 9 9" /></svg>;
/** Estrella de la campaña: único guiño navideño del portal. */
export const StarIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} fill="currentColor" stroke="none" {...props}><path d="M12 2.500c.6 4.700 2.300 6.400 7 7-4.700.6-6.400 2.300-7 7-.6-4.700-2.300-6.400-7-7 4.700-.6 6.400-2.300 7-7Z" /><path d="M18.500 15.500c.25 1.900.95 2.600 2.850 2.850-1.900.25-2.600.95-2.850 2.850-.25-1.900-.95-2.600-2.850-2.850 1.900-.25 2.600-.95 2.850-2.850Z" /></svg>;
export const GiftIcon = (props: SVGProps<SVGSVGElement>) => <svg {...base} {...props}><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12M12 8S10.5 4 8 4.500 7 8 12 8ZM12 8s1.500-4 4-3.500S17 8 12 8Z" /></svg>;
