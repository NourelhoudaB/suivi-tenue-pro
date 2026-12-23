/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#E02027', dark: '#B8151B' },
        surface: '#F5F5F5',
        ink: '#111111',
      },
      fontFamily: {
        serif: ['"Playfair Display"', '"Libre Baskerville"', 'Georgia', 'serif'],
        sans: ['Poppins', 'Inter', 'system-ui', 'sans-serif'],
      },
      borderRadius: { DEFAULT: '5px' },
    },
  },
  plugins: [],
};
