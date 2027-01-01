/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        serif: ['"Instrument Serif"', '"Georgia"', 'serif'],
      },
      colors: {
        vault: {
          bg: '#09090b',
          surface: '#101013',
          panel: '#141418',
          elevated: '#1b1b20',
          border: '#25252b',
          'border-strong': '#383842',
          text: '#f4f4f5',
          muted: '#a1a1aa',
          dim: '#6b6b76',
        },
      },
    },
  },
  plugins: [],
};
