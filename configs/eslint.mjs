export const javascriptRules = {
    "no-var": "error",
    "prefer-const": "error",
    "object-shorthand": "error",
    "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
};

/** Compose the shared TypeScript rules with local globals and layering. */
export function typescriptConfig(tseslint) {
    return {
        files: ["**/*.{ts,tsx,js,mjs,cjs}"],
        extends: [tseslint.configs.recommended],
        rules: {
            ...javascriptRules,
            "@typescript-eslint/consistent-type-imports": [
                "error",
                { disallowTypeAnnotations: false },
            ],
            "@typescript-eslint/no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                    caughtErrorsIgnorePattern: "^_",
                },
            ],
        },
    };
}
