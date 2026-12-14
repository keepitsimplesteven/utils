import { convert, format, parseAmount, pricePer } from "../src/apps/unit-converter/logic.ts";

const ok = (c: unknown, m: string) => { if (!c) { console.error("FAIL", m); process.exitCode = 1; } else console.log("ok", m); };
const near = (a: number | null, b: number, tol = 1e-4) => a !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

ok(format(convert("length", "in", "ft", 12)) === "1", "12 in -> 1 ft");
ok(format(convert("temperature", "c", "f", 0)) === "32", "0 C -> 32 F");
ok(format(convert("temperature", "f", "c", 212)) === "100", "212 F -> 100 C");
ok(format(convert("temperature", "k", "c", 0)) === "-273.15", "0 K -> -273.15 C");
ok(format(convert("length", "mi", "km", 1)) === "1.60934", "1 mi -> 1.60934 km");
ok(near(convert("volume", "gal", "l", 1, "us"), 3.78541), "1 US gal -> 3.78541 L");
ok(near(convert("volume", "gal", "l", 1, "imp"), 4.54609), "1 Imperial gal -> 4.54609 L");
ok(near(convert("volume", "floz", "ml", 1, "us"), 29.5735), "1 US fl oz -> 29.5735 mL");
ok(near(convert("volume", "floz", "ml", 1, "imp"), 28.4131), "1 Imperial fl oz -> 28.4131 mL");
ok(near(convert("volume", "tbsp", "ml", 1, "us"), 14.7868), "1 US tbsp -> 14.7868 mL");
ok(near(convert("volume", "tsp", "ml", 1, "imp"), 5.91939), "1 Imperial tsp -> 5.91939 mL");
ok(convert("volume", "ml", "l", 500, "us") === convert("volume", "ml", "l", 500, "imp"), "mL and L ignore the system");
ok(format(convert("length", "ft", "in", 1, "imp")) === "12", "length ignores the system");
ok(format(convert("mass", "lb", "oz", 1)) === "16", "1 lb -> 16 oz");
ok(format(convert("speed", "mph", "kmh", 60)) === "96.5606", "60 mph -> 96.5606 km/h");
ok(format(convert("time", "week", "day", 1)) === "7", "1 week -> 7 days");
ok(format(convert("area", "acre", "ft2", 1)) === "43560", "1 acre -> 43560 ft2");
ok(format(convert("length", "km", "mm", 1e6)) === "1e+12", "huge values use scientific notation");
ok(convert("length", "in", "bogus", 1) === null, "unknown unit gives null");
ok(convert("bogus", "in", "ft", 1) === null, "unknown category gives null");
ok(Number.isNaN(parseAmount("")) && Number.isNaN(parseAmount("1e5")) && Number.isNaN(parseAmount("abc")), "bad amounts are NaN");
ok(parseAmount("-3.5") === -3.5 && parseAmount(".5") === 0.5, "negative and leading-dot amounts parse");
ok(format(convert("length", "in", "ft", NaN)) === "", "NaN amount gives empty result");

ok(near(pricePer("mass", "oz", "g", 12, 5), 0.0147, 1e-2), "$5 for 12 oz -> about 0.0147 per g");
ok(format(pricePer("mass", "lb", "oz", 1, 16)) === "1", "16 for 1 lb -> 1 per oz");
ok(pricePer("temperature", "c", "f", 1, 5) === null, "price mode rejects temperature");
ok(pricePer("mass", "oz", "g", 0, 5) === null && pricePer("mass", "oz", "g", 12, NaN) === null, "zero amount or bad price gives null");
ok(near(pricePer("volume", "gal", "l", 1, 4, "imp"), 4 / 4.54609), "price follows the Imperial switch");
