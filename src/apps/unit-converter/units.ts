export type System = "us" | "imp";

// A unit's size in the category's base unit. Volume units that differ between
// the US and Imperial systems give one factor per system.
export interface Unit {
  id: string;
  label: string;
  f: number | Record<System, number>;
}

export interface Category {
  id: string;
  name: string;
  units: Unit[];
  defaults: [string, string];
  // Temperature has offsets, so it converts through Kelvin with functions instead of factors.
  temperature?: Record<string, { toBase: (v: number) => number; fromBase: (b: number) => number }>;
}

const US_GAL = 3.785411784; // liters
const IMP_GAL = 4.54609;

export const CATEGORIES: Category[] = [
  {
    id: "length", name: "Length", defaults: ["in", "ft"],
    units: [
      { id: "mm", label: "millimeter (mm)", f: 0.001 },
      { id: "cm", label: "centimeter (cm)", f: 0.01 },
      { id: "m", label: "meter (m)", f: 1 },
      { id: "km", label: "kilometer (km)", f: 1000 },
      { id: "in", label: "inch (in)", f: 0.0254 },
      { id: "ft", label: "foot (ft)", f: 0.3048 },
      { id: "yd", label: "yard (yd)", f: 0.9144 },
      { id: "mi", label: "mile (mi)", f: 1609.344 },
    ],
  },
  {
    id: "mass", name: "Mass", defaults: ["lb", "kg"],
    units: [
      { id: "mg", label: "milligram (mg)", f: 0.000001 },
      { id: "g", label: "gram (g)", f: 0.001 },
      { id: "kg", label: "kilogram (kg)", f: 1 },
      { id: "oz", label: "ounce (oz)", f: 0.028349523125 },
      { id: "lb", label: "pound (lb)", f: 0.45359237 },
      { id: "st", label: "stone (st)", f: 6.35029318 },
    ],
  },
  {
    id: "temperature", name: "Temperature", defaults: ["c", "f"],
    units: [
      { id: "c", label: "Celsius (°C)", f: 1 },
      { id: "f", label: "Fahrenheit (°F)", f: 1 },
      { id: "k", label: "Kelvin (K)", f: 1 },
    ],
    temperature: {
      c: { toBase: (v) => v + 273.15, fromBase: (b) => b - 273.15 },
      f: { toBase: (v) => ((v - 32) * 5) / 9 + 273.15, fromBase: (b) => ((b - 273.15) * 9) / 5 + 32 },
      k: { toBase: (v) => v, fromBase: (b) => b },
    },
  },
  {
    id: "volume", name: "Volume", defaults: ["gal", "l"],
    units: [
      { id: "ml", label: "milliliter (mL)", f: 0.001 },
      { id: "l", label: "liter (L)", f: 1 },
      { id: "tsp", label: "teaspoon (tsp)", f: { us: US_GAL / 768, imp: IMP_GAL / 768 } },
      { id: "tbsp", label: "tablespoon (tbsp)", f: { us: US_GAL / 256, imp: IMP_GAL / 256 } },
      { id: "floz", label: "fluid ounce (fl oz)", f: { us: US_GAL / 128, imp: IMP_GAL / 160 } },
      { id: "cup", label: "cup", f: { us: US_GAL / 16, imp: IMP_GAL / 16 } },
      { id: "pt", label: "pint (pt)", f: { us: US_GAL / 8, imp: IMP_GAL / 8 } },
      { id: "qt", label: "quart (qt)", f: { us: US_GAL / 4, imp: IMP_GAL / 4 } },
      { id: "gal", label: "gallon (gal)", f: { us: US_GAL, imp: IMP_GAL } },
    ],
  },
  {
    id: "speed", name: "Speed", defaults: ["mph", "kmh"],
    units: [
      { id: "ms", label: "meter/second (m/s)", f: 1 },
      { id: "kmh", label: "kilometer/hour (km/h)", f: 1 / 3.6 },
      { id: "mph", label: "mile/hour (mph)", f: 0.44704 },
      { id: "kn", label: "knot (kn)", f: 1852 / 3600 },
    ],
  },
  {
    id: "time", name: "Time", defaults: ["h", "min"],
    units: [
      { id: "s", label: "second (s)", f: 1 },
      { id: "min", label: "minute (min)", f: 60 },
      { id: "h", label: "hour (h)", f: 3600 },
      { id: "day", label: "day", f: 86400 },
      { id: "week", label: "week", f: 604800 },
    ],
  },
  {
    id: "area", name: "Area", defaults: ["ft2", "m2"],
    units: [
      { id: "m2", label: "square meter (m²)", f: 1 },
      { id: "km2", label: "square kilometer (km²)", f: 1e6 },
      { id: "ft2", label: "square foot (ft²)", f: 0.09290304 },
      { id: "acre", label: "acre", f: 4046.8564224 },
      { id: "ha", label: "hectare (ha)", f: 10000 },
    ],
  },
];

// Labels only. There are no exchange rates.
export const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"];
