// Stations are colored by what matters for the chosen trip end: bikes for
// pickup, open docks for return, using the calibrated +30 min forecast. Kept
// apart from Map.tsx so wording modules can share it without loading Leaflet.
export const RISK_HORIZON = 30;
export const RISK_THRESHOLD = 0.8;
