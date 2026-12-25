# Contrast of the design tokens in docs/design/ui-redesign-blueprint.md (table 2a) and frontend/src/index.css.
# Text needs 4.5:1. Non-text (focus rings, input borders) needs 3:1.
# Run from the repo root: python3 docs/design/contrast_check.py
TEXT = 4.5
NON_TEXT = 3.0

PAIRS = {
    # Light theme
    "text on surface (light)": ("#14171C", "#FFFFFF", TEXT),
    "text on canvas (light)": ("#14171C", "#F5F6F8", TEXT),
    "text on raised surface (light)": ("#14171C", "#FFFFFF", TEXT),
    "metadata on surface (light)": ("#525B68", "#FFFFFF", TEXT),
    "metadata on canvas (light)": ("#525B68", "#F5F6F8", TEXT),
    "metadata on surface-muted (light)": ("#525B68", "#F0F2F5", TEXT),
    "disabled text on neutral-subtle (light)": ("#525B68", "#EEF0F3", TEXT),
    "accent as text on surface (light)": ("#2C55D0", "#FFFFFF", TEXT),
    "text on accent button (light)": ("#FFFFFF", "#2C55D0", TEXT),
    "accent text on accent-subtle (light)": ("#2346B0", "#EBF0FD", TEXT),
    "success text on surface (light)": ("#17703F", "#FFFFFF", TEXT),
    "success text on success-subtle (light)": ("#17703F", "#E6F4EC", TEXT),
    "warning text on surface (light)": ("#8A4B00", "#FFFFFF", TEXT),
    "warning text on warning-subtle (light)": ("#8A4B00", "#FEF3DD", TEXT),
    "danger text on surface (light)": ("#BB2D25", "#FFFFFF", TEXT),
    "danger text on danger-subtle (light)": ("#BB2D25", "#FCEBEA", TEXT),
    "text on danger button (light)": ("#FFFFFF", "#BB2D25", TEXT),
    "focus ring on surface (light)": ("#2C55D0", "#FFFFFF", NON_TEXT),
    "input border on surface (light)": ("#868E9A", "#FFFFFF", NON_TEXT),
    # Dark theme
    "text on surface (dark)": ("#E7E9EC", "#16191E", TEXT),
    "text on canvas (dark)": ("#E7E9EC", "#0E1013", TEXT),
    "metadata on surface (dark)": ("#A3AAB5", "#16191E", TEXT),
    "metadata on neutral-subtle (dark)": ("#A3AAB5", "#262A31", TEXT),
    "accent as text on surface (dark)": ("#8AA6FF", "#16191E", TEXT),
    "text on accent button (dark)": ("#0B1430", "#8AA6FF", TEXT),
    "accent text on accent-subtle (dark)": ("#A9BDFF", "#1E2A47", TEXT),
    "success text on success-subtle (dark)": ("#6FD39A", "#14301F", TEXT),
    "warning text on warning-subtle (dark)": ("#F2B85B", "#33260F", TEXT),
    "danger text on danger-subtle (dark)": ("#FF8F86", "#3A1A18", TEXT),
    "text on danger button (dark)": ("#2A0B09", "#FF8F86", TEXT),
    "focus ring on surface (dark)": ("#8AA6FF", "#16191E", NON_TEXT),
    "input border on surface (dark)": ("#6E7682", "#16191E", NON_TEXT),
}


def lum(hex_: str) -> float:
    parts = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [p / 12.92 if p <= 0.03928 else ((p + 0.055) / 1.055) ** 2.4 for p in parts]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def ratio(a: str, b: str) -> float:
    hi, lo = sorted([lum(a), lum(b)], reverse=True)
    return (hi + 0.05) / (lo + 0.05)


failures = 0
for name, (fg, bg, minimum) in PAIRS.items():
    r = ratio(fg, bg)
    ok = r >= minimum
    failures += 0 if ok else 1
    print(f"{'PASS' if ok else 'FAIL'} {r:.2f}:1 (needs {minimum}) {name}")

raise SystemExit(1 if failures else 0)
