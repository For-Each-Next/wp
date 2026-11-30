import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import { javascriptRules } from "./configs/eslint.mjs";

export default defineConfig(
    globalIgnores(["wp-*/**", ".idea/**", ".cache/**"]),
    {
        files: ["**/*.{js,mjs}"],
        extends: [js.configs.recommended],
        languageOptions: { globals: globals.node },
        rules: javascriptRules,
    },
);
