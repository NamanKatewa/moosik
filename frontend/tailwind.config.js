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
      },
      colors: {
        canvas: "#08090C",
        surface: "#101218",
        "surface-elevated": "#161922",
        "surface-hover": "#1C202C",
        chassis: "#1F2330",
        "chassis-subtle": "#161922",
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
