/**
 * Dark "aurora glass" theme.
 *
 * The colour scales below are re-tuned for a dark UI: low numbers (50–200) are dark tints used for
 * surfaces/badges, high numbers (600–900) are light tones used for text. Pages keep using normal
 * Tailwind class names (bg-slate-50, text-slate-900, text-blue-700 …) and get the dark look for free.
 * Solid "button" fills (bg-blue-700, bg-slate-900) are restyled as gradients in app/globals.css.
 *
 * @type {import('tailwindcss').Config}
 */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        slate: {
          50: "#121831",
          100: "#171e3a",
          200: "#232c4f",
          300: "#2e3961",
          400: "#69749a",
          500: "#8a94b8",
          600: "#a4aed0",
          700: "#c2cae4",
          800: "#dbe1f3",
          900: "#eef1fb",
          950: "#ffffff",
        },
        blue: {
          50: "#18204a",
          100: "#1f2a62",
          200: "#2c3b85",
          300: "#4558c9",
          400: "#7c8cff",
          500: "#7b6dff",
          600: "#6c5cff",
          700: "#a5b0ff",
          800: "#c4cbff",
          900: "#e0e4ff",
        },
        red: {
          50: "#2b1222",
          100: "#3d1730",
          200: "#5e2440",
          300: "#8c3456",
          600: "#ff7d98",
          700: "#ff8fa6",
          800: "#ffb4c4",
          900: "#ffd6df",
        },
        emerald: {
          50: "#0d2a2a",
          100: "#123b38",
          200: "#1b5a51",
          300: "#2a8d78",
          600: "#3ee0a5",
          700: "#5ff0b8",
          800: "#93f7cf",
          900: "#c6fbe5",
        },
        amber: {
          50: "#2c2111",
          100: "#3e2d13",
          200: "#5f4519",
          300: "#8f6a22",
          600: "#ffc44d",
          700: "#ffcf66",
          800: "#ffdc8a",
          900: "#ffeab8",
        },
        violet: { 50: "#221a4a", 100: "#2e2363", 700: "#c9b8ff" },
        ink: { DEFAULT: "#070a18", soft: "#0c1124", raised: "#111733" },
        neon: { indigo: "#6c5cff", cyan: "#22d3ee", pink: "#f472b6", lime: "#a3e635" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(124,140,255,.35), 0 10px 40px -10px rgba(108,92,255,.65)",
        "glow-cyan": "0 0 0 1px rgba(34,211,238,.35), 0 10px 40px -10px rgba(34,211,238,.55)",
        deep: "0 30px 80px -20px rgba(0,0,0,.75), 0 0 0 1px rgba(255,255,255,.06)",
      },
      keyframes: {
        "float-y": { "0%,100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-12px)" } },
        "spin-slow": { to: { transform: "rotate(360deg)" } },
        shimmer: { "0%": { backgroundPosition: "-200% 0" }, "100%": { backgroundPosition: "200% 0" } },
        "pulse-ring": { "0%": { transform: "scale(.8)", opacity: ".8" }, "100%": { transform: "scale(2.2)", opacity: "0" } },
      },
      animation: {
        "float-y": "float-y 6s ease-in-out infinite",
        "spin-slow": "spin-slow 18s linear infinite",
        shimmer: "shimmer 3s linear infinite",
        "pulse-ring": "pulse-ring 2s cubic-bezier(.2,.6,.4,1) infinite",
      },
    },
  },
  plugins: [],
};
