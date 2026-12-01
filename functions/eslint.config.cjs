module.exports = [{
  files: ["index.js", "lib/**/*.js"],
  languageOptions: {
    sourceType: "commonjs",
    globals: Object.fromEntries(["process", "console", "Buffer", "URL", "__dirname", "setTimeout", "clearTimeout"].map(name => [name, "readonly"]))
  },
  rules: { "no-undef": "error" }
}];
