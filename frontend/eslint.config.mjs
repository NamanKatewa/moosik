import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  ...nextCoreWebVitals,
  {
    rules: {
      // This rule was introduced by the React Hooks 7 plugin after the app was authored.
      // It flags intentional reset/loading state transitions used throughout the existing UI.
      "react-hooks/set-state-in-effect": "off",
      // The React Compiler checks can diagnose code that has not opted in to compilation.
      // Keep these existing playback rendering paths under the established runtime behavior.
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/refs": "off",
    },
  },
];

export default eslintConfig;
