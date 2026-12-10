/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "sans-serif"],
        mono: ["var(--font-mono)", "monospace"],
        lyrics: ["var(--font-lyrics)", "var(--font-sans)", "sans-serif"],
      },
      colors: {
        canvas: "#030303",
        surface: "#0F0F0F",
        "surface-elevated": "#1A1A1A",
        "surface-hover": "#242424",
        chassis: "#272727",
        "chassis-subtle": "#1A1A1A",
        ytm: "#FF0000",
        "ytm-hover": "#FF2424",
        spotify: "#1DB954",
        "spotify-glow": "#1ed760",
        youtube: "#FF1E44",
        "youtube-glow": "#ff385c",
        amber: {
          400: "#FBBF24",
          500: "#F59E0B",
        },
      },
    },
  },
  plugins: [],
};
