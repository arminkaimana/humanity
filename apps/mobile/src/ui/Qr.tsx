import { useMemo } from "react";
import { View } from "react-native";
import qrcode from "qrcode-generator";

/** A QR code drawn with plain views (qrcode-generator computes the modules; no native code). Always dark on white. */
export function Qr({ value, size = 240, label }: { value: string; size?: number; label: string }) {
  const rows = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(value, "Byte");
    q.make();
    const n = q.getModuleCount();
    return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
  }, [value]);
  const quiet = 4;
  const cell = Math.floor(size / (rows.length + quiet * 2));
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ backgroundColor: "#ffffff", padding: cell * quiet, alignSelf: "center", borderRadius: 12 }}>
      {rows.map((row, r) => (
        <View key={r} style={{ flexDirection: "row" }}>
          {row.map((dark, c) => (
            <View key={c} style={{ width: cell, height: cell, backgroundColor: dark ? "#000000" : "#ffffff" }} />
          ))}
        </View>
      ))}
    </View>
  );
}
