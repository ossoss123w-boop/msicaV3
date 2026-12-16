import firebaseRulesPlugin from "@firebase/eslint-plugin-security-rules";

export default [
  {
    ignores: [
      "dist/**/*",
      "dev-dist/**/*",
      "android/**/*",
      "ios/**/*",
      "node_modules/**/*",
    ],
  },
  firebaseRulesPlugin.configs["flat/recommended"],
];
